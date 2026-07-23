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

const exactCitationPattern = /<cite\s+id="([1-9]\d*)"\s*\/>/g;
const citationGroupPattern = /(?:[ \t]*<cite\s+id="[1-9]\d*"\s*\/>)+/g;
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
      if (!output.replace(anyCitationTagPattern, "").trim())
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
    const referencesByEvidenceId = new Map<number, string>();
    let nextDisplayOrdinal = 1;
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
          ordinal: nextDisplayOrdinal++,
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
      const referenceIds = [
        ...new Set(
          [...groupText.matchAll(exactCitationPattern)].map((citation) => Number(citation[1])),
        ),
      ]
        .map(addReference)
        .filter((id): id is string => Boolean(id));
      if (!referenceIds.length) {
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
      if (!textBeforeGroup.slice(claimStart).trim()) appendText(textBeforeGroup);
      else {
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
    return { parts, references };
  }
}
