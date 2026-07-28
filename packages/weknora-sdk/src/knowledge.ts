import { encodePath, type HttpClient, type RequestOptions, searchParams } from "./http.js";
import type { JsonObject, Page, TaskProgress } from "./types.js";

/** Server-side document parsing lifecycle. */
export type ParseStatus =
  | "pending"
  | "processing"
  | "finalizing"
  | "completed"
  | "failed"
  | "cancelled";

export interface KnowledgeArtifactMeta {
  artifact_type: string;
  format: string;
  sha256: string;
  size: number;
  created_at: string;
}

export interface KnowledgeArtifact {
  knowledge_id: string;
  parse_attempt: number;
  engine: string;
  artifact_type: string;
  format: string;
  sha256: string;
  size: number;
  content: string;
}

/** Options for retrieving one parsed artifact, including an optional parse attempt. */
export interface GetArtifactOptions extends RequestOptions {
  attempt?: number;
}

/** Detailed document-processing trace returned by WeKnora. */
export interface KnowledgeProcessingSpan {
  knowledge_id: string;
  attempt: number;
  span_id: string;
  parent_span_id?: string;
  name: string;
  kind: "root" | "stage" | string;
  status: "pending" | "running" | "done" | "failed" | string;
  input?: JsonObject;
  output?: JsonObject;
  started_at?: string;
  finished_at?: string;
  duration_ms?: number;
  created_at: string;
  updated_at: string;
  children?: KnowledgeProcessingSpan[];
}

/** Current document-processing stage and complete trace returned by WeKnora. */
export interface KnowledgeProcessingSpans {
  current_attempt: number;
  current_stage: string;
  knowledge_id: string;
  parse_status: ParseStatus;
  trace: KnowledgeProcessingSpan;
}

/** Knowledge metadata, file information, and current processing state. */
export interface Knowledge {
  id: string;
  tenant_id: number;
  knowledge_base_id: string;
  current_attempt: number;
  tag_id: string;
  type: "file" | "url" | "manual" | string;
  title: string;
  description: string;
  source: string;
  channel: string;
  parse_status: ParseStatus;
  summary_status: string;
  enable_status: "enabled" | "disabled" | string;
  embedding_model_id: string;
  file_name: string;
  file_type: string;
  file_size: number;
  file_hash: string;
  file_path: string;
  storage_size: number;
  metadata: JsonObject | null;
  created_at: string;
  updated_at: string;
  processed_at: string | null;
  error_message: string;
  deleted_at?: string | null;
}

/** Multipart file upload and per-document parsing overrides. */
export interface UploadKnowledgeInput {
  file: Blob;
  fileName?: string;
  metadata?: Record<string, string>;
  enableMultimodel?: boolean;
  processConfig?: JsonObject;
  tagId?: string;
  channel?: string;
}

/** Webpage or remote-file ingestion request. */
export interface CreateKnowledgeFromUrlInput {
  url: string;
  file_name?: string;
  file_type?: string;
  enable_multimodel?: boolean;
  title?: string;
  tag_id?: string;
  channel?: string;
}

/** Manually authored Markdown knowledge. */
export interface ManualKnowledgeInput {
  title: string;
  content: string;
  status?: string;
  tag_id?: string;
  channel?: string;
}

/** Mutable fields for manually authored Markdown knowledge. */
export type UpdateManualKnowledgeInput = Partial<ManualKnowledgeInput>;
/** Metadata fields accepted by the knowledge update endpoint. */
export interface UpdateKnowledgeInput {
  title?: string;
  description?: string;
  tag_id?: string | null;
  enable_status?: "enabled" | "disabled";
  metadata?: JsonObject | null;
}

/** Knowledge-base document list filters. */
export interface ListKnowledgeInput {
  page?: number;
  pageSize?: number;
  tagId?: string;
  keyword?: string;
  fileType?: string;
  parseStatus?: ParseStatus;
  source?: string;
  startTime?: string;
  endTime?: string;
}

