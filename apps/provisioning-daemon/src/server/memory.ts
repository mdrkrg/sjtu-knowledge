import {
  type AppliedLocalTransition,
  applyLocalTransition as applyTransitionFields,
  type ContentSyncLogEntry,
  type ContentSyncLogRepository,
  type ContentSyncStatus,
  type CourseTeacher,
  type CourseTeachersRepository,
  clearedCredentialPushRetry,
  clearedDeleteRetry,
  clearedPauseRetry,
  clearedRevokeRetry,
  clearedSyncRequestRetry,
  type DlqEntry,
  type DlqRepository,
  type Enrollment,
  type EnrollmentsRepository,
  type Grant,
  type GrantsRepository,
  type LocalTransitionRequest,
  type ManagementFailure,
  type ManagementOperation,
  managementFailureFields,
  nextGrantState,
  type PendingGrantInput,
  type RosterSyncLogEntry,
  type RosterSyncLogRepository,
  type RosterSyncStatus,
  revokeFailureFields,
  type TeacherToken,
  type TokensRepository,
} from "@sjtu-knowledge/provisioning-core";
import { isRevocationBlocked } from "@sjtu-knowledge/provisioning-core/status";
import {
  CanvasApiError,
  type CanvasClient,
  type CanvasCourse,
  type CanvasEnrollment,
  type CanvasEnrollmentPage,
} from "../canvas.ts";
import type { Vault } from "../vault.ts";
import type {
  WeKnoraDataSourceInput,
  WeKnoraGateway,
  WeKnoraMember,
  WeKnoraResourceInput,
  WeKnoraSyncLogEntry,
} from "../weknora.ts";

let nextId = 1;

export interface CallRecord {
  op: string;
  args: unknown[];
}

/** Mirrors the PostgreSQL desired-state guard for management failure writes. */
function managementDesiredState(grant: Grant, operation: ManagementOperation): boolean {
  switch (operation) {
    case "pause":
      return grant.syncPausedAt !== null && grant.syncPauseAppliedAt === null;
    case "sync_request":
      return grant.syncRequestedAt !== null;
    case "credential_push":
      return grant.credentialPushNextRetryAt !== null;
    case "delete":
      return grant.status === "deleting" || grant.status === "delete_error";
  }
}

/**
 * In-memory dev backend for the daemon: every repository and client is
 * backed by plain collections, so the CLI runs without Postgres. State is
 * lost on restart, and the vault and clients are pass-through stand-ins for
 * the real AES-GCM vault and HTTP clients.
 */
export class InMemoryGrantsRepository implements GrantsRepository {
  grants: Grant[] = [];
  private claimed = new Set<number>();

  async claimPending(limit: number): Promise<Grant[]> {
    const rows = this.grants
      .filter((grant) => grant.status === "pending" && !this.claimed.has(grant.courseId))
      .slice(0, limit);
    for (const row of rows) this.claimed.add(row.courseId);
    return rows;
  }

  async getByCourseId(courseId: number): Promise<Grant | null> {
    return this.grants.find((grant) => grant.courseId === courseId) ?? null;
  }

  async claimById(courseId: number): Promise<Grant | null> {
    const row = this.grants.find((grant) => grant.courseId === courseId);
    if (row === undefined || this.claimed.has(courseId)) return null;
    this.claimed.add(courseId);
    return row;
  }

  async releaseClaim(courseId: number): Promise<void> {
    this.claimed.delete(courseId);
  }

  async update(grant: Grant): Promise<void> {
    const index = this.grants.findIndex((row) => row.courseId === grant.courseId);
    if (index >= 0) this.grants[index] = grant;
    else this.grants.push(grant);
  }

  async backfillActiveSyncTeacherSisUserId(
    courseId: number,
    teacherEmail: string,
    sisUserId: string,
  ): Promise<boolean> {
    const grant = this.grants.find(
      (row) =>
        row.courseId === courseId &&
        row.activeSyncTeacherEmail === teacherEmail &&
        row.activeSyncTeacherSisUserId === null,
    );
    if (grant === undefined) return false;
    grant.activeSyncTeacherSisUserId = sisUserId;
    grant.updatedAt = new Date();
    return true;
  }

