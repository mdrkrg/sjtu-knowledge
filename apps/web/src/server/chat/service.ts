import OpenAI from "openai";
import type { AnswerPart, ChatResponse, SourceReference } from "@/shared/contracts";
import { SessionService } from "../sessions/service";
import { type RetrievedChunk, retrieve } from "./retrieval";

const citationPattern = /<cite\s+id="([1-9]\d*)"\s*\/>/g;
const citationTagPattern = /<\/?cite\b[^>]*>/g;
const sentencePattern = /.*?(?:[.!?](?:\s*<cite\s+id="[1-9]\d*"\s*\/>)*(?=\s|$)|$)/gs;
export interface ChatEvent {
  name: "start" | "title" | "delta" | "complete" | "error";
  data: Record<string, unknown>;
}
export class InvalidCitationError extends Error {}
export class NoRetrievalResultsError extends Error {}
export class EmptyAnswerError extends Error {}
export interface ChatProvider {
  chat: {
    completions: {
      create(
        options: Record<string, unknown> & { stream: true },
        requestOptions?: { signal?: AbortSignal },
      ): Promise<AsyncIterable<{ choices: Array<{ delta: { content?: string | null } }> }>>;
      create(
        options: Record<string, unknown> & { stream: false },
        requestOptions?: { signal?: AbortSignal },
      ): Promise<{ choices: Array<{ message: { content?: string | null } }> }>;
    };
  };
}

export class ChatService {
  constructor(
    private readonly sessions = new SessionService(),
    private readonly provider?: ChatProvider,
    private readonly retrieval: typeof retrieve = retrieve,
  ) {}
  private getProvider(): ChatProvider {
    if (!process.env.OPENAI_API_KEY || !process.env.OPENAI_MODEL)
      throw new Error("OPENAI_API_KEY and OPENAI_MODEL must be configured");
    return (
      this.provider ??
      (new OpenAI({
        apiKey: process.env.OPENAI_API_KEY,
        baseURL: process.env.OPENAI_BASE_URL,
      }) as unknown as ChatProvider)
    );
  }
  private async generateTitle(message: string, signal?: AbortSignal): Promise<string | null> {
    signal?.throwIfAborted();
    const model = process.env.OPENAI_MODEL;
    if (!model) return null;
    const response = await this.getProvider().chat.completions.create(
      {
        model,
        messages: [
          {
            role: "system",
            content:
              "为对话生成简洁中文标题。仅输出标题，不加引号、句号或解释，最多 20 个汉字；保留必要的英文术语。",
          },
          { role: "user", content: message },
        ],
        stream: false,
        temperature: 0.2,
      },
      { signal },
    );
    signal?.throwIfAborted();
    const value = response.choices[0]?.message.content
      ?.replace(/\s+/g, " ")
      .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
      .trim();
    return value ? Array.from(value).slice(0, 20).join("") : null;
  }
  async *streamAnswer(
    sessionId: string,
    message: string,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatEvent> {
    this.sessions.get(sessionId);
    this.sessions.addMessage(sessionId, "user", [{ type: "text", text: message }], []);
    signal?.throwIfAborted();
    yield { name: "start", data: { message_id: crypto.randomUUID() } };
    try {
      const chunks = await this.retrieval(message, 6, undefined, signal);
      signal?.throwIfAborted();
      if (!chunks.length) throw new NoRetrievalResultsError("未检索到可引用的相关资料。");
      if (this.sessions.consumeAutoTitlePending(sessionId)) {
        try {
          const title = await this.generateTitle(message, signal);
          if (title) {
            this.sessions.setGeneratedTitle(sessionId, title);
            yield { name: "title", data: { title } };
          }
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") throw error;
        }
      }
      const history = this.sessions.messages(sessionId, 20);
      const context = chunks.map((chunk, index) => `[${index + 1}] ${chunk.text}`).join("\n\n");
      const system =
        'Answer only from the supplied context. Every factual statement must end with one or more exact citation tags such as <cite id="1"/> or <cite id="1"/><cite id="2"/>. The id is the 1-based context item number. Never invent IDs, emit no other cite tags, and state when the context is insufficient.\n\nContext:\n' +
        context;
      const model = process.env.OPENAI_MODEL;
      if (!model) throw new Error("OPENAI_API_KEY and OPENAI_MODEL must be configured");
      const stream = await this.getProvider().chat.completions.create(
        {
          model,
          messages: [
            { role: "system", content: system },
            ...history.map((item) => ({
              role: item.role,
              content: item.parts.map((part) => part.text).join(""),
            })),
          ],
          stream: true,
        },
        { signal },
      );
      let output = "";
      for await (const chunk of stream) {
        signal?.throwIfAborted();
        const delta = chunk.choices[0]?.delta.content;
        if (delta) {
          output += delta;
          yield { name: "delta", data: { text: delta } };
        }
      }
      if (!output.trim()) throw new EmptyAnswerError("回答服务未返回内容，请重试。");
      const { parts, references } = this.parseAnswer(output, chunks);
      const assistant = this.sessions.addMessage(sessionId, "assistant", parts, references);
      const response: ChatResponse = { id: assistant.id, role: "assistant", parts, references };
      yield { name: "complete", data: response as unknown as Record<string, unknown> };
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      const code =
        error instanceof NoRetrievalResultsError
          ? "no_retrieval_results"
          : error instanceof EmptyAnswerError
            ? "empty_answer"
            : error instanceof InvalidCitationError
              ? "invalid_citation"
              : error instanceof Error &&
                  (error.message.includes("OPENAI_API_KEY") ||
                    error.message === "WEKNORA_BASE_URL and WEKNORA_API_KEY must be configured")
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
    chunks: RetrievedChunk[],
  ): { parts: AnswerPart[]; references: SourceReference[] } {
    const malformed = [...output.matchAll(citationTagPattern)]
      .map((match) => match[0])
      .find((tag) => !/^<cite\s+id="[1-9]\d*"\s*\/>$/.test(tag));
    if (malformed) throw new InvalidCitationError(`Malformed citation tag: ${malformed}`);
    const parts: AnswerPart[] = [];
    const references: SourceReference[] = [];
    const ids = new Map<number, string>();
    for (const sentence of output.match(sentencePattern) ?? []) {
      if (!sentence.trim()) continue;
      const cited = [...sentence.matchAll(citationPattern)].map((match) => Number(match[1]));
      const clean = sentence.replace(citationPattern, "").trim();
      if (!cited.length) {
        parts.push({ type: "text", text: sentence });
        continue;
      }
      const referenceIds = cited.map((index) => {
        if (index > chunks.length)
          throw new InvalidCitationError(`Citation id ${index} is outside retrieved context`);
        let id = ids.get(index);
        if (!id) {
          const chunk = chunks[index - 1];
          id = crypto.randomUUID();
          ids.set(index, id);
          references.push({
            id,
            ordinal: references.length + 1,
            document_id: chunk.documentId,
            section_id: chunk.sectionId,
            evidence: { start: chunk.start, end: chunk.end, text: chunk.text },
          });
        }
        return id;
      });
      parts.push({ type: "claim", text: clean, reference_ids: referenceIds });
    }
    return { parts, references };
  }
}
