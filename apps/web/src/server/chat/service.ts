import type {
  KnowledgeRetrieveHistoryMessage,
  KnowledgeRetrieveTagMention,
} from "@sjtu-knowledge/weknora-sdk";
import { chatErrorMessage } from "@/shared/chat-errors";
import type {
  AnswerPart,
  ChatMessage,
  ChatResponse,
  CitationDiagnostics,
  SourceReference,
  SourceReferenceV2,
} from "@/shared/contracts";
import { createOperationId, errorFields, logger, runWithLogContext } from "../logging";
import { SessionService } from "../sessions/service";
import type { WeKnoraService } from "../weknora/client";
import {
  AnswerConfigurationError,
  AnswerContextOverflowError,
  AnswerGenerationTimeoutError,
  type AnswerGenerator,
  CitationStreamFilter,
  getAnswerGenerator,
  getTitleGenerator,
  type TitleGenerator,
} from "./generator";
import {
  type CitationUnit,
  InvalidKnowledgeScopeError,
  RetrievalConfigurationError,
  RetrievalTimeoutError,
  retrieve,
  withoutRetrieval,
} from "./retrieval";

const exactCitationPattern = /<cite ids="([1-9][0-9]*(?:,[1-9][0-9]*)*)"\/>/g;
const citationCandidatePattern = /<\/?cite\b[^>]*>/gi;
const malformedPairedCitationPattern = /<cite\b(?![^>]*\/\s*>)[^>]*>[\s\S]*?<\/cite\b[^>]*>/gi;
const anyCitationTagPattern = /<\/?cite\b[^>]*(?:>|$)/gi;
const isAbortError = (error: unknown, signal?: AbortSignal): boolean =>
  Boolean(signal?.aborted) || (error instanceof DOMException && error.name === "AbortError");
const isWeKnoraConfigurationError = (error: unknown): boolean =>
  error instanceof Error && error.message === "WEKNORA_BASE_URL must be configured";
const heartbeatIntervalMs = 15_000;

export type ChatEvent =
  | { name: "start"; data: { turn_id: string; message_id: string } }
  | { name: "title"; data: { turn_id: string; title: string } }
  | { name: "delta"; data: { turn_id: string; text: string } }
  | {
      name: "warning";
      data: {
        turn_id: string;
        code: "citation_degraded";
        malformed_tag_count: number;
        unknown_id_count: number;
        duplicate_id_count: number;
        unbound_tag_count: number;
        missing_citation_count: number;
      };
    }
  | { name: "complete"; data: ChatResponse & { turn_id: string } }
  | {
      name: "error";
      data: { turn_id: string; code: string; message: string; retryable: boolean };
    };

export interface ChatStreamRequest {
  sessionId: string;
  userId: string;
  turnId: string;
  message: string;
  knowledgeBaseId?: string;
  knowledgeBaseIds?: readonly string[];
  knowledgeIds?: readonly string[];
  tagIds?: readonly string[];
  mentionedItems?: readonly KnowledgeRetrieveTagMention[];
  signal?: AbortSignal;
}

export type ChatTurnStateErrorCode = "TURN_IN_PROGRESS" | "TURN_FAILED";
export class ChatTurnStateError extends Error {
  constructor(
    readonly code: ChatTurnStateErrorCode,
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "ChatTurnStateError";
  }
}
interface DurableTurn {
  id: string;
  status: string;
  userMessageId: string;
  assistantMessageId: string | null;
}
export class EmptyAnswerError extends Error {}
export interface CitationParseDiagnostics extends CitationDiagnostics {
  available_unit_count: number;
  observed_cite_tag_count: number;
  syntactically_valid_tag_count: number;
  resolved_citation_occurrence_count: number;
  claim_part_count: number;
  text_part_count: number;
  unique_reference_count: number;
  duration_ms: number;
}

export class ChatService {
  private readonly generator: AnswerGenerator;
  private readonly titleGenerator: TitleGenerator;
  constructor(
    private readonly sessions = new SessionService(),
    private readonly service?: WeKnoraService,
    generator?: AnswerGenerator,
    titleGenerator?: TitleGenerator,
  ) {
    this.generator = generator ?? {
      stream: (input, options) => getAnswerGenerator().stream(input, options),
    };
    this.titleGenerator = titleGenerator ?? {
      generate: (input, options) => getTitleGenerator().generate(input, options),
    };
  }