  async insertPending(grant: PendingGrantInput): Promise<void> {
    if (this.grants.some((row) => row.courseId === grant.courseId)) return;
    const now = new Date();
    this.grants.push({
      courseId: grant.courseId,
      activeSyncTeacherEmail: grant.activeSyncTeacherEmail,
      activeSyncTeacherSisUserId: grant.activeSyncTeacherSisUserId,
      status: "pending",
      tenantId: null,
      kbId: null,
      dsId: null,
      ltiContextId: null,
      lastSyncError: null,
      termId: grant.termId,
      termName: grant.termName,
      courseName: grant.courseName,
      courseCode: grant.courseCode,
      sisCourseId: grant.sisCourseId ?? null,
      syncPausedAt: null,
      syncPauseAppliedAt: null,
      syncPausedBy: null,
      syncPauseReason: null,
      syncRequestedAt: null,
      ...clearedPauseRetry(),
      ...clearedSyncRequestRetry(),
      ...clearedCredentialPushRetry(),
      ...clearedDeleteRetry(),
      createdAt: now,
      updatedAt: now,
    });
  }

  async applyLocalTransition(
    courseId: number,
    input: LocalTransitionRequest,
  ): Promise<AppliedLocalTransition | null> {
    const grant = this.grants.find((row) => row.courseId === courseId);
    if (grant === undefined) return null;
    const plan = nextGrantState(grant.status);
    // A deferred transition writes nothing: the deletion owns the row until
    // it lands `purged`.
    if (plan.kind !== "defer") {
      grant.updatedAt = new Date();
      Object.assign(grant, applyTransitionFields(grant, plan, input));
    }
    return { courseId, plan };
  }

  async requestPause(
    courseId: number,
    input: { pausedBy: string; reason: string | null; at: Date },
  ): Promise<boolean> {
    const grant = this.grants.find(
      (row) => row.courseId === courseId && row.status === "active" && row.syncPausedAt === null,
    );
    if (grant === undefined) return false;
    grant.syncPausedAt = input.at;
    grant.syncPauseAppliedAt = null;
    grant.syncPausedBy = input.pausedBy;
    grant.syncPauseReason = input.reason;
    Object.assign(grant, clearedPauseRetry());
    grant.updatedAt = new Date();
    return true;
  }

  async requestResume(courseId: number, at: Date): Promise<boolean> {
    const grant = this.grants.find(
      (row) => row.courseId === courseId && row.status === "active" && row.syncPausedAt !== null,
    );
    if (grant === undefined) return false;
    grant.syncPausedAt = null;
    grant.syncPauseAppliedAt = null;
    grant.syncPausedBy = null;
    grant.syncPauseReason = null;
    grant.syncRequestedAt = grant.syncRequestedAt ?? at;
    Object.assign(grant, clearedPauseRetry(), clearedSyncRequestRetry());
    grant.updatedAt = new Date();
    return true;
  }

  async requestSync(courseId: number, at: Date): Promise<boolean> {
    const grant = this.grants.find(
      (row) => row.courseId === courseId && row.status === "active" && row.syncPausedAt === null,
    );
    if (grant === undefined) return false;
    grant.syncRequestedAt = at;
    Object.assign(grant, clearedSyncRequestRetry());
    grant.updatedAt = new Date();
    return true;
  }

  async applyRevocationDemand(
    courseId: number,
    input: { replacementEmail: string | null; at: Date },
  ): Promise<boolean> {
    const grant = this.grants.find(
      (row) => row.courseId === courseId && !isRevocationBlocked(row.status),
    );
    if (grant === undefined) return false;
    if (input.replacementEmail === null) {
      grant.status = "deleting";
    } else {
      grant.activeSyncTeacherEmail = input.replacementEmail;
      grant.activeSyncTeacherSisUserId = null;
      grant.syncRequestedAt = grant.syncRequestedAt ?? input.at;
    }
    Object.assign(grant, clearedDeleteRetry());
    grant.updatedAt = new Date();
    return true;
  }

