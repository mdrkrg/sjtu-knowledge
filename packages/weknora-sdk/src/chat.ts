import { type HttpClient, type RequestOptions, WeKnoraApiError } from "./http.js";
import type { SearchResult } from "./search.js";
import type { JsonObject } from "./types.js";

/** Role of a message in chat history. System-level directives use `system_prompt`, not history. */
export type ChatRole = "user" | "assistant";

/** A historical message supplied to the stateless chat. The `system` role is not permitted here. */
export interface ChatMessage {
  role: ChatRole;
  content: string;
}

/** A multimodal image attachment as a base64 data URI. */
export interface ChatImage {
  data: string;
}

/** A temporary file attachment that is not persisted to a knowledge base. Max 5 MB per file. */
export interface ChatAttachmentUpload {
  data: string;
  file_name: string;
  file_size: number;
}

/** Request body for `POST /knowledge-chat-stateless`. Only `query` is required. */
export interface StatelessChatInput {
  query: string;
  knowledge_base_ids?: string[];
  knowledge_ids?: string[];
  summary_model_id?: string;
  web_search_enabled?: boolean;
  history?: ChatMessage[];
  images?: ChatImage[];
  attachment_uploads?: ChatAttachmentUpload[];
  system_prompt?: string;
  tag_ids?: string[];
}

/** First event of every stream; carries the server-assigned `request_id`. */
export interface AgentQueryEvent {
  request_id: string;
  query: string;
}

/** Emitted when the retrieval pipeline invokes a tool. */
export interface ToolCallEvent {
  tool_call_id: string;
  tool_name: string;
  arguments: JsonObject;
}

/** Summary output of a `tool_result` event. */
export interface ChatToolResultOutput {
  chunks_found: number;
  total_duration_ms: number;
}

/** Emitted when retrieval completes; references are available even if the stream is later stopped. */
export interface ToolResultEvent {
  tool_call_id: string;
  tool_name: string;
  output: ChatToolResultOutput;
  references: SearchResult[];
}

/** Incremental LLM token. `delta` may be the empty string for keepalive. */
export interface AnswerEvent {
  delta: string;
}

/** Final aggregated answer with merged references. */
export interface FinalAnswerEvent {
  content: string;
  done: boolean;
  references: SearchResult[];
}

/** Token accounting for the request. */
export interface TokenUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

/** Terminal success event with the resolved model ID and end-to-end timing. */
export interface CompleteEvent {
  request_id: string;
  model_id: string;
  usage: TokenUsage;
  elapsed_ms: number;
}

/** In-stream error; the stream closes after this event. */
export interface ChatErrorEvent {
  code: string;
  message: string;
  request_id: string;
}

/** Discriminated union of all SSE events emitted by the stateless chat stream. */
export type StatelessChatEvent =
  | { type: "agent_query"; data: AgentQueryEvent }
  | { type: "tool_call"; data: ToolCallEvent }
  | { type: "tool_result"; data: ToolResultEvent }
  | { type: "answer"; data: AnswerEvent }
  | { type: "final_answer"; data: FinalAnswerEvent }
  | { type: "complete"; data: CompleteEvent }
  | { type: "error"; data: ChatErrorEvent };

/** Handle returned from `stateless()`; iterate to consume events. */
export interface StatelessChatResult {
  /** The request id once the `agent_query` event has been consumed, else `null`. */
  readonly requestId: string | null;
  /** Iterate over SSE events. */
  [Symbol.asyncIterator](): AsyncIterator<StatelessChatEvent>;
  /** Stop the in-flight request via `POST /knowledge-chat-stateless/stop`. Throws if `requestId` is unknown. */
  stop(options?: RequestOptions): Promise<void>;
}

/** Request body for `POST /knowledge-chat-stateless/stop`. */
export interface StatelessChatStopInput {
  request_id: string;
}

interface ParsedSseEvent {
  event: string;
  data: unknown;
}

