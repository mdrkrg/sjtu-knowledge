import type { KnowledgeRetrieveHistoryMessage } from "@sjtu-knowledge/weknora-sdk";
import type { AnswerPart, ChatResponse, SourceReference } from "@/shared/contracts";
import { SessionService } from "../sessions/service";
import { getWorkspaceService, type WeKnoraService } from "../weknora/client";
import {
  AnswerConfigurationError,
  type AnswerGenerator,
  CitationStreamFilter,
  getAnswerGenerator,
} from "./generator";
import { type EvidenceSentence, retrieve } from "./retrieval";

const citationPattern = /<cite\s+id="([1-9]\d*)"\s*\/>/g;
const citationTagPattern = /<\/?cite\b[^>]*>/gi;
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
      if (signal?.aborted) return;
      const service = this.service ?? (await getWorkspaceService(workspaceId));
      const history: KnowledgeRetrieveHistoryMessage[] = this.sessions
        .messages(sessionId, 21)
        .filter((item) => item.id !== userMessage.id)
        .slice(-20)
        .filter((item) => item.role === "user" || item.role === "assistant")
        .map((item) => ({
          role: item.role,
          content: item.parts.map((part) => part.text).join(""),
        }));
      if (this.sessions.consumeAutoTitlePending(sessionId)) {
        const title = this.generateTitle(message);
        if (title) {
          this.sessions.setGeneratedTitle(sessionId, title);
          yield { name: "title", data: { title } };
        }
      }
      const context = await retrieve(message, service, history, signal);
      if (signal?.aborted) return;
      const filter = new CitationStreamFilter();
      for await (const chunk of this.generator.stream(
        {
          query: message,
          rewriteQuery: context.rewriteQuery,
          intent: context.intent,
          history,
          sentences: context.sentences,
        },
        { signal },
      )) {
        if (signal?.aborted) return;
        const text = filter.push(chunk);
        if (text) yield { name: "delta", data: { text } };
      }
      if (signal?.aborted) return;
      const tail = filter.finish();
      if (tail) yield { name: "delta", data: { text: tail } };
      const output = filter.output();
      if (!output.replace(citationTagPattern, "").trim())
        throw new EmptyAnswerError("回答服务未返回内容，请重试。");
      const { parts, references } = this.parseAnswer(output, context.sentences);
      if (signal?.aborted) return;
      const assistant = this.sessions.addMessage(sessionId, "assistant", parts, references);
      const response: ChatResponse = { id: assistant.id, role: "assistant", parts, references };
      yield { name: "complete", data: response as unknown as Record<string, unknown> };
    } catch (error) {
      if (isAbortError(error, signal)) return;
      const code =
        error instanceof EmptyAnswerError
          ? "empty_answer"
          : error instanceof AnswerConfigurationError || isWeKnoraConfigurationError(error)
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
    sentences: readonly EvidenceSentence[],
  ): { parts: AnswerPart[]; references: SourceReference[] } {
    const parts: AnswerPart[] = [];
    const references: SourceReference[] = [];
    const evidenceById = new Map(sentences.map((sentence) => [sentence.id, sentence]));
    const referenceIds = new Map<number, string>();
    const appendText = (text: string) => {
      if (!text) return;
      const previous = parts.at(-1);
      if (previous?.type === "text") previous.text += text;
      else parts.push({ type: "text", text });
    };
    const addReference = (ordinal: number) => {
      const sentence = evidenceById.get(ordinal);
      if (!sentence) return undefined;
      let id = referenceIds.get(ordinal);
      if (!id) {
        id = crypto.randomUUID();
        referenceIds.set(ordinal, id);
        references.push({
          id,
          ordinal,
          document_id: sentence.documentId,
          section_id: sentence.sectionId,
          evidence: { start: sentence.start, end: sentence.end, text: sentence.text },
        });
      }
      return id;
    };
    const sentencePattern =
      /([\s\S]*?[.!?。！？])((?:\s*<cite\s+id="[1-9]\d*"\s*\/>)+)|([\s\S]+$)/g;
    let cursor = 0;
    for (const match of output.matchAll(sentencePattern)) {
      const content = match[1] ?? match[3] ?? "";
      const cited = [...match[0].matchAll(citationPattern)].map((citation) => Number(citation[1]));
      const ids = [...new Set(cited)].map(addReference).filter((id): id is string => Boolean(id));
      if (ids.length && content.trim())
        parts.push({ type: "claim", text: content, reference_ids: ids });
      else appendText(content.replace(citationTagPattern, ""));
      cursor += match[0].length;
    }
    if (cursor < output.length) appendText(output.slice(cursor).replace(citationTagPattern, ""));
    if (!parts.length) appendText(output.replace(citationTagPattern, ""));
    references.sort((left, right) => left.ordinal - right.ordinal);
    return { parts, references };
  }
}