  async claimActiveForSweep(limit: number): Promise<Grant[]> {
    return this.grants
      .filter((grant) => grant.status === "active" && grant.syncPausedAt === null)
      .slice(0, limit);
  }
  async claimActiveForManagement(limit: number, now: Date): Promise<Grant[]> {
    return this.grants
      .filter(
        (grant) =>
          grant.status === "active" &&
          grant.syncPausedAt !== null &&
          grant.syncPauseAppliedAt === null &&
          grant.syncPauseExhaustedAt === null &&
          (grant.syncPauseNextRetryAt === null || grant.syncPauseNextRetryAt <= now),
      )
      .slice(0, limit);
  }

  async claimDeleting(limit: number, now: Date): Promise<Grant[]> {
    return this.grants
      .filter(
        (grant) =>
          (grant.status === "deleting" || grant.status === "delete_error") &&
          grant.deleteExhaustedAt === null &&
          (grant.deleteNextRetryAt === null || grant.deleteNextRetryAt <= now),
      )
      .slice(0, limit);
  }

  async claimDueSyncRequests(limit: number, now: Date): Promise<Grant[]> {
    return this.grants
      .filter(
        (grant) =>
          grant.status === "active" &&
          grant.syncPausedAt === null &&
          grant.syncRequestedAt !== null &&
          grant.syncRequestExhaustedAt === null &&
          (grant.syncRequestNextRetryAt === null || grant.syncRequestNextRetryAt <= now),
      )
      .slice(0, limit);
  }

  async claimDueCredentialPushes(limit: number, now: Date): Promise<Grant[]> {
    return this.grants
      .filter(
        (grant) =>
          grant.status === "active" &&
          grant.credentialPushNextRetryAt !== null &&
          grant.credentialPushExhaustedAt === null &&
          grant.credentialPushNextRetryAt <= now,
      )
      .slice(0, limit);
  }

  async recordOperationFailure(
    courseId: number,
    operation: ManagementOperation,
    failure: ManagementFailure,
  ): Promise<void> {
    const grant = this.grants.find((row) => row.courseId === courseId);
    if (grant === undefined || !managementDesiredState(grant, operation)) return;
    Object.assign(grant, managementFailureFields(operation, failure), { updatedAt: new Date() });
  }

  async clearCredentialPushRetry(courseId: number): Promise<void> {
    const grant = this.grants.find((row) => row.courseId === courseId);
    if (grant === undefined) return;
    Object.assign(grant, clearedCredentialPushRetry());
    grant.updatedAt = new Date();
  }

  async markCredentialPushPending(courseId: number, error: string): Promise<void> {
    const grant = this.grants.find((row) => row.courseId === courseId);
    if (grant === undefined || grant.credentialPushExhaustedAt !== null) return;
    grant.credentialPushNextRetryAt = new Date();
    grant.credentialPushLastError = error;
    grant.lastSyncError = error;
  }

  async markPauseApplied(courseId: number): Promise<void> {
    const grant = this.grants.find((row) => row.courseId === courseId);
    if (grant === undefined || grant.syncPausedAt === null) return;
    grant.syncPauseAppliedAt = new Date();
    Object.assign(grant, clearedPauseRetry());
    grant.lastSyncError = null;
    grant.updatedAt = new Date();
  }

  async clearSyncRequest(courseId: number): Promise<void> {
    const grant = this.grants.find((row) => row.courseId === courseId);
    if (grant === undefined || grant.syncRequestedAt === null) return;
    grant.syncRequestedAt = null;
    Object.assign(grant, clearedSyncRequestRetry());
    grant.lastSyncError = null;
    grant.updatedAt = new Date();
  }

  async markPurged(courseId: number): Promise<void> {
    const grant = this.grants.find((row) => row.courseId === courseId);
    if (grant === undefined || (grant.status !== "deleting" && grant.status !== "delete_error")) {
      return;
    }
    grant.status = "purged";
    grant.tenantId = null;
    grant.kbId = null;
    grant.dsId = null;
    Object.assign(grant, clearedDeleteRetry());
    grant.lastSyncError = null;
    grant.updatedAt = new Date();
  }

  async listByActiveSyncTeacher(teacherEmail: string): Promise<Grant[]> {
    return this.grants.filter((grant) => grant.activeSyncTeacherEmail === teacherEmail);
  }
}

