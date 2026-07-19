import type { HttpClient, RequestOptions } from "./http.js";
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

/**
 * Stateful RAG chat APIs. The stateless endpoint provides full retrieval and streaming generation
 * without server-side session persistence; the caller manages history and storage.
 *
 * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-chat-stateless.md
 */
export class ChatApi {
  constructor(readonly http: HttpClient) {}

  /**
   * Start a stateless RAG chat. Returns a handle that can be iterated for SSE events.
   * HTTP-level errors (400/401/403/413/429) throw `WeKnoraApiError`; in-stream errors
   * arrive as an `error` event before the stream closes.
   */
  stateless(_input: StatelessChatInput, _options?: RequestOptions): Promise<StatelessChatResult> {
    throw new Error("ChatApi.stateless not implemented");
  }

  /** Stop an in-flight stateless chat by `request_id`. Idempotent: returns 200 even for unknown ids. */
  stopStateless(_input: StatelessChatStopInput, _options?: RequestOptions): Promise<void> {
    throw new Error("ChatApi.stopStateless not implemented");
  }
}
