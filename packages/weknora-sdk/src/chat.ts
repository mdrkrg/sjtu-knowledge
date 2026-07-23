import { type HttpClient, type RequestOptions } from "./http.js";
import type { JsonObject } from "./types.js";

/** A historical message used to resolve follow-up queries during enhanced retrieval. */
export interface KnowledgeRetrieveHistoryMessage {
  role: "user" | "assistant";
  content: string;
}

/** A scoped tag mention accepted by the enhanced retrieval endpoint. */
export interface KnowledgeRetrieveTagMention {
  id: string;
  name?: string;
  type: "tag";
  kb_id: string;
  kb_name?: string;
}

/** Intent assigned by WeKnora's query-understanding stage. */
export type KnowledgeRetrieveIntent =
  | "kb_search"
  | "clarification"
  | "summarize"
  | "chitchat"
  | "greeting"
  | "follow_up"
  | "web_search"
  | "image_only"
  | "doc_only";

/** Stable match labels exposed by the enhanced retrieval endpoint. */
export type KnowledgeRetrieveMatchType =
  | "vector"
  | "keyword"
  | "nearby_chunk"
  | "history"
  | "parent_chunk"
  | "relation_chunk"
  | "graph"
  | "web_search"
  | "direct_load"
  | "data_analysis"
  | "unknown";

/** Enhanced retrieval request; at least one knowledge, knowledge-base, or scoped tag is required. */
export interface KnowledgeRetrieveInput {
  query: string;
  knowledge_base_id?: string;
  knowledge_base_ids?: string[];
  knowledge_ids?: string[];
  tag_ids?: string[];
  mentioned_items?: KnowledgeRetrieveTagMention[];
  enable_query_understand?: boolean;
  enable_query_expansion?: boolean;
  chat_model_id?: string;
  /** Up to 100 messages. The system role is not accepted. */
  history?: KnowledgeRetrieveHistoryMessage[];
}

/** Stable Chunk projection returned by enhanced retrieval. */
export interface KnowledgeRetrieveResult {
  id: string;
  content: string;
  knowledge_id: string;
  chunk_index: number;
  knowledge_title: string;
  start_at: number;
  end_at: number;
  score: number;
  match_type: KnowledgeRetrieveMatchType;
  sub_chunk_id: string[];
  metadata: Record<string, string>;
  chunk_type: string;
  parent_chunk_id: string;
  image_info: string;
  knowledge_filename: string;
  knowledge_source: string;
  knowledge_channel: string;
  chunk_metadata: JsonObject;
  matched_content: string;
  knowledge_description: string;
  knowledge_base_id: string;
}

/** Query-understanding metadata and ranked results from enhanced retrieval. */
export interface KnowledgeRetrieveData {
  rewrite_query: string;
  intent: KnowledgeRetrieveIntent;
  results: KnowledgeRetrieveResult[];
}

/** Chat query-understanding and enhanced retrieval APIs. */
export class ChatApi {
  constructor(private readonly http: HttpClient) {}

  /** Run enhanced retrieval with optional query understanding and expansion. */
  retrieve(
    input: KnowledgeRetrieveInput,
    options?: RequestOptions,
  ): Promise<KnowledgeRetrieveData> {
    return this.http.data("knowledge-retrieve", { method: "post", json: input, ...options });
  }
}
