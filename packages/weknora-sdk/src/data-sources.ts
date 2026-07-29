import { encodePath, type HttpClient, type RequestOptions, searchParams } from "./http.js";
import type { JsonObject } from "./types.js";

export type DataSourceSyncMode = "incremental" | "full" | string;
export type DataSourceStatus = "active" | "paused" | "error" | string;
export type DataSourceConflictStrategy = "overwrite" | "skip" | string;
export type SyncLogStatus =
  | "running"
  | "success"
  | "partial"
  | "failed"
  | "canceled"
  | string;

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
