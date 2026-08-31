export type WeKnoraTenantRole = "owner" | "admin" | "contributor" | "viewer";

/**
 * Raised when WeKnora rejects an LTI binding push with a deterministic
 * status (4xx). Retrying cannot change the outcome; only a corrected SIS
 * id or account state can. Transient failures (5xx, network) are rethrown
 * as-is so the convergence scan can retry them next sweep.
 */
export class WeKnoraBindingError extends Error {
  readonly permanent: boolean;

  constructor(message: string, permanent: boolean) {
    super(message);
    this.name = "WeKnoraBindingError";
    this.permanent = permanent;
  }
}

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
   * Deletes the knowledge base and resolves once it is gone, including when
   * it was already deleted (upstream 404), so deletion retries converge.
   * WeKnora stops the bound datasources: cron schedules are removed,
   * in-flight syncs are canceled, and heavy content cleanup runs async.
   */
  deleteKnowledgeBase(tenantId: string, kbId: string): Promise<void>;
  createDataSource(tenantId: string, input: WeKnoraDataSourceInput): Promise<{ id: string }>;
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
  /**
   * Upsert one directory binding (SIS id -> WeKnora account) referenced
   * through an LTI registration row. WeKnora derives the binding namespace
   * from the registration row itself.
   */
  pushLtiBinding(registrationId: number, externalUid: string, userId: string): Promise<void>;
}