interface KnowledgePageEnvelope {
  success: boolean;
  data: Knowledge[];
  total: number;
  page: number;
  page_size: number;
}

interface KnowledgeFilterEnvelope {
  success: boolean;
  data: Knowledge[];
  has_more: boolean;
}

/** Cross-knowledge-base filtering with offset pagination. */
export interface FilterKnowledgeInput {
  keyword?: string;
  offset?: number;
  limit?: number;
  fileTypes?: string[];
  agentId?: string;
}

/** Cross-knowledge-base filter result. */
export interface FilterKnowledgeResult {
  data: Knowledge[];
  hasMore: boolean;
}

/** Accepted asynchronous batch deletion task. */
export interface BatchDeleteResult {
  task_id: string;
  deleted_count: number;
}

/** Knowledge migration source, target, and vector handling mode. */
export interface MoveKnowledgeInput {
  knowledge_ids: string[];
  source_kb_id: string;
  target_kb_id: string;
  mode: "reuse_vectors" | "reparse";
}

/** Accepted asynchronous knowledge migration task. */
export interface MoveKnowledgeResult {
  task_id: string;
  source_kb_id: string;
  target_kb_id: string;
  knowledge_count: number;
  message: string;
}

/** Knowledge-base tag and optional usage statistics. */
export interface Tag {
  id: string;
  seq_id?: number;
  tenant_id: number;
  knowledge_base_id: string;
  name: string;
  color: string;
  sort_order: number;
  knowledge_count?: number;
  chunk_count?: number;
  created_at: string;
  updated_at: string;
}

/** Mutable tag fields. */
export interface TagInput {
  name: string;
  color?: string;
  sort_order?: number;
}

/** Parsed knowledge Chunk with source offsets and adjacency links. */
export interface Chunk {
  id: string;
  seq_id?: number;
  tenant_id: number;
  knowledge_id: string;
  knowledge_base_id: string;
  tag_id: string;
  content: string;
  chunk_index: number;
  is_enabled: boolean;
  status: number;
  start_at: number;
  end_at: number;
  pre_chunk_id: string;
  next_chunk_id: string;
  chunk_type: string;
  parent_chunk_id: string;
  relation_chunks: unknown;
  indirect_relation_chunks: unknown;
  metadata: JsonObject | null;
  content_hash: string;
  image_info: string;
  created_at: string;
  updated_at: string;
}

/** Mutable Chunk content and source-position fields. */
export interface UpdateChunkInput {
  content?: string;
  chunk_index?: number;
  is_enabled?: boolean;
  start_at?: number;
  end_at?: number;
  image_info?: string;
}

interface ChunkPageEnvelope {
  success: boolean;
  data: Chunk[];
  total: number;
  page: number;
  page_size: number;
}

/**
 * Knowledge ingestion, file access, tags, parsing tasks, and Chunk management.
 * See the SDK README section "知识管理" for end-to-end examples.
 *
 * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
 * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/tag.md
 * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/chunk.md
 */
export class KnowledgeApi {
  constructor(private readonly http: HttpClient) {}

  /**
   * Upload a file as multipart knowledge. Do not set the multipart Content-Type manually.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
   */
  upload(
    knowledgeBaseId: string,
    input: UploadKnowledgeInput,
    options?: RequestOptions,
  ): Promise<Knowledge> {
    const form = new FormData();
    if (input.fileName) form.append("file", input.file, input.fileName);
    else form.append("file", input.file);
    if (input.fileName) form.append("fileName", input.fileName);
    if (input.metadata) form.append("metadata", JSON.stringify(input.metadata));
    if (input.enableMultimodel !== undefined) {
      form.append("enable_multimodel", String(input.enableMultimodel));
    }
    if (input.processConfig) form.append("process_config", JSON.stringify(input.processConfig));
    if (input.tagId) form.append("tag_id", input.tagId);
    if (input.channel) form.append("channel", input.channel);
    return this.http.data(`knowledge-bases/${encodePath(knowledgeBaseId)}/knowledge/file`, {
      method: "post",
      body: form,
      ...options,
    });
  }

