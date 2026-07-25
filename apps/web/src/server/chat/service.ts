import type { KnowledgeRetrieveHistoryMessage } from "@sjtu-knowledge/weknora-sdk";
import type { AnswerPart, ChatMessage, ChatResponse, SourceReference } from "@/shared/contracts";
import { createOperationId, errorFields, logger, runWithLogContext } from "../logging";
import { SessionService } from "../sessions/service";
import type { WeKnoraService } from "../weknora/client";
import {
  AnswerConfigurationError,
  AnswerGenerationTimeoutError,
  type AnswerGenerator,
  CitationStreamFilter,
  getAnswerGenerator,
} from "./generator";
import {
  type EvidenceSentence,
  InvalidKnowledgeScopeError,
  RetrievalConfigurationError,
  retrieve,
  withoutRetrieval,
} from "./retrieval";

const exactCitationPattern = /<cite\s+id\s*=\s*["']([1-9]\d*)["']\s*(?:\/\s*)?>/gi;
const citationGroupPattern = /(?:[ \t]*<cite\s+id\s*=\s*["'][1-9]\d*["']\s*(?:\/\s*)?>)+/gi;
const anyCitationTagPattern = /<\/?cite\b[^>]*>/gi;
const isAbortError = (error: unknown, signal?: AbortSignal): boolean =>
  Boolean(signal?.aborted) || (error instanceof DOMException && error.name === "AbortError");
const isWeKnoraConfigurationError = (error: unknown): boolean =>
  error instanceof Error && error.message === "WEKNORA_BASE_URL must be configured";
const heartbeatIntervalMs = 15_000;

export type ChatEvent =
  | { name: "start"; data: { turn_id: string; message_id: string } }
  | { name: "title"; data: { turn_id: string; title: string } }
  | { name: "delta"; data: { turn_id: string; text: string } }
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
  knowledgeIds?: readonly string[];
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
export interface CitationParseDiagnostics {
  available_evidence_sentence_count: number;
  observed_cite_tag_count: number;
  syntactically_valid_tag_count: number;
  resolved_citation_occurrence_count: number;
  unknown_sentence_id_count: number;
  unattached_tag_count: number;
  duplicate_tag_count: number;
  claim_part_count: number;
  text_part_count: number;
  unique_reference_count: number;
  referenced_document_count: number;
  referenced_section_count: number;
  duration_ms: number;
}

export class ChatService {
  private readonly generator: AnswerGenerator;
  constructor(
    private readonly sessions = new SessionService(),
    private readonly service?: WeKnoraService,
    generator?: AnswerGenerator,
  ) {
    this.generator = generator ?? {
      stream: (input, options) => getAnswerGenerator().stream(input, options),
    };
  }
  private generateTitle(message: string): string | null {
    const value = message
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
      .trim();
    return value ? Array.from(value).slice(0, 20).join("") : null;
  }

  private findTurnMessages(
    sessionId: string,
    userId: string,
    messageIds: readonly string[],
  ): Map<string, ChatMessage> {
    const wanted = new Set(messageIds);
    const found = new Map<string, ChatMessage>();
    let beforeSequence: number | undefined;
    while (wanted.size > 0) {
      const page = this.sessions.messages(sessionId, userId, 200, beforeSequence);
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
    const messages = this.findTurnMessages(sessionId, userId, [
      turn.userMessageId,
      turn.assistantMessageId,
    ]);
    const userMessage = messages.get(turn.userMessageId);
    const assistant = messages.get(turn.assistantMessageId);
    if (userMessage?.role !== "user") throw new Error(`Turn user message missing: ${turn.id}`);
    if (assistant?.role !== "assistant")
      throw new Error(`Turn assistant message missing: ${turn.id}`);
    yield { name: "start", data: { turn_id: turn.id, message_id: userMessage.id } };
    yield {
      name: "complete",
      data: {
        turn_id: turn.id,
        id: assistant.id,
        role: "assistant",
        parts: assistant.parts,
        references: assistant.references,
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
    const scope = this.sessions.scope(sessionId, userId);
    const workspaceId = Number(scope.workspace_id);
    if (!Number.isSafeInteger(workspaceId) || workspaceId <= 0)
      throw new Error(`Workspace not found: ${scope.workspace_id}`);
    const turn = this.sessions.getTurn(sessionId, userId, turnId);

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
      const recentMessages = this.sessions.messages(sessionId, userId, 21);
      const userMessage = recentMessages.find((item) => item.id === turn.userMessageId);
      if (userMessage?.role !== "user") throw new Error(`Turn user message missing: ${turn.id}`);
      const persistedMessage = userMessage.parts.map((part) => part.text).join("");
      if (persistedMessage !== request.message)
        throw new Error(`Turn message does not match persisted user message: ${turn.id}`);
      message = persistedMessage;

      this.sessions.markTurnStreaming(turnId);
      streaming = true;
      this.sessions.heartbeatTurn(turnId);
      heartbeatTimer = setInterval(() => {
        try {
          this.sessions.heartbeatTurn(turnId);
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
      if (this.sessions.consumeAutoTitlePending(sessionId, userId)) {
        const title = this.generateTitle(message);
        if (title) {
          this.sessions.setGeneratedTitle(sessionId, userId, title);
          yield { name: "title", data: { turn_id: turnId, title } };
          throwIfStopped();
        }
      }
      const retrieval =
        request.knowledgeIds?.length === 0
          ? withoutRetrieval(message)
          : await retrieve(message, this.service, request.knowledgeIds, signal);
      throwIfStopped();
      failureStage = "generation";
      const filter = new CitationStreamFilter();
      for await (const chunk of this.generator.stream(
        {
          query: message,
          history,
          retrievedChunks: retrieval.retrievedChunks,
          sentences: retrieval.sentences,
        },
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
      outputChars = Array.from(output.replace(anyCitationTagPattern, "")).length;
      if (!output.replace(anyCitationTagPattern, "").trim())
        throw new EmptyAnswerError("回答服务未返回内容，请重试。");
      failureStage = "citation_parsing";
      const diagnostics = {} as CitationParseDiagnostics;
      const { parts, references } = this.parseAnswer(output, retrieval.sentences, diagnostics);
      logger[
        diagnostics.unknown_sentence_id_count > 0 ||
        diagnostics.unattached_tag_count > 0 ||
        (retrieval.sentences.length > 0 && diagnostics.observed_cite_tag_count === 0)
          ? "warn"
          : "info"
      ]("citation.parsed", diagnostics as unknown as Record<string, unknown>);
      throwIfStopped();
      failureStage = "persistence";
      const assistant = this.sessions.completeTurn(turnId, parts, references);
      terminalPersisted = true;
      const response: ChatResponse = {
        id: assistant.id,
        role: "assistant",
        parts,
        references,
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
        evidence_sentence_count: retrieval.sentences.length,
        retrieved_chunk_count: retrieval.retrievedChunks.length,
        unique_reference_count: references.length,
        duration_ms: performance.now() - startedAt,
        cancelled: false,
      });
      terminalLogged = true;
      yield { name: "complete", data: { turn_id: turnId, ...response } };
    } catch (error) {
      if (isAbortError(error, signal)) {
        this.sessions.terminateTurn(turnId, "cancelled");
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
          : error instanceof EmptyAnswerError
            ? "empty_answer"
            : error instanceof AnswerGenerationTimeoutError
              ? "generation_timeout"
              : error instanceof AnswerConfigurationError ||
                  error instanceof RetrievalConfigurationError ||
                  isWeKnoraConfigurationError(error)
                ? "configuration_error"
                : "provider_error";
      const retryable = code !== "configuration_error";
      this.sessions.terminateTurn(turnId, "failed", code);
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
          : {}),
        history_message_count: historyMessageCount,
        input_chars: Array.from(message).length,
        output_chars: outputChars,
        duration_ms: performance.now() - startedAt,
        cancelled: false,
      });
      terminalLogged = true;
      const publicMessage =
        error instanceof AnswerGenerationTimeoutError
          ? "回答服务响应超时，请重试。"
          : error instanceof Error
            ? error.message
            : String(error);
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
        this.sessions.terminateTurn(turnId, "cancelled");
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
    sentences: readonly EvidenceSentence[],
    diagnostics?: CitationParseDiagnostics,
  ): { parts: AnswerPart[]; references: SourceReference[] } {
    const startedAt = performance.now();
    const parts: AnswerPart[] = [];
    const references: SourceReference[] = [];
    const evidenceById = new Map(sentences.map((sentence) => [sentence.id, sentence]));
    const referencesByEvidenceId = new Map<number, string>();
    const observedTags = [...output.matchAll(/<cite\b[^>]*>/gi)];
    const syntacticallyValidTags = [...output.matchAll(exactCitationPattern)];
    const unknownSentenceIds = new Set<number>();
    let resolvedCitationOccurrences = 0;
    let duplicateTagCount = 0;
    let unattachedTagCount = 0;
    const appendText = (text: string) => {
      const stripped = text.replace(anyCitationTagPattern, "");
      if (!stripped) return;
      const previous = parts.at(-1);
      if (previous?.type === "text") previous.text += stripped;
      else parts.push({ type: "text", text: stripped });
    };
    const appendClaim = (text: string, referenceIds: string[]) => {
      const stripped = text.replace(anyCitationTagPattern, "");
      if (stripped && referenceIds.length)
        parts.push({ type: "claim", text: stripped, reference_ids: referenceIds });
      else appendText(stripped);
    };
    const addReference = (evidenceId: number) => {
      const sentence = evidenceById.get(evidenceId);
      if (!sentence) return undefined;
      let id = referencesByEvidenceId.get(evidenceId);
      if (!id) {
        id = crypto.randomUUID();
        referencesByEvidenceId.set(evidenceId, id);
        references.push({
          id,
          document_id: sentence.documentId,
          section_id: sentence.sectionId,
          evidence: { start: sentence.start, end: sentence.end, text: sentence.text },
        });
      }
      return id;
    };
    let cursor = 0;
    for (const match of output.matchAll(citationGroupPattern)) {
      const textBeforeGroup = output.slice(cursor, match.index);
      const groupText = match[0];
      const evidenceIds = [...groupText.matchAll(exactCitationPattern)].map((citation) =>
        Number(citation[1]),
      );
      const uniqueEvidenceIds = [...new Set(evidenceIds)];
      duplicateTagCount += evidenceIds.length - uniqueEvidenceIds.length;
      for (const evidenceId of uniqueEvidenceIds)
        if (!evidenceById.has(evidenceId)) unknownSentenceIds.add(evidenceId);
      const referenceIds = uniqueEvidenceIds
        .map(addReference)
        .filter((id): id is string => Boolean(id));
      resolvedCitationOccurrences += evidenceIds.filter((id) => evidenceById.has(id)).length;
      if (!referenceIds.length) {
        unattachedTagCount += evidenceIds.filter((id) => evidenceById.has(id)).length;
        appendText(textBeforeGroup);
        cursor = match.index + groupText.length;
        continue;
      }
      const lineStart = textBeforeGroup.lastIndexOf("\n") + 1;
      const terminalRuns = [...textBeforeGroup.matchAll(/[.!?。！？]["'”’）)\]】》」』]*/g)];
      const sentenceStart =
        terminalRuns.length <= 1
          ? 0
          : (terminalRuns.at(-2)?.index ?? 0) + (terminalRuns.at(-2)?.[0].length ?? 0);
      const claimStart = Math.max(lineStart, sentenceStart);
      if (!textBeforeGroup.slice(claimStart).trim()) {
        unattachedTagCount += evidenceIds.filter((id) => evidenceById.has(id)).length;
        appendText(textBeforeGroup);
      } else {
        appendText(textBeforeGroup.slice(0, claimStart));
        appendClaim(
          `${textBeforeGroup.slice(claimStart)}${groupText.replace(exactCitationPattern, "")}`,
          referenceIds,
        );
      }
      cursor = match.index + groupText.length;
    }
    appendText(output.slice(cursor));
    if (!parts.length) appendText(output);
    if (diagnostics)
      Object.assign(diagnostics, {
        available_evidence_sentence_count: sentences.length,
        observed_cite_tag_count: observedTags.length,
        syntactically_valid_tag_count: syntacticallyValidTags.length,
        resolved_citation_occurrence_count: resolvedCitationOccurrences,
        unknown_sentence_id_count: unknownSentenceIds.size,
        unattached_tag_count: unattachedTagCount,
        duplicate_tag_count: duplicateTagCount,
        claim_part_count: parts.filter((part) => part.type === "claim").length,
        text_part_count: parts.filter((part) => part.type === "text").length,
        unique_reference_count: references.length,
        referenced_document_count: new Set(references.map((reference) => reference.document_id))
          .size,
        referenced_section_count: new Set(
          references.map((reference) => `${reference.document_id}\u0000${reference.section_id}`),
        ).size,
        duration_ms: performance.now() - startedAt,
      });
    return { parts, references };
  }
}
