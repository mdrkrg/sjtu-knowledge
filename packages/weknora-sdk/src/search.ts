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

/**
 * Knowledge retrieval APIs. See the SDK README section "知识搜索" for usage examples.
 *
 * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-base.md
 * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-search.md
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
}