  /**
   * Create webpage or remote-file knowledge from a URL.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
   */
  createFromUrl(
    knowledgeBaseId: string,
    input: CreateKnowledgeFromUrlInput,
    options?: RequestOptions,
  ): Promise<Knowledge> {
    return this.http.data(`knowledge-bases/${encodePath(knowledgeBaseId)}/knowledge/url`, {
      method: "post",
      json: input,
      ...options,
    });
  }

  /**
   * Create manually authored Markdown knowledge.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
   */
  createManual(
    knowledgeBaseId: string,
    input: ManualKnowledgeInput,
    options?: RequestOptions,
  ): Promise<Knowledge> {
    return this.http.data(`knowledge-bases/${encodePath(knowledgeBaseId)}/knowledge/manual`, {
      method: "post",
      json: input,
      ...options,
    });
  }

  /**
   * List and filter knowledge in one knowledge base with page-based pagination.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
   */
  async list(
    knowledgeBaseId: string,
    input: ListKnowledgeInput = {},
    options?: RequestOptions,
  ): Promise<Page<Knowledge>> {
    const result = await this.http.page<KnowledgePageEnvelope>(
      `knowledge-bases/${encodePath(knowledgeBaseId)}/knowledge`,
      {
        searchParams: searchParams({
          page: input.page,
          page_size: input.pageSize,
          tag_id: input.tagId,
          keyword: input.keyword,
          file_type: input.fileType,
          parse_status: input.parseStatus,
          source: input.source,
          start_time: input.startTime,
          end_time: input.endTime,
        }),
        ...options,
      },
    );
    return {
      data: result.data,
      total: result.total,
      page: result.page,
      pageSize: result.page_size,
    };
  }

  /**
   * Get complete knowledge metadata, parse state, and parse errors.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
   */
  get(id: string, options?: RequestOptions): Promise<Knowledge> {
    return this.http.data(`knowledge/${encodePath(id)}`, options);
  }

  /** Fetch current document-processing stage and its complete trace. */
  getSpans(id: string, options?: RequestOptions): Promise<KnowledgeProcessingSpans> {
    return this.http.data(`knowledge/${encodePath(id)}/spans`, options);
  }

  /**
   * Fetch multiple knowledge records, optionally scoped for shared-resource authorization.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
   */
  batch(ids: string[], scope: { kbId?: string; agentId?: string } = {}, options?: RequestOptions) {
    return this.http.data<Knowledge[]>("knowledge/batch", {
      searchParams: searchParams({ ids, kb_id: scope.kbId, agent_id: scope.agentId }),
      ...options,
    });
  }

  /**
   * Filter knowledge across visible knowledge bases with offset pagination.
   * This is the RETRIEVE endpoint
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
   */
  async filter(
    input: FilterKnowledgeInput = {},
    options?: RequestOptions,
  ): Promise<FilterKnowledgeResult> {
    const result = await this.http.page<KnowledgeFilterEnvelope>("knowledge/search", {
      searchParams: searchParams({
        keyword: input.keyword,
        offset: input.offset,
        limit: input.limit,
        file_types: input.fileTypes?.join(","),
        agent_id: input.agentId,
      }),
      ...options,
    });
    return { data: result.data, hasMore: result.has_more };
  }

  /**
   * Update server-supported knowledge metadata fields.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
   */
  update(id: string, input: UpdateKnowledgeInput, options?: RequestOptions): Promise<void> {
    return this.http.void(`knowledge/${encodePath(id)}`, {
      method: "put",
      json: input,
      ...options,
    });
  }

