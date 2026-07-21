import type { SearchResult } from "@sjtu-knowledge/weknora-sdk";
import type { AnswerPart, ChatResponse, SourceReference } from "@/shared/contracts";
import { SessionService } from "../sessions/service";
import { getConfiguredWeKnoraService, type WeKnoraService } from "../weknora/client";
import { type RetrievedChunk, resolveRetrievedChunks } from "./retrieval";

const citationPattern = /<cite\s+id="([1-9]\d*)"\s*\/>/g;
const citationTagPattern = /<\/?cite\b[^>]*>/g;
const sentencePattern =
  /.*?(?:(?:(?<!\b[A-Za-z])\.|[!?])(?:\s*<cite\s+id="[1-9]\d*"\s*\/>)*(?=\s|$)|[。！？](?:\s*<cite\s+id="[1-9]\d*"\s*\/>)*(?=\s|$|[\p{L}\p{N}\p{Script=Han}])|$)/gsu;
const citationSystemPrompt =
  'Every factual sentence must end with one or more exact <cite id="N"/> tags. N is the 1-based position in final_answer.references. No other cite syntax is allowed. When retrieval is insufficient, say so without inventing a citation.';
const markdownListPattern = /(?:^|\n)\s*(?:[-*+]\s+|\d+[.)]\s+|#{1,6}\s+)/u;
const normalizeEvidenceText = (value: string): string =>
  value
    .normalize("NFKC")
    .replace(/[`*_~#[\]()>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase();
const isAbortError = (error: unknown, signal?: AbortSignal): boolean =>
  Boolean(signal?.aborted) || (error instanceof DOMException && error.name === "AbortError");
const isConfigurationError = (error: unknown): boolean =>
  error instanceof Error &&
  error.message === "WEKNORA_BASE_URL, WEKNORA_EMAIL, and WEKNORA_PASSWORD must be configured";
export interface ChatEvent {
  name: "start" | "title" | "delta" | "complete" | "error";
  data: Record<string, unknown>;
}
export class NoRetrievalResultsError extends Error {}
export class EmptyAnswerError extends Error {}

export class ChatService {
  constructor(
    private readonly sessions = new SessionService(),
    private readonly service?: WeKnoraService,
  ) {}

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
    signal?: AbortSignal,
  ): AsyncGenerator<ChatEvent> {
    const session = this.sessions.get(sessionId);
    const workspaceId = Number(session.workspace_id);
    if (!Number.isSafeInteger(workspaceId) || workspaceId <= 0)
      throw new Error(`Workspace not found: ${session.workspace_id}`);
    const userMessage = this.sessions.addMessage(
      sessionId,
      "user",
      [{ type: "text", text: message }],
      [],
    );
    yield { name: "start", data: { message_id: userMessage.id } };

    try {
      const service = this.service ?? (await getConfiguredWeKnoraService());
      const enabledFiles = (await service.listKnowledgeFiles()).filter(
        (file) => file.parseStatus === "completed" && file.enableStatus === "enabled",
      );
      if (!enabledFiles.length) throw new NoRetrievalResultsError("未检索到可引用的相关资料。");
      const knowledgeIds = enabledFiles.map((file) => file.id);
      const knowledgeBaseIds = [...new Set(enabledFiles.map((file) => file.knowledgeBaseId))];
      const allowedKnowledgeIds = new Set(knowledgeIds);
      const history = this.sessions
        .messages(sessionId, 21)
        .filter((item) => item.id !== userMessage.id)
        .slice(-20)
        .filter((item) => item.role === "user" || item.role === "assistant")
        .map((item) => ({
          role: item.role,
          content: item.parts.map((part) => part.text).join(""),
        }));
      const result = await service.client.chat.stateless(
        {
          query: message,
          knowledge_base_ids: knowledgeBaseIds,
          knowledge_ids: knowledgeIds,
          history,
          system_prompt: citationSystemPrompt,
        },
        { signal },
      );
      if (signal?.aborted) return;

      let agentQueryConsumed = false;
      let stopRequested = false;
      let stopPromise: Promise<void> | undefined;
      const stopIfPossible = (): void => {
        if (!agentQueryConsumed || stopRequested) return;
        stopRequested = true;
        stopPromise = Promise.resolve()
          .then(() => result.stop())
          .catch(() => undefined);
      };
      const abortHandler = () => stopIfPossible();
      signal?.addEventListener("abort", abortHandler, { once: true });
      let terminal:
        | {
            content: string;
            references: SearchResult[];
          }
        | undefined;
      try {
        if (this.sessions.consumeAutoTitlePending(sessionId)) {
          const title = this.generateTitle(message);
          if (title) {
            this.sessions.setGeneratedTitle(sessionId, title);
            yield { name: "title", data: { title } };
          }
        }
        for await (const event of result) {
          if (signal?.aborted) {
            stopIfPossible();
            break;
          }
          if (event.type === "agent_query") {
            agentQueryConsumed = true;
            if (signal?.aborted) {
              stopIfPossible();
              break;
            }
          } else if (event.type === "answer") {
            if (event.data.delta) yield { name: "delta", data: { text: event.data.delta } };
          } else if (event.type === "final_answer" && event.data.done && !terminal) {
            const references = event.data.references;
            if (references !== undefined && !Array.isArray(references))
              throw new Error("Stateless chat final answer references are invalid");
            if (typeof event.data.content !== "string" || !event.data.content.trim())
              throw new EmptyAnswerError("回答服务未返回内容，请重试。");
            terminal = {
              content: event.data.content,
              references: Array.isArray(references) ? references : [],
            };
          } else if (event.type === "error") {
            throw new Error(`Weknora stateless chat failed: ${event.data.message}`);
          }
        }
      } finally {
        signal?.removeEventListener("abort", abortHandler);
        if (signal?.aborted) {
          stopIfPossible();
          if (stopPromise) await stopPromise;
        }
      }
      if (signal?.aborted) return;
      if (!terminal) throw new Error("Stateless chat ended without a terminal final answer");
      const chunks = await resolveRetrievedChunks(
        terminal.references,
        allowedKnowledgeIds,
        service,
        signal,
      );
      if (signal?.aborted) return;
      const { parts, references } = this.parseAnswer(terminal.content, chunks);
      if (signal?.aborted) return;
      const assistant = this.sessions.addMessage(sessionId, "assistant", parts, references);
      const response: ChatResponse = { id: assistant.id, role: "assistant", parts, references };
      yield { name: "complete", data: response as unknown as Record<string, unknown> };
    } catch (error) {
      if (isAbortError(error, signal)) return;
      const code =
        error instanceof NoRetrievalResultsError
          ? "no_retrieval_results"
          : error instanceof EmptyAnswerError
            ? "empty_answer"
            : isConfigurationError(error)
              ? "configuration_error"
              : "provider_error";
      yield {
        name: "error",
        data: { code, detail: error instanceof Error ? error.message : String(error) },
      };
    }
  }

  parseAnswer(
    output: string,
    chunks: Array<RetrievedChunk | undefined>,
  ): { parts: AnswerPart[]; references: SourceReference[] } {
    const parts: AnswerPart[] = [];
    const references: SourceReference[] = [];
    const ids = new Map<number, string>();
    const source = output;
    const displaySource = output.replace(citationTagPattern, "");
    const appendText = (text: string): void => {
      if (!text) return;
      const previous = parts.at(-1);
      if (previous?.type === "text") previous.text += text;
      else parts.push({ type: "text", text });
    };
    const addReference = (index: number): string | undefined => {
      const chunk = chunks[index - 1];
      if (!chunk) return undefined;
      let id = ids.get(index);
      if (!id) {
        id = crypto.randomUUID();
        ids.set(index, id);
        references.push({
          id,
          ordinal: index,
          document_id: chunk.documentId,
          section_id: chunk.sectionId,
          evidence: { start: chunk.start, end: chunk.end, text: chunk.text },
        });
      }
      return id;
    };

    const sentences = (source.match(sentencePattern) ?? []).filter((sentence) => sentence.trim());
    const hasCitationTags = citationTagPattern.test(source);
    citationTagPattern.lastIndex = 0;
    const singleSentenceFallback =
      !hasCitationTags && sentences.length === 1 && !markdownListPattern.test(displaySource);

    for (const sentence of sentences) {
      const cited = new Set(
        [...sentence.matchAll(citationPattern)].map((match) => Number(match[1])),
      );
      const clean = sentence.replace(citationTagPattern, "");
      const leading = clean.match(/^\s+/u)?.[0] ?? "";
      const trailing = clean.match(/\s+$/u)?.[0] ?? "";
      const text = clean.slice(leading.length, trailing ? -trailing.length : undefined);
      if (!text.trim()) {
        appendText(clean);
        continue;
      }

      const normalizedSentence = normalizeEvidenceText(text);
      const inferred = singleSentenceFallback
        ? chunks.map((_, index) => index + 1)
        : chunks.flatMap((chunk, index) => {
            if (!chunk || normalizedSentence.length < 12) return [];
            const evidence = normalizeEvidenceText(chunk.text);
            return evidence.includes(normalizedSentence) || normalizedSentence.includes(evidence)
              ? [index + 1]
              : [];
          });
      const referenceIds = [...(cited.size ? cited : inferred)]
        .map(addReference)
        .filter((id): id is string => id !== undefined);
      if (!referenceIds.length) {
        appendText(clean);
        continue;
      }
      appendText(leading);
      parts.push({ type: "claim", text, reference_ids: referenceIds });
      appendText(trailing);
    }
    if (!parts.length) parts.push({ type: "text", text: displaySource });
    references.sort((left, right) => left.ordinal - right.ordinal);
    return { parts, references };
  }
}