export class InMemoryCourseTeachersRepository implements CourseTeachersRepository {
  rows: CourseTeacher[] = [];

  async listByCourse(courseId: number): Promise<CourseTeacher[]> {
    return this.rows
      .filter((row) => row.courseId === courseId)
      .sort(
        (left, right) =>
          left.authorizedAt.getTime() - right.authorizedAt.getTime() ||
          left.teacherEmail.localeCompare(right.teacherEmail),
      );
  }

  async listPendingByCourse(courseId: number): Promise<CourseTeacher[]> {
    return this.rows.filter((row) => row.courseId === courseId && row.status === "pending");
  }
  async listRevoking(limit: number, now: Date): Promise<CourseTeacher[]> {
    return this.rows
      .filter(
        (row) =>
          row.status === "revoking" &&
          row.revokeExhaustedAt === null &&
          (row.revokeNextRetryAt === null || row.revokeNextRetryAt <= now),
      )
      .slice(0, limit);
  }

  async recordRevokeFailure(
    courseId: number,
    teacherEmail: string,
    failure: ManagementFailure,
  ): Promise<void> {
    const row = this.rows.find(
      (candidate) => candidate.courseId === courseId && candidate.teacherEmail === teacherEmail,
    );
    if (row === undefined || (row.status !== "revoking" && row.status !== "revoke_failed")) return;
    Object.assign(row, revokeFailureFields(failure), { updatedAt: new Date() });
  }

  async resolveRevocationsForCourse(courseId: number): Promise<void> {
    for (const row of this.rows) {
      if (
        row.courseId === courseId &&
        (row.status === "revoking" || row.status === "revoke_failed")
      ) {
        row.status = "revoked";
        row.revokedAt = new Date();
        Object.assign(row, clearedRevokeRetry());
        row.updatedAt = new Date();
      }
    }
  }

  async updateStatus(
    courseId: number,
    teacherEmail: string,
    status: CourseTeacher["status"],
  ): Promise<void> {
    const row = this.rows.find(
      (candidate) => candidate.courseId === courseId && candidate.teacherEmail === teacherEmail,
    );
    if (row) {
      row.status = status;
      if (status === "revoked") {
        row.revokedAt = new Date();
        Object.assign(row, clearedRevokeRetry());
      }
      row.updatedAt = new Date();
    }
  }

  async upsert(teacher: CourseTeacher): Promise<void> {
    const index = this.rows.findIndex(
      (candidate) =>
        candidate.courseId === teacher.courseId && candidate.teacherEmail === teacher.teacherEmail,
    );
    if (index >= 0) this.rows[index] = { ...teacher };
    else this.rows.push({ ...teacher });
  }
}

export class InMemoryTokensRepository implements TokensRepository {
  tokens = new Map<string, TeacherToken>();
  private readonly relations: {
    grants: InMemoryGrantsRepository;
    courseTeachers: InMemoryCourseTeachersRepository;
  };

  constructor(relations: InMemoryTokensRepository["relations"]) {
    this.relations = relations;
  }

  async get(teacherEmail: string): Promise<TeacherToken | null> {
    return this.tokens.get(teacherEmail) ?? null;
  }

  async save(token: TeacherToken): Promise<void> {
    this.tokens.set(token.teacherEmail, token);
  }

  async deleteInactiveOlderThan(cutoff: Date): Promise<number> {
    const { grants, courseTeachers } = this.relations;
    const before = this.tokens.size;
    for (const email of [...this.tokens.keys()]) {
      const teacherGrants = grants.grants.filter((grant) => grant.activeSyncTeacherEmail === email);
      const hasLiveGrant = teacherGrants.some(
        (grant) => grant.status !== "archived" && grant.status !== "purged",
      );
      const hasRecentGrant = teacherGrants.some((grant) => grant.updatedAt >= cutoff);
      const hasLiveCourseRole = courseTeachers.rows.some(
        (row) =>
          row.teacherEmail === email &&
          (row.status === "pending" || row.status === "active") &&
          grants.grants.some(
            (grant) =>
              grant.courseId === row.courseId &&
              grant.status !== "archived" &&
              grant.status !== "purged",
          ),
      );
      const hasRecentCourseRole = courseTeachers.rows.some(
        (row) => row.teacherEmail === email && row.updatedAt >= cutoff,
      );
      if (!hasLiveGrant && !hasLiveCourseRole && !hasRecentGrant && !hasRecentCourseRole) {
        this.tokens.delete(email);
      }
    }
    return before - this.tokens.size;
  }
}