  /**
   * Update manually authored Markdown knowledge.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
   */
  updateManual(
    id: string,
    input: UpdateManualKnowledgeInput,
    options?: RequestOptions,
  ): Promise<Knowledge> {
    return this.http.data(`knowledge/manual/${encodePath(id)}`, {
      method: "put",
      json: input,
      ...options,
    });
  }

  /**
   * Delete one knowledge record.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
   */
  delete(id: string, options?: RequestOptions): Promise<void> {
    return this.http.void(`knowledge/${encodePath(id)}`, { method: "delete", ...options });
  }

  /**
   * Asynchronously clear all knowledge from a knowledge base while preserving the base.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
   */
  clear(knowledgeBaseId: string, options?: RequestOptions): Promise<{ deleted_count: number }> {
    return this.http.data(`knowledge-bases/${encodePath(knowledgeBaseId)}/knowledge`, {
      method: "delete",
      ...options,
    });
  }

  /**
   * Submit a knowledge record for reparsing.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
   */
  reparse(id: string, options?: RequestOptions): Promise<Knowledge> {
    return this.http.data(`knowledge/${encodePath(id)}/reparse`, { method: "post", ...options });
  }

  /**
   * Cancel pending, processing, or finalizing parsing work.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
   */
  cancelParse(id: string, options?: RequestOptions): Promise<Knowledge> {
    return this.http.data(`knowledge/${encodePath(id)}/cancel-parse`, {
      method: "post",
      ...options,
    });
  }

  /**
   * Download the original file as a raw Fetch Response.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
   */
  download(id: string, options?: RequestOptions): Promise<Response> {
    return this.http.response(`knowledge/${encodePath(id)}/download`, options);
  }

  /**
   * Fetch inline preview content as a raw Fetch Response.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
   */
  preview(id: string, options?: RequestOptions): Promise<Response> {
    return this.http.response(`knowledge/${encodePath(id)}/preview`, options);
  }

  listArtifacts(id: string, options?: RequestOptions): Promise<KnowledgeArtifactMeta[]> {
    return this.http.data(`knowledge/${encodePath(id)}/artifacts`, options);
  }

  getArtifact(id: string, type: string, options?: GetArtifactOptions): Promise<KnowledgeArtifact> {
    const { attempt, ...requestOptions } = options ?? {};
    return this.http.data(`knowledge/${encodePath(id)}/artifact`, {
      searchParams: searchParams({ type, attempt }),
      ...requestOptions,
    });
  }

  /**
   * Submit an asynchronous batch deletion task for one knowledge base.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
   */
  batchDelete(kbId: string, ids: string[], options?: RequestOptions): Promise<BatchDeleteResult> {
    return this.http.data("knowledge/batch-delete", {
      method: "post",
      json: { kb_id: kbId, ids },
      ...options,
    });
  }

  /**
   * Move completed knowledge to a compatible target knowledge base.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
   */
  move(input: MoveKnowledgeInput, options?: RequestOptions): Promise<MoveKnowledgeResult> {
    return this.http.data("knowledge/move", { method: "post", json: input, ...options });
  }

  /**
   * Get progress for an asynchronous knowledge move task.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge.md
   */
  moveProgress(taskId: string, options?: RequestOptions): Promise<TaskProgress> {
    return this.http.data(`knowledge/move/progress/${encodePath(taskId)}`, options);
  }

  /**
   * Set or clear tags for multiple knowledge records.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/tag.md
   */
  updateTags(
    updates: Record<string, string | null>,
    kbId?: string,
    options?: RequestOptions,
  ): Promise<void> {
    return this.http.void("knowledge/tags", {
      method: "put",
      json: { updates, ...(kbId ? { kb_id: kbId } : {}) },
      ...options,
    });
  }

