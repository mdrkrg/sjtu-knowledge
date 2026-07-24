import type { KnowledgeRetrieveHistoryMessage } from "@sjtu-knowledge/weknora-sdk";
import type { AnswerPart, ChatResponse, SourceReference } from "@/shared/contracts";
import { createOperationId, errorFields, logger, runWithLogContext } from "../logging";
import { SessionService } from "../sessions/service";
import { getWorkspaceService, type WeKnoraService } from "../weknora/client";
import {
  AnswerConfigurationError,
  type AnswerGenerator,
  CitationStreamFilter,
  getAnswerGenerator,
} from "./generator";
import {
  type EvidenceSentence,
  InvalidKnowledgeScopeError,
  retrieve,
  withoutRetrieval,
} from "./retrieval";

const exactCitationPattern = /<cite\s+id\s*=\s*["']([1-9]\d*)["']\s*(?:\/\s*)?>/gi;
const citationGroupPattern = /(?:[ \t]*<cite\s+id\s*=\s*["'][1-9]\d*["']\s*(?:\/\s*)?>)+/gi;
const anyCitationTagPattern = /<\/?cite\b[^>]*>/gi;
const isAbortError = (error: unknown, signal?: AbortSignal): boolean =>
  Boolean(signal?.aborted) || (error instanceof DOMException && error.name === "AbortError");
const isWeKnoraConfigurationError = (error: unknown): boolean =>
  error instanceof Error &&
  error.message === "WEKNORA_BASE_URL, WEKNORA_EMAIL, and WEKNORA_PASSWORD must be configured";

export interface ChatEvent {
  name: "start" | "title" | "delta" | "complete" | "error";
  data: Record<string, unknown>;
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
  async *streamAnswer(
    sessionId: string,
    message: string,
    knowledgeIds?: readonly string[],
    signal?: AbortSignal,
  ): AsyncGenerator<ChatEvent> {
    const operationId = createOperationId();
    const iterator = runWithLogContext({ operation_id: operationId, session_id: sessionId }, () =>
      this.streamAnswerWithLogging(sessionId, message, knowledgeIds, signal),
    );
    for (;;) {
      const next = await runWithLogContext(
        { operation_id: operationId, session_id: sessionId },
        () => iterator.next(),
      );
      if (next.done) return;
      yield next.value;
    }
  }

  private async *streamAnswerWithLogging(
    sessionId: string,
    message: string,
    knowledgeIds?: readonly string[],
    signal?: AbortSignal,
  ): AsyncGenerator<ChatEvent> {
    const startedAt = performance.now();
    let failureStage = "authorization";
    let historyMessageCount = 0;
    let outputChars = 0;
    let firstTokenAt: number | undefined;
    let terminalLogged = false;
    let userMessageId: string | undefined;
    let workspaceId: number | undefined;
    try {
      const session = this.sessions.get(sessionId);
      workspaceId = Number(session.workspace_id);
      if (!Number.isSafeInteger(workspaceId) || workspaceId <= 0)
        throw new Error(`Workspace not found: ${session.workspace_id}`);
      const userMessage = this.sessions.addMessage(
        sessionId,
        "user",
        [{ type: "text", text: message }],
        [],
      );
      userMessageId = userMessage.id;
      yield { name: "start", data: { message_id: userMessage.id } };
      if (signal?.aborted) return;
      failureStage = "retrieval";
      const history: KnowledgeRetrieveHistoryMessage[] = this.sessions
        .messages(sessionId, 21)
        .filter((item) => item.id !== userMessage.id)
        .slice(-20)
        .filter((item) => item.role === "user" || item.role === "assistant")
        .map((item) => ({
          role: item.role,
          content: item.parts.map((part) => part.text).join(""),
        }));
      historyMessageCount = history.length;
      if (this.sessions.consumeAutoTitlePending(sessionId)) {
        const title = this.generateTitle(message);
        if (title) {
          this.sessions.setGeneratedTitle(sessionId, title);
          yield { name: "title", data: { title } };
        }
      }
      const context =
        knowledgeIds?.length === 0
          ? withoutRetrieval(message)
          : await retrieve(
              message,
              this.service ?? (await getWorkspaceService(workspaceId)),
              knowledgeIds,
              signal,
            );
      if (signal?.aborted) return;
      failureStage = "generation";
      const filter = new CitationStreamFilter();
      for await (const chunk of this.generator.stream(
        {
          query: message,
          history,
          retrievedChunks: context.retrievedChunks,
          sentences: context.sentences,
        },
        { signal },
      )) {
        if (signal?.aborted) return;
        firstTokenAt ??= performance.now();
        const text = filter.push(chunk);
        if (text) yield { name: "delta", data: { text } };
      }
      if (signal?.aborted) return;
      const tail = filter.finish();
      if (tail) yield { name: "delta", data: { text: tail } };
      const output = filter.output();
      outputChars = Array.from(output.replace(anyCitationTagPattern, "")).length;
      if (!output.replace(anyCitationTagPattern, "").trim())
        throw new EmptyAnswerError("回答服务未返回内容，请重试。");
      failureStage = "citation_parsing";
      const diagnostics = {} as CitationParseDiagnostics;
      const { parts, references } = this.parseAnswer(output, context.sentences, diagnostics);
      logger[
        diagnostics.unknown_sentence_id_count > 0 ||
        diagnostics.unattached_tag_count > 0 ||
        (context.sentences.length > 0 && diagnostics.observed_cite_tag_count === 0)
          ? "warn"
          : "info"
      ]("citation.parsed", diagnostics as unknown as Record<string, unknown>);
      if (signal?.aborted) return;
      failureStage = "persistence";
      const assistant = this.sessions.addMessage(sessionId, "assistant", parts, references);
      const response: ChatResponse = { id: assistant.id, role: "assistant", parts, references };
      logger.info("message.generation.completed", {
        workspace_id: String(workspaceId),
        session_id: sessionId,
        message_id: userMessage.id,
        assistant_message_id: assistant.id,
        model: process.env.OPENAI_MODEL,
        history_message_count: historyMessageCount,
        input_chars: Array.from(message).length,
        output_chars: outputChars,
        time_to_first_token_ms: firstTokenAt ? firstTokenAt - startedAt : undefined,
        evidence_sentence_count: context.sentences.length,
        retrieved_chunk_count: context.retrievedChunks.length,
        unique_reference_count: references.length,
        duration_ms: performance.now() - startedAt,
        cancelled: false,
      });
      terminalLogged = true;
      yield { name: "complete", data: response as unknown as Record<string, unknown> };
    } catch (error) {
      if (isAbortError(error, signal)) return;
      const code =
        error instanceof InvalidKnowledgeScopeError
          ? "invalid_knowledge_scope"
          : error instanceof EmptyAnswerError
            ? "empty_answer"
            : error instanceof AnswerConfigurationError || isWeKnoraConfigurationError(error)
              ? "configuration_error"
              : "provider_error";
      logger.error("message.generation.failed", {
        workspace_id: workspaceId ? String(workspaceId) : undefined,
        session_id: sessionId,
        message_id: userMessageId,
        ...errorFields(error, code, code === "provider_error"),
        failure_stage: failureStage,
        history_message_count: historyMessageCount,
        input_chars: Array.from(message).length,
        output_chars: outputChars,
        duration_ms: performance.now() - startedAt,
        cancelled: false,
      });
      terminalLogged = true;
      yield {
        name: "error",
        data: { code, detail: error instanceof Error ? error.message : String(error) },
      };
    } finally {
      if (!terminalLogged && signal?.aborted)
        logger.info("message.generation.cancelled", {
          workspace_id: workspaceId ? String(workspaceId) : undefined,
          session_id: sessionId,
          message_id: userMessageId,
          failure_stage: failureStage,
          history_message_count: historyMessageCount,
          input_chars: Array.from(message).length,
          output_chars: outputChars,
          duration_ms: performance.now() - startedAt,
          cancelled: true,
        });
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