function parseSseEvent(raw: string): ParsedSseEvent | null {
  let eventType = "";
  const dataLines: string[] = [];

  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith("event:")) {
      eventType = line.slice("event:".length).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice("data:".length).trimStart());
    }
  }

  if (!eventType) return null;

  const dataStr = dataLines.join("\n");
  let data: unknown;
  if (dataStr) {
    try {
      data = JSON.parse(dataStr);
    } catch {
      data = dataStr;
    }
  }

  return { event: eventType, data };
}

async function* parseSseStream(body: ReadableStream<Uint8Array>): AsyncGenerator<ParsedSseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let boundary = buffer.search(/\r?\n\r?\n/);
      while (boundary !== -1) {
        const rawEvent = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary).replace(/^\r?\n\r?\n/, "");
        const parsed = parseSseEvent(rawEvent);
        if (parsed) yield parsed;
        boundary = buffer.search(/\r?\n\r?\n/);
      }
    }

    if (buffer.trim()) {
      const parsed = parseSseEvent(buffer);
      if (parsed) yield parsed;
    }
  } finally {
    reader.releaseLock();
  }
}

function mapSseEvent(event: string, data: unknown): StatelessChatEvent | null {
  switch (event) {
    case "agent_query":
      return { type: "agent_query", data: data as AgentQueryEvent };
    case "tool_call":
      return { type: "tool_call", data: data as ToolCallEvent };
    case "tool_result":
      return { type: "tool_result", data: data as ToolResultEvent };
    case "answer":
      return { type: "answer", data: data as AnswerEvent };
    case "final_answer":
      return { type: "final_answer", data: data as FinalAnswerEvent };
    case "complete":
      return { type: "complete", data: data as CompleteEvent };
    case "error":
      return { type: "error", data: data as ChatErrorEvent };
    default:
      return null;
  }
}

/**
 * Stateful RAG chat APIs. The stateless endpoint provides full retrieval and streaming generation
 * without server-side session persistence; the caller manages history and storage.
 *
 * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-chat-stateless.md
 */
export class ChatApi {
  constructor(private readonly http: HttpClient) {}

  /**
   * Start a stateless RAG chat. Returns a handle that can be iterated for SSE events.
   * HTTP-level errors (400/401/403/413/429) throw `WeKnoraApiError`; in-stream errors
   * arrive as an `error` event before the stream closes.
   */
  async stateless(
    input: StatelessChatInput,
    options?: RequestOptions,
  ): Promise<StatelessChatResult> {
    const headers = new Headers(options?.headers);
    headers.set("Accept", "text/event-stream");

    const response = await this.http.response("knowledge-chat-stateless", {
      method: "post",
      json: input,
      headers,
      signal: options?.signal,
    });

    if (!response.body) {
      throw new WeKnoraApiError("Stateless chat response has no stream body", response.status);
    }

    let requestId: string | null = null;
    const eventStream = parseSseStream(response.body);

    const iterator: AsyncIterator<StatelessChatEvent> = (async function* () {
      for await (const { event, data } of eventStream) {
        const typedEvent = mapSseEvent(event, data);
        if (!typedEvent) continue;
        if (typedEvent.type === "agent_query") {
          requestId = typedEvent.data.request_id;
        }
        yield typedEvent;
      }
    })();

    return {
      get requestId() {
        return requestId;
      },
      [Symbol.asyncIterator]() {
        return iterator;
      },
      stop: async (stopOptions?: RequestOptions): Promise<void> => {
        if (requestId === null) {
          throw new Error("Cannot stop stateless chat: agent_query event has not been consumed");
        }
        await this.stopStateless({ request_id: requestId }, stopOptions);
      },
    };
  }

  /** Stop an in-flight stateless chat by `request_id`. Idempotent: returns 200 even for unknown ids. */
  async stopStateless(input: StatelessChatStopInput, options?: RequestOptions): Promise<void> {
    await this.http.void("knowledge-chat-stateless/stop", {
      method: "post",
      json: input,
      ...options,
    });
  }
}
