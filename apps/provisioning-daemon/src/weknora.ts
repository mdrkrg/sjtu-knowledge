export type WeKnoraTenantRole = "owner" | "admin" | "contributor" | "viewer";

export interface WeKnoraMember {
  userId: string;
  email: string;
  role: WeKnoraTenantRole;
}

export interface WeKnoraDataSourceInput {
  type: "canvas";
  /** Display name for the datasource; the daemon defaults it to course-<id>. */
  name: string;
  knowledgeBaseId: string;
  resourceIds: string[];
  syncSchedule: string;
  syncMode: "incremental";
  syncDeletions: boolean;
}

export type WeKnoraSyncLogStatus = "running" | "success" | "partial" | "failed" | "canceled";

/**
 * One sync run of a datasource; the error message drives failure detection.
 * WeKnora writes an empty string (not null) when a run succeeded, so an
 * empty message must not be treated as a failure.
 */
export interface WeKnoraSyncLogEntry {
  status: WeKnoraSyncLogStatus;
  errorMessage: string | null;
  startedAt: Date;
  finishedAt: Date | null;
}

/**
 * Control-plane operations against WeKnora called with the platform API key.
 * The implementation maps HTTP semantics onto this contract, for example a
 * duplicate user create resolves idempotently with the existing user id only
 * when both email and username match, and a partial identity conflict fails
 * (HTTP 409 upstream) instead of returning a mismatched account.
 * Tenant-scoped calls carry the tenant id so the backend can resolve the
 * workspace context.
 */
export interface WeKnoraGateway {
  createTenant(name: string): Promise<{ id: string }>;
  /**
   * Find a tenant by its exact name, returning the first match or null.
   * Used to adopt a resource created before a crash instead of recreating it.
   */
  findTenantByName(name: string): Promise<{ id: string } | null>;
  /**
   * Deletes the tenant and resolves once it is gone, including when it was
   * already deleted (upstream 404), so deletion retries converge like the
   * knowledge-base delete below.
   */
  deleteTenant(tenantId: string): Promise<void>;
  ensureUser(email: string, username: string): Promise<{ userId: string }>;
  addMember(
    tenantId: string,
    input: { email: string; role: "admin" | "viewer" },
  ): Promise<{ userId: string }>;
  listMembers(tenantId: string): Promise<WeKnoraMember[]>;
  removeMember(tenantId: string, userId: string): Promise<void>;
  createKnowledgeBase(tenantId: string, name: string): Promise<{ id: string }>;
  /**
   * Find a knowledge base by its exact name inside the tenant, returning the
   * first match or null. Used to adopt a resource created before a crash.
   */
  findKnowledgeBaseByName(tenantId: string, name: string): Promise<{ id: string } | null>;
  /**
   * Deletes the knowledge base and resolves once it is gone, including when
   * it was already deleted (upstream 404), so deletion retries converge.
   * WeKnora stops the bound datasources: cron schedules are removed,
   * in-flight syncs are canceled, and heavy content cleanup runs async.
   */
  deleteKnowledgeBase(tenantId: string, kbId: string): Promise<void>;
  createDataSource(tenantId: string, input: WeKnoraDataSourceInput): Promise<{ id: string }>;
  /**
   * Find a datasource by its exact name inside the knowledge base, returning
   * the first match or null. Used to adopt a resource created before a crash.
   */
  findDataSourceByName(
    tenantId: string,
    knowledgeBaseId: string,
    name: string,
  ): Promise<{ id: string } | null>;
  putCredentials(
    tenantId: string,
    dataSourceId: string,
    credentials: Record<string, unknown>,
  ): Promise<void>;
  /**
   * Erases the datasource's stored credential copy. The upstream wipe is
   * idempotent, and a missing datasource (404) resolves as success since
   * credentials cannot outlive it, so retries converge.
   */
  clearCredentials(tenantId: string, dataSourceId: string): Promise<void>;
  triggerSync(tenantId: string, dataSourceId: string): Promise<void>;
  pauseDataSource(tenantId: string, dataSourceId: string): Promise<void>;
  resumeDataSource(tenantId: string, dataSourceId: string): Promise<void>;
  /** Newest sync runs first, up to the requested limit. */
  listSyncLogs(
    tenantId: string,
    dataSourceId: string,
    limit: number,
  ): Promise<WeKnoraSyncLogEntry[]>;
}
