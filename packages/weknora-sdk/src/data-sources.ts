import { encodePath, type HttpClient, type RequestOptions, searchParams } from "./http.js";
import type { JsonObject } from "./types.js";

export type DataSourceSyncMode = "incremental" | "full" | string;
export type DataSourceStatus = "active" | "paused" | "error" | string;
export type DataSourceConflictStrategy = "overwrite" | "skip" | string;
export type SyncLogStatus = "running" | "success" | "partial" | "failed" | "canceled" | string;

export interface DataSourceConfig {
  type: string;
  resource_ids?: string[];
  settings?: JsonObject;
}

export interface CredentialConfiguredState {
  configured: boolean;
}

export interface DataSourceCredentialsState {
  credentials: CredentialConfiguredState;
}

export interface SyncItemError {
  title?: string;
  code?: string;
  params?: Record<string, string>;
  message?: string;
}

export interface SyncResult {
  total?: number;
  created?: number;
  updated?: number;
  deleted?: number;
  skipped?: number;
  failed?: number;
  errors?: SyncItemError[];
  next_cursor?: JsonObject;
}

export interface SyncLog {
  id: string;
  data_source_id: string;
  tenant_id: number;
  status: SyncLogStatus;
  started_at: string;
  finished_at: string | null;
  items_total: number;
  items_created: number;
  items_updated: number;
  items_deleted: number;
  items_skipped: number;
  items_failed: number;
  error_message: string;
  result?: SyncResult | null;
  created_at: string;
  updated_at: string;
}

export interface DataSource {
  id: string;
  external_id?: string;
  tenant_id: number;
  knowledge_base_id: string;
  name: string;
  type: string;
  config?: DataSourceConfig;
  sync_schedule: string;
  sync_mode: DataSourceSyncMode;
  status: DataSourceStatus;
  conflict_strategy: DataSourceConflictStrategy;
  sync_deletions: boolean;
  last_sync_at: string | null;
  last_sync_cursor?: JsonObject;
  last_sync_result?: SyncResult;
  error_message?: string;
  sync_log_retention_days: number;
  created_at: string;
  updated_at: string;
  total_items_synced: number;
  latest_sync_log?: SyncLog;
  credentials?: DataSourceCredentialsState;
}

export interface ListSyncLogsParams {
  limit?: number;
  offset?: number;
}

export interface CreateDataSourceInput {
  type: string;
  external_id?: string;
  name: string;
  knowledge_base_id: string;
  config: { resource_ids: string[] };
  sync_mode: string;
  sync_schedule: string;
  sync_deletions: boolean;
}

function validateListSyncLogsParams(params?: ListSyncLogsParams): void {
  if (!params) return;
  if (params.limit !== undefined) {
    if (!Number.isInteger(params.limit) || params.limit < 1 || params.limit > 100) {
      throw new Error("limit must be an integer between 1 and 100");
    }
  }
  if (params.offset !== undefined) {
    if (!Number.isInteger(params.offset) || params.offset < 0) {
      throw new Error("offset must be a non-negative integer");
    }
  }
}

/**
 * DataSource lookup and manual sync APIs.
 *
 * @see https://github.com/Tencent/WeKnora/blob/main/docs/数据源导入开发文档.md
 */
export class DataSourcesApi {
  constructor(private readonly http: HttpClient) {}

  /**
   * List DataSources bound to a Knowledge Base.
   *
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/数据源导入开发文档.md
   */
  list(knowledgeBaseId: string, options?: RequestOptions): Promise<DataSource[]> {
    return this.http.data("datasource", {
      searchParams: searchParams({ kb_id: knowledgeBaseId }),
      ...options,
    });
  }

  /**
   * Get a DataSource by ID.
   *
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/数据源导入开发文档.md
   */
  get(id: string, options?: RequestOptions): Promise<DataSource> {
    return this.http.data(`datasource/${encodePath(id)}`, options);
  }

  getByExternalId(
    knowledgeBaseId: string,
    externalId: string,
    options?: RequestOptions,
  ): Promise<DataSource> {
    return this.http.data("datasource/by-external-id", {
      ...options,
      searchParams: searchParams({ kb_id: knowledgeBaseId, external_id: externalId }),
    });
  }

  /**
   * Create a DataSource bound to a Knowledge Base.
   *
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/数据源导入开发文档.md
   */
  create(input: CreateDataSourceInput, options?: RequestOptions): Promise<DataSource> {
    return this.http.data("datasource", { method: "post", json: input, ...options });
  }

  /**
   * Replace the datasource credentials in full (plaintext).
   *
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/数据源导入开发文档.md
   */
  putCredentials(
    id: string,
    credentials: { access_token: string; refresh_token: string },
    options?: RequestOptions,
  ): Promise<void> {
    return this.http.void(`datasource/${encodePath(id)}/credentials`, {
      method: "put",
      json: { credentials },
      ...options,
    });
  }

  /**
   * Erase the stored credential map. Idempotent; the API answers 204 with
   * an empty body, and clearing an already-empty map succeeds.
   *
   * @see https://github.com/Tencent/WeKnora/blob/main/website-docs/04-api/02-api-infra.md
   */
  clearCredentials(id: string, options?: RequestOptions): Promise<void> {
    return this.http.void(`datasource/${encodePath(id)}/credentials/credentials`, {
      method: "delete",
      ...options,
    });
  }

  /** Pause sync runs, keeping the datasource and its data. */
  pause(id: string, options?: RequestOptions): Promise<void> {
    return this.http.void(`datasource/${encodePath(id)}/pause`, { method: "post", ...options });
  }

  /** Resume sync runs after a pause. */
  resume(id: string, options?: RequestOptions): Promise<void> {
    return this.http.void(`datasource/${encodePath(id)}/resume`, { method: "post", ...options });
  }

  /**
   * Trigger an asynchronous manual sync job.
   * Returns immediately with a `running` SyncLog; callers must poll `listSyncLogs` or `getSyncLog` for completion.
   *
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/数据源导入开发文档.md
   */
  triggerSync(id: string, options?: RequestOptions): Promise<SyncLog> {
    return this.http.data(`datasource/${encodePath(id)}/sync`, {
      method: "post",
      json: {},
      ...options,
    });
  }

  /**
   * List sync logs for a DataSource with optional pagination.
   *
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/数据源导入开发文档.md
   */
  listSyncLogs(
    id: string,
    params?: ListSyncLogsParams,
    options?: RequestOptions,
  ): Promise<SyncLog[]> {
    try {
      validateListSyncLogsParams(params);
    } catch (error) {
      return Promise.reject(error);
    }
    return this.http.data(`datasource/${encodePath(id)}/logs`, {
      searchParams: searchParams({
        limit: params?.limit,
        offset: params?.offset,
      }),
      ...options,
    });
  }

  /**
   * Get a single sync log by its ID.
   *
   * @see https://github.com/Tencent/WeKnora/blob/main/docs/数据源导入开发文档.md
   */
  getSyncLog(logId: string, options?: RequestOptions): Promise<SyncLog> {
    return this.http.data(`datasource/logs/${encodePath(logId)}`, options);
  }
}