export class InMemoryEnrollmentsRepository implements EnrollmentsRepository {
  rows: Enrollment[] = [];

  async listByCourse(courseId: number): Promise<Enrollment[]> {
    return this.rows.filter((row) => row.courseId === courseId);
  }

  async upsert(enrollment: Enrollment): Promise<void> {
    const index = this.rows.findIndex(
      (row) =>
        row.courseId === enrollment.courseId &&
        row.studentSisUserId === enrollment.studentSisUserId,
    );
    if (index >= 0) {
      this.rows[index] = enrollment;
    } else {
      this.rows.push(enrollment);
    }
  }

  async markLeftForCourse(courseId: number): Promise<void> {
    const now = new Date();
    for (const row of this.rows) {
      if (row.courseId === courseId && row.status === "active") {
        row.status = "left";
        row.updatedAt = now;
      }
    }
  }

  async deleteLeftOlderThan(cutoff: Date): Promise<number> {
    const before = this.rows.length;
    this.rows = this.rows.filter((row) => !(row.status === "left" && row.updatedAt < cutoff));
    return before - this.rows.length;
  }
}

export class InMemoryRosterSyncLogRepository implements RosterSyncLogRepository {
  entries: RosterSyncLogEntry[] = [];

  async append(
    courseId: number,
    status: RosterSyncStatus,
    error: string | null = null,
  ): Promise<void> {
    this.entries.push({ id: nextId++, courseId, status, error, runAt: new Date() });
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.runAt >= cutoff);
    return before - this.entries.length;
  }
}

export class InMemoryContentSyncLogRepository implements ContentSyncLogRepository {
  entries: ContentSyncLogEntry[] = [];

  async append(
    courseId: number,
    status: ContentSyncStatus,
    error: string | null,
    startedAt: Date,
    finishedAt: Date | null,
  ): Promise<void> {
    this.entries.push({
      id: nextId++,
      courseId,
      status,
      error,
      startedAt,
      finishedAt,
      observedAt: new Date(),
    });
  }

  async latest(courseId: number): Promise<ContentSyncLogEntry | null> {
    return [...this.entries].reverse().find((entry) => entry.courseId === courseId) ?? null;
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.observedAt >= cutoff);
    return before - this.entries.length;
  }
}

export class InMemoryDlqRepository implements DlqRepository {
  entries: DlqEntry[] = [];

  async enqueue(entry: {
    courseId: number;
    operation: string;
    payload: unknown;
    error: string;
  }): Promise<DlqEntry> {
    const row: DlqEntry = {
      id: nextId++,
      courseId: entry.courseId,
      operation: entry.operation,
      payload: entry.payload,
      error: entry.error,
      retries: 0,
      // Match the postgres backend: a fresh entry is due now and stamped now.
      nextRetryAt: new Date(),
      createdAt: new Date(),
    };
    this.entries.push(row);
    return row;
  }

  async claimDue(limit: number): Promise<DlqEntry[]> {
    return this.entries
      .filter((entry) => entry.nextRetryAt.getTime() <= Date.now())
      .slice(0, limit);
  }

  async findById(id: number): Promise<DlqEntry | null> {
    return this.entries.find((entry) => entry.id === id) ?? null;
  }

  async markSucceeded(id: number): Promise<void> {
    this.entries = this.entries.filter((entry) => entry.id !== id);
  }

  async markFailed(id: number, error: string, nextRetryAt: Date): Promise<void> {
    const row = this.entries.find((entry) => entry.id === id);
    if (row) {
      row.error = error;
      row.retries += 1;
      row.nextRetryAt = nextRetryAt;
    }
  }

  async markParked(id: number, error: string, nextRetryAt: Date): Promise<void> {
    const row = this.entries.find((entry) => entry.id === id);
    if (row) {
      row.error = error;
      row.nextRetryAt = nextRetryAt;
    }
  }

