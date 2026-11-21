import { encodePath, type HttpClient, type RequestOptions, searchParams } from "./http.js";
import type { JsonObject, TaskProgress } from "./types.js";

/** WeKnora knowledge-base content model. */
export type KnowledgeBaseType = "document" | "faq";

/** Common document Chunk splitting settings. */
export interface ChunkingConfig {
  chunk_size?: number;
  chunk_overlap?: number;
  separators?: string[];
  [key: string]: unknown;
}

/** Knowledge-base resource and computed processing statistics. */
export interface KnowledgeBase {
  id: string;
  external_id?: string;
  name: string;
  type: KnowledgeBaseType;
  description: string;
  tenant_id: number;
  is_temporary?: boolean;
  is_pinned?: boolean;
  pinned_at?: string | null;
  chunking_config?: ChunkingConfig;
  image_processing_config?: JsonObject;
  embedding_model_id?: string;
  summary_model_id?: string;
  vlm_config?: JsonObject;
  asr_config?: JsonObject;
  extract_config?: JsonObject | null;
  faq_config?: JsonObject | null;
  question_generation_config?: JsonObject | null;
  storage_provider_config?: JsonObject | null;
  storage_config?: JsonObject;
  vector_store_id?: string;
  vector_store_name?: string;
  vector_store_source?: string;
  vector_store_engine_type?: string;
  vector_store_status?: string;
  knowledge_count?: number;
  chunk_count?: number;
  processing_count?: number;
  share_count?: number;
  my_permission?: "viewer" | "editor";
  created_at: string;
  updated_at: string;
}

/** Settings accepted while creating a knowledge base. */
export interface CreateKnowledgeBaseInput {
  name: string;
  external_id?: string;
  description?: string;
  type?: KnowledgeBaseType;
  is_temporary?: boolean;
  chunking_config?: ChunkingConfig;
  image_processing_config?: JsonObject;
  embedding_model_id?: string;
  summary_model_id?: string;
  vlm_config?: JsonObject;
  asr_config?: JsonObject;
  extract_config?: JsonObject | null;
  faq_config?: JsonObject | null;
  question_generation_config?: JsonObject | null;
  storage_provider_config?: JsonObject;
  storage_config?: JsonObject;
  vector_store_id?: string;
  [key: string]: unknown;
}

/** Mutable knowledge-base settings. */
export type UpdateKnowledgeBaseInput = Partial<
  Omit<CreateKnowledgeBaseInput, "type" | "external_id">
> & {
  external_id?: never;
  config?: JsonObject;
};

/** Asynchronous source-to-target knowledge-base copy request. */
export interface CopyKnowledgeBaseInput {
  source_id: string;
  target_id: string;
  task_id?: string;
}

/** Accepted knowledge-base copy task. */
export interface CopyKnowledgeBaseResult {
  task_id: string;
  source_id: string;
  target_id: string;
  message: string;
}

/** Result of duplicating knowledge-base settings. */
export interface DuplicateKnowledgeBaseResult {
  source_id: string;
  target_id: string;
  message: string;
  knowledge_base: KnowledgeBase;
}

/** Compatible target returned for cross-knowledge-base document migration. */
export interface KnowledgeBaseMoveTarget {
  id: string;
  name: string;
  type?: KnowledgeBaseType;
  embedding_model_id?: string;
}

/**
 * Knowledge-base lifecycle and asynchronous copy APIs.
 * See the SDK README section "知识库管理" for examples.
 *
 * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-base.md
 */
export class KnowledgeBasesApi {
  constructor(private readonly http: HttpClient) {}

  /**
   * Create a knowledge base owned by the authenticated Tenant.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-base.md
   */
  create(input: CreateKnowledgeBaseInput, options?: RequestOptions): Promise<KnowledgeBase> {
    return this.http.data("knowledge-bases", { method: "post", json: input, ...options });
  }

  /**
   * List knowledge bases visible to the authenticated context.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-base.md
   */
  list(options?: RequestOptions): Promise<KnowledgeBase[]> {
    return this.http.data("knowledge-bases", options);
  }

  /**
   * Get a knowledge base by ID.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-base.md
   */
  get(id: string, options?: RequestOptions): Promise<KnowledgeBase> {
    return this.http.data(`knowledge-bases/${encodePath(id)}`, options);
  }

  getByExternalId(externalId: string, options?: RequestOptions): Promise<KnowledgeBase> {
    return this.http.data("knowledge-bases/by-external-id", {
      ...options,
      searchParams: searchParams({ external_id: externalId }),
    });
  }

  /** Download an original knowledge-base file without parsing its response body. */
  downloadFile(id: string, filePath: string, options?: RequestOptions): Promise<Response> {
    return this.http.response(`knowledge-bases/${encodePath(id)}/files`, {
      searchParams: searchParams({ file_path: filePath }),
      ...options,
    });
  }

  /**
   * Update a knowledge base without changing its vector-store ownership.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-base.md
   */
  update(
    id: string,
    input: UpdateKnowledgeBaseInput,
    options?: RequestOptions,
  ): Promise<KnowledgeBase> {
    return this.http.data(`knowledge-bases/${encodePath(id)}`, {
      method: "put",
      json: input,
      ...options,
    });
  }

  /**
   * Delete a knowledge base.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-base.md
   */
  delete(id: string, options?: RequestOptions): Promise<void> {
    return this.http.void(`knowledge-bases/${encodePath(id)}`, { method: "delete", ...options });
  }

  /**
   * Toggle the authenticated user's pin state for a knowledge base.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-base.md
   */
  togglePin(id: string, options?: RequestOptions): Promise<KnowledgeBase> {
    return this.http.data(`knowledge-bases/${encodePath(id)}/pin`, {
      method: "put",
      ...options,
    });
  }

  /**
   * Start an asynchronous knowledge-base content copy task.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-base.md
   */
  copy(input: CopyKnowledgeBaseInput, options?: RequestOptions): Promise<CopyKnowledgeBaseResult> {
    return this.http.data("knowledge-bases/copy", { method: "post", json: input, ...options });
  }

  /**
   * Get progress for a knowledge-base copy task.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-base.md
   */
  copyProgress(taskId: string, options?: RequestOptions): Promise<TaskProgress> {
    return this.http.data(`knowledge-bases/copy/progress/${encodePath(taskId)}`, options);
  }

  /**
   * Duplicate knowledge-base settings without copying its contents.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-base.md
   */
  duplicate(id: string, options?: RequestOptions): Promise<DuplicateKnowledgeBaseResult> {
    return this.http.data(`knowledge-bases/${encodePath(id)}/duplicate`, {
      method: "post",
      ...options,
    });
  }

  /**
   * List compatible target knowledge bases for document migration.
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-base.md
   */
  moveTargets(id: string, options?: RequestOptions): Promise<KnowledgeBaseMoveTarget[]> {
    return this.http.data(`knowledge-bases/${encodePath(id)}/move-targets`, options);
  }
}
