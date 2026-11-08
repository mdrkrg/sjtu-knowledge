import { encodePath, type HttpClient, type RequestOptions } from "./http.js";
import type { JsonObject } from "./types.js";

/** Retrieved Chunk with source and citation offsets. */
export interface SearchResult {
  id: string;
  content: string;
  knowledge_id: string;
  knowledge_base_id?: string;
  chunk_index: number;
  start_at: number;
  end_at: number;
  seq?: number;
  score: number;
  match_type?: string;
  chunk_type?: string;
  image_info?: string;
  metadata?: JsonObject | null;
  chunk_metadata?: JsonObject | null;
  knowledge_title: string;
  knowledge_filename: string;
  knowledge_source: string;
  knowledge_description?: string;
  knowledge_channel?: string;
  matched_content?: string;
  parent_chunk_id?: string;
  sub_chunk_id?: string[];
}

/** Keyword/vector hybrid search scope and thresholds. */
export interface HybridSearchInput {
  query_text: string;
  knowledge_ids?: string[];
  tag_ids?: string[];
  knowledge_base_ids?: string[];
  disable_keywords_match?: boolean;
  disable_vector_match?: boolean;
  vector_threshold?: number;
  keyword_threshold?: number;
  match_count?: number;
  only_recommended?: boolean;
  skip_context_enrichment?: boolean;
}

/** Simplified search request; provide at least one knowledge-base or knowledge scope. */
export interface KnowledgeSearchInput {
  query: string;
  /** At least one knowledge-base scope or knowledge_ids must be provided. */
  knowledge_base_id?: string;
  knowledge_base_ids?: string[];
  knowledge_ids?: string[];
}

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

/**
 * Enhanced retrieval request; at least one knowledge, knowledge-base, or scoped tag is required.
 * Bare `tag_ids` are valid only with exactly one explicit `knowledge_base_id`; use
 * `mentioned_items` to bind tags across knowledge bases. Scope validation remains server-side.
 */
export interface KnowledgeRetrieveInput {
  query: string;
  knowledge_base_id?: string;
  knowledge_base_ids?: string[];
  knowledge_ids?: string[];
  /** Bare tag IDs require exactly one explicit `knowledge_base_id`. */
  tag_ids?: string[];
  mentioned_items?: KnowledgeRetrieveTagMention[];
  enable_query_understand?: boolean;
  enable_query_expansion?: boolean;
  chat_model_id?: string;
  rerank_model_id?: string;
  /** Up to 100 user/assistant messages; the server injects complete recent rounds only. */
  history?: KnowledgeRetrieveHistoryMessage[];
}

/**
 * One source portion of a pre-v0.9.0 enhanced retrieval result.
 *
 * @deprecated WeKnora v0.9.0 returns `citations` instead; this field is retained for one release
 * so existing consumers keep compiling. Do not project evidence from it.
 */
export interface ContentSegment {
  text: string;
  chunk_id: string;
  knowledge_id: string;
  source_start: number;
  source_end: number;
  chunk_type: string;
}

/**
 * One evidence citation of an enhanced retrieval result.
 *
 * `start_at` and `end_at` are left-closed, right-open Unicode code-point (Go rune) offsets into
 * the Source Markdown artifact and must exact-slice to `text`. `locatable = false` marks
 * non-empty generated or range-untrusted text; both offsets are then `0` and the citation must
 * not be used for source slicing. `text` is always raw artifact text, so citations are not a
 * partition of result `content` and may include parent or sibling chunks.
 */
export interface Citation {
  chunk_id: string;
  knowledge_id: string;
  knowledge_base_id?: string;
  text: string;
  start_at: number;
  end_at: number;
  content_revision: number;
  chunk_type: string;
  locatable: boolean;
  source_locators?: JsonObject[];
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
  /** Parse attempt the citations were projected from; absent when the provider omits it. */
  parse_attempt?: number;
  /** SHA-256 of the Source Markdown artifact behind the citation ranges. */
  artifact_sha256?: string;
  /** `false` when the provider could not confirm artifact availability for this result. */
  artifact_available?: boolean;
  citations: Citation[];
  /** @deprecated Retired projection; evidence comes from `citations` only. */
  content_segments?: ContentSegment[];
}

/** Query-understanding metadata and ranked results from enhanced retrieval. */
export interface KnowledgeRetrieveData {
  rewrite_query: string;
  intent: KnowledgeRetrieveIntent;
  results: KnowledgeRetrieveResult[];
}

/** Knowledge search APIs. See the SDK README section "知识搜索" for usage examples.
 *
 * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-base.md
 */
export class SearchApi {
  constructor(private readonly http: HttpClient) {}

  /**
   * Run vector and keyword hybrid retrieval with optional document and tag scopes.
   *
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-base.md
   */
  hybrid(
    knowledgeBaseId: string,
    input: HybridSearchInput,
    options?: RequestOptions,
  ): Promise<SearchResult[]> {
    return this.http.data(`knowledge-bases/${encodePath(knowledgeBaseId)}/hybrid-search`, {
      method: "post",
      json: input,
      ...options,
    });
  }

  /**
   * Run the simplified cross-knowledge-base search endpoint.
   *
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-search.md
   */
  knowledge(input: KnowledgeSearchInput, options?: RequestOptions): Promise<SearchResult[]> {
    return this.http.data("knowledge-search", { method: "post", json: input, ...options });
  }

  /** Run enhanced retrieval with optional query understanding and expansion. */
  retrieve(
    input: KnowledgeRetrieveInput,
    options?: RequestOptions,
  ): Promise<KnowledgeRetrieveData> {
    return this.http.data("knowledge-retrieve", { method: "post", json: input, ...options });
  }
}