  async deleteByCourse(
    courseId: number,
    operations: readonly string[],
    before?: Date,
  ): Promise<number> {
    const ops = new Set(operations);
    const countBefore = this.entries.length;
    this.entries = this.entries.filter(
      (entry) =>
        entry.courseId !== courseId ||
        !ops.has(entry.operation) ||
        (before !== undefined && entry.createdAt >= before),
    );
    return countBefore - this.entries.length;
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.createdAt >= cutoff);
    return before - this.entries.length;
  }
}

export class InMemoryVault implements Vault {
  /** Maps a stored envelope to its plaintext; bare test strings pass through. */
  tokens = new Map<string, string>();

  async encrypt(plaintext: string): Promise<string> {
    return plaintext;
  }

  async decrypt(envelope: string): Promise<string> {
    const plaintext = this.tokens.get(envelope);
    if (plaintext !== undefined) return plaintext;
    // Real envelopes are v1.nonce.ciphertext.tag and must be mapped in tests;
    // passing one through would silently mask envelope/plaintext mixups.
    if (envelope.includes(".")) {
      throw new Error(`no plaintext mapped for vault envelope ${envelope}`);
    }
    return envelope;
  }
}

export class InMemoryWeKnoraGateway implements WeKnoraGateway {
  calls: CallRecord[] = [];
  failures = new Map<string, Error>();
  private failNextOps = new Map<string, Error>();
  membersByTenant = new Map<string, WeKnoraMember[]>();
  syncLogs = new Map<string, WeKnoraSyncLogEntry[]>();
  private tenants = new Map<string, { id: string; externalId: string }>();
  private knowledgeBases = new Map<string, { id: string; tenantId: string; externalId: string }>();
  private dataSources = new Map<
    string,
    { id: string; tenantId: string; kbId: string; externalId: string }
  >();
  private ensured = new Map<string, string>();
  private emailToUsername = new Map<string, string>();
  private usernameToEmail = new Map<string, string>();
  private nextTenantId = 1;
  private nextUserId = 1;
  private nextKbId = 1;
  private nextDsId = 1;

  /** Make the next invocation of op throw error, once. */
  failNext(op: string, error: Error): void {
    this.failNextOps.set(op, error);
  }

  private maybeFail(op: string): void {
    const next = this.failNextOps.get(op);
    if (next !== undefined) {
      this.failNextOps.delete(op);
      throw next;
    }
    const error = this.failures.get(op);
    if (error) throw error;
  }

  private record(op: string, args: unknown[]): void {
    this.calls.push({ op, args });
  }

  /** The first stored value matching the predicate, or null when none does. */
  private firstMatch<T>(values: Iterable<T>, matches: (value: T) => boolean): T | null {
    for (const value of values) {
      if (matches(value)) return value;
    }
    return null;
  }

  async createTenant(input: WeKnoraResourceInput): Promise<{ id: string }> {
    this.maybeFail("createTenant");
    this.record("createTenant", [input]);
    const id = `tenant-${this.nextTenantId++}`;
    this.tenants.set(id, { id, externalId: input.externalId });
    return { id };
  }
  async findTenantByExternalId(externalId: string): Promise<{ id: string } | null> {
    this.maybeFail("findTenantByExternalId");
    this.record("findTenantByExternalId", [externalId]);
    return this.firstMatch(this.tenants.values(), (tenant) => tenant.externalId === externalId);
  }
  async deleteTenant(tenantId: string): Promise<void> {
    this.maybeFail("deleteTenant");
    this.record("deleteTenant", [tenantId]);
    this.membersByTenant.delete(tenantId);
    this.tenants.delete(tenantId);
    for (const [id, kb] of this.knowledgeBases) {
      if (kb.tenantId === tenantId) this.knowledgeBases.delete(id);
    }
    for (const [id, ds] of this.dataSources) {
      if (ds.tenantId === tenantId) this.dataSources.delete(id);
    }
  }