  /**
   * List knowledge-base tags with usage statistics.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/tag.md
   */
  async listTags(
    knowledgeBaseId: string,
    input: { page?: number; pageSize?: number; keyword?: string } = {},
    options?: RequestOptions,
  ): Promise<Page<Tag>> {
    const result = await this.http.data<{
      data: Tag[];
      total: number;
      page: number;
      page_size: number;
    }>(`knowledge-bases/${encodePath(knowledgeBaseId)}/tags`, {
      searchParams: searchParams({
        page: input.page,
        page_size: input.pageSize,
        keyword: input.keyword,
      }),
      ...options,
    });
    return {
      data: result.data,
      total: result.total,
      page: result.page,
      pageSize: result.page_size,
    };
  }

  /**
   * Create a tag in one knowledge base.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/tag.md
   */
  createTag(knowledgeBaseId: string, input: TagInput, options?: RequestOptions): Promise<Tag> {
    return this.http.data(`knowledge-bases/${encodePath(knowledgeBaseId)}/tags`, {
      method: "post",
      json: input,
      ...options,
    });
  }

  /**
   * Update a tag name, color, or order.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/tag.md
   */
  updateTag(
    knowledgeBaseId: string,
    tagId: string,
    input: Partial<TagInput>,
    options?: RequestOptions,
  ): Promise<Tag> {
    return this.http.data(
      `knowledge-bases/${encodePath(knowledgeBaseId)}/tags/${encodePath(tagId)}`,
      { method: "put", json: input, ...options },
    );
  }

  /**
   * Delete a tag, optionally forcing deletion when it is referenced.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/tag.md
   */
  deleteTag(
    knowledgeBaseId: string,
    tagId: string,
    force = false,
    options?: RequestOptions,
  ): Promise<void> {
    return this.http.void(
      `knowledge-bases/${encodePath(knowledgeBaseId)}/tags/${encodePath(tagId)}`,
      { method: "delete", searchParams: searchParams({ force: force || undefined }), ...options },
    );
  }

  /**
   * List Chunks for a knowledge record with optional Chunk-type filters.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/chunk.md
   */
  async listChunks(
    knowledgeId: string,
    input: { page?: number; pageSize?: number; chunkTypes?: string[] } = {},
    options?: RequestOptions,
  ): Promise<Page<Chunk>> {
    const result = await this.http.page<ChunkPageEnvelope>(`chunks/${encodePath(knowledgeId)}`, {
      searchParams: searchParams({
        page: input.page,
        page_size: input.pageSize,
        chunk_type: input.chunkTypes,
      }),
      ...options,
    });
    return {
      data: result.data,
      total: result.total,
      page: result.page,
      pageSize: result.page_size,
    };
  }

  /**
   * Get one Chunk directly by ID for citation backtracking.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/chunk.md
   */
  getChunk(chunkId: string, options?: RequestOptions): Promise<Chunk> {
    return this.http.data(`chunks/by-id/${encodePath(chunkId)}`, options);
  }

  /**
   * Update Chunk content, offsets, ordering, or enabled state.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/chunk.md
   */
  updateChunk(
    knowledgeId: string,
    chunkId: string,
    input: UpdateChunkInput,
    options?: RequestOptions,
  ): Promise<Chunk> {
    return this.http.data(`chunks/${encodePath(knowledgeId)}/${encodePath(chunkId)}`, {
      method: "put",
      json: input,
      ...options,
    });
  }

  /**
   * Delete one Chunk from a knowledge record.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/chunk.md
   */
  deleteChunk(knowledgeId: string, chunkId: string, options?: RequestOptions): Promise<void> {
    return this.http.void(`chunks/${encodePath(knowledgeId)}/${encodePath(chunkId)}`, {
      method: "delete",
      ...options,
    });
  }

  /**
   * Delete all Chunks belonging to a knowledge record.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/chunk.md
   */
  deleteAllChunks(knowledgeId: string, options?: RequestOptions): Promise<void> {
    return this.http.void(`chunks/${encodePath(knowledgeId)}`, { method: "delete", ...options });
  }
}