  private normalizeTitle(title: string): string | null {
    const value = title
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^['"“”‘’]+|['"“”‘’]+$/g, "")
      .trim();
    return value ? Array.from(value).slice(0, 20).join("") : null;
  }

  private async findTurnMessages(
    sessionId: string,
    userId: string,
    messageIds: readonly string[],
  ): Promise<Map<string, ChatMessage>> {
    const wanted = new Set(messageIds);
    const found = new Map<string, ChatMessage>();
    let beforeSequence: number | undefined;
    while (wanted.size > 0) {
      const page = await this.sessions.messages(sessionId, userId, 200, beforeSequence);
      for (const item of page) {
        if (!wanted.delete(item.id)) continue;
        found.set(item.id, item);
      }
      if (page.length < 200) break;
      const nextSequence = page[0]?.sequence;
      if (nextSequence === undefined || nextSequence === beforeSequence) break;
      beforeSequence = nextSequence;
    }
    return found;
  }

  private async *replayCompletedTurn(
    sessionId: string,
    userId: string,
    turn: DurableTurn,
  ): AsyncGenerator<ChatEvent> {
    if (!turn.assistantMessageId)
      throw new Error(`Completed turn has no assistant message: ${turn.id}`);
    const messages = await this.findTurnMessages(sessionId, userId, [
      turn.userMessageId,
      turn.assistantMessageId,
    ]);
    const userMessage = messages.get(turn.userMessageId);
    const assistant = messages.get(turn.assistantMessageId);
    if (userMessage?.role !== "user") throw new Error(`Turn user message missing: ${turn.id}`);
    if (assistant?.role !== "assistant")
      throw new Error(`Turn assistant message missing: ${turn.id}`);
    yield { name: "start", data: { turn_id: turn.id, message_id: userMessage.id } };
    if (assistant.citation_status === "degraded" && assistant.citation_diagnostics) {
      const diagnostics = assistant.citation_diagnostics;
      yield {
        name: "warning",
        data: {
          turn_id: turn.id,
          code: "citation_degraded",
          malformed_tag_count: diagnostics.malformedTagCount,
          unknown_id_count: diagnostics.unknownIdCount,
          duplicate_id_count: diagnostics.duplicateIdCount,
          unbound_tag_count: diagnostics.unboundTagCount,
          missing_citation_count: diagnostics.missingCitationCount,
        },
      };
    }
    yield {
      name: "complete",
      data: {
        turn_id: turn.id,
        id: assistant.id,
        role: "assistant",
        parts: assistant.parts,
        references: assistant.references,
        citation_status: assistant.citation_status ?? "complete",
        ...(assistant.citation_diagnostics
          ? { citation_diagnostics: assistant.citation_diagnostics }
          : {}),
      },
    };
  }

  async *streamAnswer(request: ChatStreamRequest): AsyncGenerator<ChatEvent> {
    const operationId = createOperationId();
    const context = {
      operation_id: operationId,
      session_id: request.sessionId,
      turn_id: request.turnId,
    };
    const iterator = runWithLogContext(context, () => this.streamAnswerWithLogging(request));
    try {
      for (;;) {
        const next = await runWithLogContext(context, () => iterator.next());
        if (next.done) return;
        yield next.value;
      }
    } finally {
      await iterator.return(undefined);
    }
  }

  private async *streamAnswerWithLogging(request: ChatStreamRequest): AsyncGenerator<ChatEvent> {
    const { sessionId, userId, turnId, signal } = request;
    const scope = await this.sessions.scope(sessionId, userId);
    const workspaceId = Number(scope.workspace_id);
    if (!Number.isSafeInteger(workspaceId) || workspaceId <= 0)
      throw new Error(`Workspace not found: ${scope.workspace_id}`);
    const turn = await this.sessions.getTurn(sessionId, userId, turnId);

    if (turn.status === "completed") {
      yield* this.replayCompletedTurn(sessionId, userId, turn);
      return;
    }
    if (turn.status === "streaming")
      throw new ChatTurnStateError("TURN_IN_PROGRESS", "Turn already in progress", true);
    if (turn.status === "failed" || turn.status === "cancelled")
      throw new ChatTurnStateError("TURN_FAILED", "Turn cannot be replayed", false);
    if (turn.status !== "pending")
      throw new ChatTurnStateError("TURN_FAILED", `Unsupported turn status: ${turn.status}`, false);
    const workspaceMismatch = this.service && this.service.workspaceId !== workspaceId;
    const startedAt = performance.now();
    let failureStage = "initialization";
    let historyMessageCount = 0;
    let outputChars = 0;
    let firstTokenAt: number | undefined;
    let terminalPersisted = false;
    let terminalLogged = false;
    let streaming = false;
    let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
    let heartbeatFailure: unknown;
    let message = request.message;
    const throwIfStopped = () => {
      if (signal?.aborted) throw new DOMException("The operation was aborted", "AbortError");
      if (heartbeatFailure) throw heartbeatFailure;
    };
    try {
      throwIfStopped();
      if (!this.service)
        throw new AnswerConfigurationError("Request-scoped WeKnora service is required");
      if (workspaceMismatch) throw new Error(`Workspace not found: ${scope.workspace_id}`);
      const recentMessages = await this.sessions.messages(sessionId, userId, 21);
      const userMessage = recentMessages.find((item) => item.id === turn.userMessageId);
      if (userMessage?.role !== "user") throw new Error(`Turn user message missing: ${turn.id}`);
      const persistedMessage = userMessage.parts.map((part) => part.text).join("");
      if (persistedMessage !== request.message)
        throw new Error(`Turn message does not match persisted user message: ${turn.id}`);
      message = persistedMessage;

      await this.sessions.markTurnStreaming(turnId);
      streaming = true;
      await this.sessions.heartbeatTurn(turnId);
      heartbeatTimer = setInterval(async () => {
        try {
          await this.sessions.heartbeatTurn(turnId);
        } catch (error) {
          heartbeatFailure ??= error;
        }
      }, heartbeatIntervalMs);
      yield { name: "start", data: { turn_id: turnId, message_id: userMessage.id } };
      throwIfStopped();

      failureStage = "retrieval";
      const history: KnowledgeRetrieveHistoryMessage[] = recentMessages
        .filter((item) => item.id !== userMessage.id)
        .slice(-20)
        .filter((item) => item.role === "user" || item.role === "assistant")
        .map((item) => ({
          role: item.role,
          content: item.parts.map((part) => part.text).join(""),
        }));
      historyMessageCount = history.length;
      const retrievalScope = {
        knowledgeBaseId: request.knowledgeBaseId,
        knowledgeBaseIds: request.knowledgeBaseIds,
        knowledgeIds: request.knowledgeIds,
        tagIds: request.tagIds,
        mentionedItems: request.mentionedItems,
      };
      const retrieval =
        request.knowledgeIds?.length === 0
          ? withoutRetrieval(message)
          : await retrieve(message, this.service, retrievalScope, signal, history);
      throwIfStopped();
      failureStage = "generation";
      const filter = new CitationStreamFilter();
      for await (const chunk of this.generator.stream(
        { query: message, history, retrieval },
        { signal },
      )) {
        throwIfStopped();
        firstTokenAt ??= performance.now();
        const text = filter.push(chunk);
        if (text) yield { name: "delta", data: { turn_id: turnId, text } };
      }
      throwIfStopped();
      const tail = filter.finish();
      if (tail) yield { name: "delta", data: { turn_id: turnId, text: tail } };
      throwIfStopped();
      const output = filter.output();
      failureStage = "citation_parsing";
      const diagnostics = {} as CitationParseDiagnostics;
      const { parts, references } = this.parseAnswer(
        output,
        retrieval.units,
        diagnostics,
        retrieval.results.length,
      );
      outputChars = parts.reduce((count, part) => count + Array.from(part.text).length, 0);
      if (!parts.some((part) => part.text.trim()))
        throw new EmptyAnswerError("回答服务未返回内容，请重试。");
      const publicDiagnostics: CitationDiagnostics = {
        malformedTagCount: diagnostics.malformedTagCount,
        unknownIdCount: diagnostics.unknownIdCount,
        duplicateIdCount: diagnostics.duplicateIdCount,
        unboundTagCount: diagnostics.unboundTagCount,
        missingCitationCount: diagnostics.missingCitationCount,
      };
      const degraded = Object.values(publicDiagnostics).some((count) => count > 0);
      // Zero locatable units is a provider-side capability gap, not a citation
      // omission; degraded stays reserved for protocol errors and evidence the
      // model left uncited. The neutral flag still needs persisting, so it is
      // attached whenever either condition holds, not only when degraded.
      const noLocatableUnits = !degraded && diagnostics.noLocatableUnits === true;
      const citationDiagnostics: CitationDiagnostics | undefined =
        degraded || noLocatableUnits
          ? { ...publicDiagnostics, ...(noLocatableUnits ? { noLocatableUnits: true } : {}) }
          : undefined;
      const citationStatus = degraded ? "degraded" : "complete";
      logger[degraded ? "warn" : "info"](
        "citation.parsed",
        diagnostics as unknown as Record<string, unknown>,
      );
      throwIfStopped();
      failureStage = "persistence";
      const assistant = await this.sessions.completeTurn(
        turnId,
        parts,
        references,
        citationStatus,
        citationDiagnostics,
        retrieval.snapshots,
      );
      if (!assistant) {
        terminalPersisted = true;
        logger.info("message.generation.cancelled", {
          workspace_id: String(workspaceId),
          session_id: sessionId,
          turn_id: turnId,
          message_id: turn.userMessageId,
          failure_stage: failureStage,
          history_message_count: historyMessageCount,
          input_chars: Array.from(message).length,
          output_chars: outputChars,
          duration_ms: performance.now() - startedAt,
          cancelled: true,
        });
        terminalLogged = true;
        return;
      }
      terminalPersisted = true;
      if (degraded)
        yield {
          name: "warning",
          data: {
            turn_id: turnId,
            code: "citation_degraded",
            malformed_tag_count: publicDiagnostics.malformedTagCount,
            unknown_id_count: publicDiagnostics.unknownIdCount,
            duplicate_id_count: publicDiagnostics.duplicateIdCount,
            unbound_tag_count: publicDiagnostics.unboundTagCount,
            missing_citation_count: publicDiagnostics.missingCitationCount,
          },
        };
      if (await this.sessions.isAutoTitlePending(sessionId, userId)) {
        try {
          failureStage = "title_generation";
          const visibleAnswer = parts.map((part) => part.text).join("");
          const generated = await this.titleGenerator.generate(
            { query: message, answer: Array.from(visibleAnswer).slice(0, 4_000).join("") },
            { signal },
          );
          throwIfStopped();
          const title = this.normalizeTitle(generated);
          if (title) {
            const updated = await this.sessions.setGeneratedTitle(sessionId, userId, title);
            if (updated) yield { name: "title", data: { turn_id: turnId, title: updated.title } };
          }
        } catch (error) {
          if (isAbortError(error, signal)) throw error;
          logger.warn("session.title_generation.failed", {
            session_id: sessionId,
            turn_id: turnId,
            ...errorFields(error, "title_generation_failed", true),
          });
        }
      }
      failureStage = "completion";
      const response: ChatResponse = {
        id: assistant.id,
        role: "assistant",
        parts,
        references,
        citation_status: citationStatus,
        ...(citationDiagnostics ? { citation_diagnostics: citationDiagnostics } : {}),
      };
      logger.info("message.generation.completed", {
        workspace_id: String(workspaceId),
        session_id: sessionId,
        turn_id: turnId,
        message_id: userMessage.id,
        assistant_message_id: assistant.id,
        model: process.env.OPENAI_MODEL,
        history_message_count: historyMessageCount,
        input_chars: Array.from(message).length,
        output_chars: outputChars,
        time_to_first_token_ms: firstTokenAt ? firstTokenAt - startedAt : undefined,
        citation_unit_count: retrieval.units.length,
        retrieval_result_count: retrieval.results.length,
        unique_reference_count: references.length,
        duration_ms: performance.now() - startedAt,
        cancelled: false,
      });
      terminalLogged = true;
      yield { name: "complete", data: { turn_id: turnId, ...response } };
    } catch (error) {
      if (isAbortError(error, signal)) {
        await this.sessions.terminateTurn(turnId, "cancelled");
        terminalPersisted = true;
        logger.info("message.generation.cancelled", {
          workspace_id: String(workspaceId),
          session_id: sessionId,
          turn_id: turnId,
          message_id: turn.userMessageId,
          failure_stage: failureStage,
          history_message_count: historyMessageCount,
          input_chars: Array.from(message).length,
          output_chars: outputChars,
          duration_ms: performance.now() - startedAt,
          cancelled: true,
        });
        terminalLogged = true;
        return;
      }
      const code =
        error instanceof InvalidKnowledgeScopeError
          ? "invalid_knowledge_scope"
          : error instanceof RetrievalTimeoutError
            ? "retrieval_timeout"
            : error instanceof EmptyAnswerError
              ? "empty_answer"
              : error instanceof AnswerGenerationTimeoutError
                ? "generation_timeout"
                : error instanceof AnswerContextOverflowError
                  ? "context_overflow"
                  : error instanceof AnswerConfigurationError ||
                      error instanceof RetrievalConfigurationError ||
                      isWeKnoraConfigurationError(error)
                    ? "configuration_error"
                    : "provider_error";
      const retryable = code !== "configuration_error";
      await this.sessions.terminateTurn(turnId, "failed", code);
      terminalPersisted = true;
      logger.error("message.generation.failed", {
        workspace_id: String(workspaceId),
        session_id: sessionId,
        turn_id: turnId,
        message_id: turn.userMessageId,
        ...errorFields(error, code, retryable),
        failure_stage: failureStage,
        ...(error instanceof AnswerGenerationTimeoutError
          ? { timeout_kind: error.kind, timeout_ms: error.timeoutMs }
          : error instanceof RetrievalTimeoutError
            ? { timeout_ms: error.timeoutMs }
            : {}),
        history_message_count: historyMessageCount,
        input_chars: Array.from(message).length,
        output_chars: outputChars,
        duration_ms: performance.now() - startedAt,
        cancelled: false,
      });
      terminalLogged = true;
      const publicMessage = chatErrorMessage(code);
      yield {
        name: "error",
        data: {
          turn_id: turnId,
          code,
          message: publicMessage,
          retryable,
        },
      };
    } finally {
      clearInterval(heartbeatTimer);
      if (streaming && !terminalPersisted) {
        await this.sessions.terminateTurn(turnId, "cancelled");
        if (!terminalLogged)
          logger.info("message.generation.cancelled", {
            workspace_id: String(workspaceId),
            session_id: sessionId,
            turn_id: turnId,
            message_id: turn.userMessageId,
            failure_stage: failureStage,
            history_message_count: historyMessageCount,
            input_chars: Array.from(message).length,
            output_chars: outputChars,
            duration_ms: performance.now() - startedAt,
            cancelled: true,
          });
      }
    }
  }
  parseAnswer(
    output: string,
    units: readonly CitationUnit[],
    diagnostics?: CitationParseDiagnostics,
    resultCount = 0,
  ): { parts: AnswerPart[]; references: SourceReference[] } {
    const startedAt = performance.now();
    const parts: AnswerPart[] = [];
    const references: SourceReferenceV2[] = [];
    const unitById = new Map(
      units.filter((unit) => unit.spans.length > 0).map((unit) => [unit.modelId, unit]),
    );
    const referenceByUnitId = new Map<number, string>();
    const observedCandidates = [...output.matchAll(citationCandidatePattern)];
    const sanitizedOutput = output.replace(malformedPairedCitationPattern, "");
    const candidates = [...sanitizedOutput.matchAll(citationCandidatePattern)];
    let malformedTagCount = observedCandidates.length - candidates.length;
    let unknownIdCount = 0;
    let duplicateIdCount = 0;
    let unboundTagCount = 0;
    let resolvedOccurrences = 0;
    let validTagCount = 0;
    const appendText = (text: string) => {
      const clean = text.replace(anyCitationTagPattern, "");
      if (!clean) return;
      const previous = parts.at(-1);
      if (previous?.type === "text") previous.text += clean;
      else parts.push({ type: "text", text: clean });
    };
    const referenceFor = (unitId: number): string | undefined => {
      const unit = unitById.get(unitId);
      if (!unit) return undefined;
      let id = referenceByUnitId.get(unitId);
      if (!id) {
        id = crypto.randomUUID();
        referenceByUnitId.set(unitId, id);
        references.push({
          version: 2,
          id,
          fingerprint: unit.fingerprint,
          kind: unit.kind,
          snapshot: { text: unit.text, raw: unit.rawSnapshot },
          memberships: unit.memberships,
          spans: unit.spans,
          ...(unit.locatorFailure ? { locatorFailure: unit.locatorFailure } : {}),
        });
      }
      return id;
    };
    let cursor = 0;
    for (const candidate of candidates) {
      const before = sanitizedOutput.slice(cursor, candidate.index);
      const exact = new RegExp(`^(?:${exactCitationPattern.source})$`).exec(candidate[0]);
      if (!exact) {
        malformedTagCount += 1;
        appendText(before);
        cursor = (candidate.index ?? 0) + candidate[0].length;
        continue;
      }
      validTagCount += 1;
      const ids = (exact[1] ?? "").split(",").map(Number);
      const uniqueIds = [...new Set(ids)];
      duplicateIdCount += ids.length - uniqueIds.length;
      unknownIdCount += uniqueIds.filter((id) => !unitById.has(id)).length;
      const knownIds = uniqueIds.filter((id) => unitById.has(id));
      const lineStart = before.lastIndexOf("\n") + 1;
      const terminalRuns = [...before.matchAll(/[.!?。！？]["'”’）)\]】》」』]*/gu)];
      const sentenceStart =
        terminalRuns.length <= 1
          ? 0
          : (terminalRuns.at(-2)?.index ?? 0) + (terminalRuns.at(-2)?.[0].length ?? 0);
      const claimStart = Math.max(lineStart, sentenceStart);
      if (!knownIds.length || !before.slice(claimStart).trim()) {
        if (knownIds.length) unboundTagCount += 1;
        appendText(before);
      } else {
        const referenceIds = knownIds.map(referenceFor).filter((id): id is string => Boolean(id));
        resolvedOccurrences += referenceIds.length;
        appendText(before.slice(0, claimStart));
        parts.push({
          type: "claim",
          text: before.slice(claimStart).replace(anyCitationTagPattern, ""),
          reference_ids: referenceIds,
        });
      }
      cursor = (candidate.index ?? 0) + candidate[0].length;
    }
    appendText(sanitizedOutput.slice(cursor));
    if (/<\/?cite\b[^>]*$/i.test(sanitizedOutput)) malformedTagCount += 1;
    if (!parts.length) appendText(sanitizedOutput);
    const hasCitationProtocolError =
      malformedTagCount > 0 || unknownIdCount > 0 || duplicateIdCount > 0 || unboundTagCount > 0;
    // missingCitationCount fires only when evidence existed: with zero units the
    // model has nothing to cite, so a counter (and degraded) would mislabel the
    // provider's capability gap as a citation omission.
    const missingCitationCount =
      units.length > 0 &&
      parts.some((part) => part.text.trim()) &&
      resolvedOccurrences === 0 &&
      !hasCitationProtocolError
        ? 1
        : 0;
    const noLocatableUnits =
      units.length === 0 &&
      resultCount > 0 &&
      parts.some((part) => part.text.trim()) &&
      !hasCitationProtocolError;
    if (diagnostics)
      Object.assign(diagnostics, {
        malformedTagCount,
        unknownIdCount,
        duplicateIdCount,
        unboundTagCount,
        missingCitationCount,
        noLocatableUnits,
        available_unit_count: units.length,
        observed_cite_tag_count: observedCandidates.length,
        syntactically_valid_tag_count: validTagCount,
        resolved_citation_occurrence_count: resolvedOccurrences,
        claim_part_count: parts.filter((part) => part.type === "claim").length,
        text_part_count: parts.filter((part) => part.type === "text").length,
        unique_reference_count: references.length,
        duration_ms: performance.now() - startedAt,
      });
    return { parts, references };
  }
}