  async ensureUser(email: string, username: string): Promise<{ userId: string }> {
    this.maybeFail("ensureUser");
    this.record("ensureUser", [email, username]);
    // An idempotent duplicate requires both identities to match.
    // A partial collision with another user conflicts.
    const existingEmail = this.usernameToEmail.get(username);
    const existingUsername = this.emailToUsername.get(email);
    if (
      (existingEmail !== undefined && existingEmail !== email) ||
      (existingUsername !== undefined && existingUsername !== username)
    ) {
      throw new Error("email and username refer to conflicting existing identities");
    }
    const userId = this.ensured.get(email) ?? `user-${this.nextUserId++}`;
    this.ensured.set(email, userId);
    this.emailToUsername.set(email, username);
    this.usernameToEmail.set(username, email);
    return { userId };
  }

  async addMember(
    tenantId: string,
    input: { email: string; role: "admin" | "viewer" },
  ): Promise<{ userId: string }> {
    this.maybeFail("addMember");
    this.record("addMember", [tenantId, input]);
    // Members must be pre-created with ensureUser first, mirroring the real
    // API which only accepts existing users.
    const userId = this.ensured.get(input.email);
    if (userId === undefined) {
      throw new Error(`user not ensured: ${input.email}`);
    }
    const members = this.membersByTenant.get(tenantId) ?? [];
    members.push({ userId, email: input.email, role: input.role });
    this.membersByTenant.set(tenantId, members);
    return { userId };
  }

  async listMembers(tenantId: string): Promise<WeKnoraMember[]> {
    this.maybeFail("listMembers");
    this.record("listMembers", [tenantId]);
    return this.membersByTenant.get(tenantId) ?? [];
  }

  async removeMember(tenantId: string, userId: string): Promise<void> {
    this.maybeFail("removeMember");
    this.record("removeMember", [tenantId, userId]);
  }

  async createKnowledgeBase(
    tenantId: string,
    input: WeKnoraResourceInput,
  ): Promise<{ id: string }> {
    this.maybeFail("createKnowledgeBase");
    this.record("createKnowledgeBase", [tenantId, input]);
    const id = `kb-${this.nextKbId++}`;
    this.knowledgeBases.set(id, {
      id,
      tenantId,
      externalId: input.externalId,
    });
    return { id };
  }

  async findKnowledgeBaseByExternalId(
    tenantId: string,
    externalId: string,
  ): Promise<{ id: string } | null> {
    this.maybeFail("findKnowledgeBaseByExternalId");
    this.record("findKnowledgeBaseByExternalId", [tenantId, externalId]);
    const match = this.firstMatch(
      this.knowledgeBases.values(),
      (kb) => kb.tenantId === tenantId && kb.externalId === externalId,
    );
    return match === null ? null : { id: match.id };
  }

  async deleteKnowledgeBase(tenantId: string, kbId: string): Promise<void> {
    this.maybeFail("deleteKnowledgeBase");
    this.record("deleteKnowledgeBase", [tenantId, kbId]);
    this.knowledgeBases.delete(kbId);
    for (const [id, ds] of this.dataSources) {
      if (ds.kbId === kbId) this.dataSources.delete(id);
    }
  }

  async createDataSource(tenantId: string, input: WeKnoraDataSourceInput): Promise<{ id: string }> {
    this.maybeFail("createDataSource");
    this.record("createDataSource", [tenantId, input]);
    const id = `ds-${this.nextDsId++}`;
    this.dataSources.set(id, {
      id,
      tenantId,
      kbId: input.knowledgeBaseId,
      externalId: input.externalId,
    });
    return { id };
  }

  async findDataSourceByExternalId(
    tenantId: string,
    knowledgeBaseId: string,
    externalId: string,
  ): Promise<{ id: string } | null> {
    this.maybeFail("findDataSourceByExternalId");
    this.record("findDataSourceByExternalId", [tenantId, knowledgeBaseId, externalId]);
    const match = this.firstMatch(
      this.dataSources.values(),
      (ds) =>
        ds.tenantId === tenantId && ds.kbId === knowledgeBaseId && ds.externalId === externalId,
    );
    return match === null ? null : { id: match.id };
  }

  async putCredentials(
    tenantId: string,
    dataSourceId: string,
    credentials: Record<string, unknown>,
  ): Promise<void> {
    this.maybeFail("putCredentials");
    this.record("putCredentials", [tenantId, dataSourceId, credentials]);
  }

  async clearCredentials(tenantId: string, dataSourceId: string): Promise<void> {
    this.maybeFail("clearCredentials");
    this.record("clearCredentials", [tenantId, dataSourceId]);
  }

  async triggerSync(tenantId: string, dataSourceId: string): Promise<void> {
    this.maybeFail("triggerSync");
    this.record("triggerSync", [tenantId, dataSourceId]);
  }

  async pauseDataSource(tenantId: string, dataSourceId: string): Promise<void> {
    this.maybeFail("pauseDataSource");
    this.record("pauseDataSource", [tenantId, dataSourceId]);
  }

  async resumeDataSource(tenantId: string, dataSourceId: string): Promise<void> {
    this.maybeFail("resumeDataSource");
    this.record("resumeDataSource", [tenantId, dataSourceId]);
  }

  async listSyncLogs(
    tenantId: string,
    dataSourceId: string,
    limit: number,
  ): Promise<WeKnoraSyncLogEntry[]> {
    this.maybeFail("listSyncLogs");
    this.record("listSyncLogs", [tenantId, dataSourceId, limit]);
    return this.syncLogs.get(dataSourceId)?.slice(0, limit) ?? [];
  }
}
export class InMemoryCanvasClient implements CanvasClient {
  calls: CallRecord[] = [];
  courses = new Map<number, CanvasCourse>();
  teachers = new Map<number, CanvasEnrollment[]>();
  enrollmentPages = new Map<number, CanvasEnrollmentPage[]>();
  /** Keyed by the canvas operation name; thrown on every call. */
  failures = new Map<string, Error>();
  private failNextOps = new Map<string, Error>();
  refreshResult: { accessToken: string; refreshToken?: string } | null = null;
  refreshError: Error | null = null;
  exchangeResult: { accessToken: string; refreshToken?: string } | null = null;
  exchangeError: Error | null = null;

  private record(op: string, args: unknown[]): void {
    this.calls.push({ op, args });
  }

  /** Make the next invocation of op throw error, once. */
  failNext(op: string, error: Error): void {
    this.failNextOps.set(op, error);
  }

  private maybeFail(op: string): void {
    const next = this.failNextOps.get(op);
    if (next !== undefined) {
      this.failNextOps.delete(op);
      throw next;
    }
    const error = this.failures.get(op);
    if (error) throw error;
  }

  async getCourse(courseId: number, accessToken: string): Promise<CanvasCourse> {
    this.record("getCourse", [courseId, accessToken]);
    this.maybeFail("getCourse");
    const course = this.courses.get(courseId);
    if (!course) throw new CanvasApiError(`course ${courseId} not found`, 404);
    return course;
  }

  async listTeachers(courseId: number, accessToken: string): Promise<CanvasEnrollment[]> {
    this.record("listTeachers", [courseId, accessToken]);
    this.maybeFail("listTeachers");
    return this.teachers.get(courseId) ?? [];
  }

  async listEnrollments(
    courseId: number,
    page: string | null,
    accessToken: string,
  ): Promise<CanvasEnrollmentPage> {
    this.record("listEnrollments", [courseId, page, accessToken]);
    this.maybeFail("listEnrollments");
    const pages = this.enrollmentPages.get(courseId) ?? [];
    const index = page === null ? 0 : Number(page);
    if (index >= pages.length) return { items: [], nextPage: null };
    return pages[index];
  }

  async refreshToken(
    refreshToken: string,
  ): Promise<{ accessToken: string; refreshToken?: string }> {
    this.record("refreshToken", [refreshToken]);
    if (this.refreshError) throw this.refreshError;
    return this.refreshResult ?? { accessToken: "new-access", refreshToken: "new-refresh" };
  }

  async exchangeCode(
    code: string,
    redirectUri: string,
  ): Promise<{ accessToken: string; refreshToken?: string }> {
    this.record("exchangeCode", [code, redirectUri]);
    this.maybeFail("exchangeCode");
    if (this.exchangeError) throw this.exchangeError;
    return (
      this.exchangeResult ?? { accessToken: "exchange-access", refreshToken: "exchange-refresh" }
    );
  }
}
