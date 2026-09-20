import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  notExists,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type {
  ContentSyncLogRepository,
  CourseTeachersRepository,
  DlqRepository,
  EnrollmentsRepository,
  GrantsRepository,
  ManagementFailure,
  RosterSyncLogRepository,
  TokensRepository,
} from "../repositories.js";
import {
  type ContentSyncLogEntry,
  type ContentSyncStatus,
  type CourseTeacher,
  type CourseTeacherStatus,
  clearedCredentialPushRetry,
  clearedDeleteRetry,
  clearedPauseRetry,
  clearedRevokeRetry,
  clearedSyncRequestRetry,
  type DlqEntry,
  type Enrollment,
  type EnrollmentStatus,
  type Grant,
  type GrantStatus,
  type ManagementOperation,
  type RosterSyncStatus,
  type TeacherToken,
} from "../types.js";
import {
  contentSyncLog,
  courseTeachers,
  dlq,
  enrollments,
  grants,
  rosterSyncLog,
  tokens,
} from "./schema.js";

type GrantRow = typeof grants.$inferSelect;
type CourseTeacherRow = typeof courseTeachers.$inferSelect;
type TokenRow = typeof tokens.$inferSelect;
type EnrollmentRow = typeof enrollments.$inferSelect;
type ContentSyncRow = typeof contentSyncLog.$inferSelect;
type DlqRow = typeof dlq.$inferSelect;

function toGrant(row: GrantRow): Grant {
  return { ...row, status: row.status as GrantStatus };
}

function toCourseTeacher(row: CourseTeacherRow): CourseTeacher {
  return { ...row, status: row.status as CourseTeacherStatus };
}

function toToken(row: TokenRow): TeacherToken {
  return row;
}

function toEnrollment(row: EnrollmentRow): Enrollment {
  return { ...row, status: row.status as EnrollmentStatus };
}

function toContentSyncEntry(row: ContentSyncRow): ContentSyncLogEntry {
  return { ...row, status: row.status as ContentSyncStatus };
}

function toDlqEntry(row: DlqRow): DlqEntry {
  return row;
}

/**
 * The targeted column set for one operation's retry state: a failure write
 * must never overwrite another operation's budget on the same grant. The
 * latest error is mirrored to last_sync_error for the admin view.
 */
function managementRetrySet(operation: ManagementOperation, failure: ManagementFailure) {
  const updatedAt = new Date();
  const lastSyncError = failure.error;
  switch (operation) {
    case "pause":
      return {
        syncPauseAttempts: failure.attempts,
        syncPauseNextRetryAt: failure.nextRetryAt,
        syncPauseLastError: failure.error,
        syncPauseExhaustedAt: failure.exhaustedAt,
        lastSyncError,
        updatedAt,
      };
    case "sync_request":
      return {
        syncRequestAttempts: failure.attempts,
        syncRequestNextRetryAt: failure.nextRetryAt,
        syncRequestLastError: failure.error,
        syncRequestExhaustedAt: failure.exhaustedAt,
        lastSyncError,
        updatedAt,
      };
    case "credential_push":
      return {
        credentialPushAttempts: failure.attempts,
        credentialPushNextRetryAt: failure.nextRetryAt,
        credentialPushLastError: failure.error,
        credentialPushExhaustedAt: failure.exhaustedAt,
        lastSyncError,
        updatedAt,
      };
    case "delete":
      return {
        status: "delete_error",
        deleteAttempts: failure.attempts,
        deleteNextRetryAt: failure.nextRetryAt,
        deleteLastError: failure.error,
        deleteExhaustedAt: failure.exhaustedAt,
        lastSyncError,
        updatedAt,
      };
  }
}

/**
 * The desired state a failure write must still observe. A Portal command can
 * revoke the desired state while an attempt is in flight; without this guard
 * the stale failure would resurrect a cleared budget (or flip a purged grant
 * back to delete_error) after the operation was already cancelled.
 */
function desiredStateGuard(operation: ManagementOperation) {
  switch (operation) {
    case "pause":
      return and(isNotNull(grants.syncPausedAt), isNull(grants.syncPauseAppliedAt));
    case "sync_request":
      return isNotNull(grants.syncRequestedAt);
    case "credential_push":
      return isNotNull(grants.credentialPushNextRetryAt);
    case "delete":
      return inArray(grants.status, ["deleting", "delete_error"]);
  }
}

/**
 * The six daemon repositories backed by a shared PostgreSQL database. The
 * claim methods take FOR UPDATE SKIP LOCKED, which excludes simultaneous
 * claims from concurrent daemon instances; the idempotent pipeline steps
 * converge any claim that lands outside the lock window. Each instance also
 * hands a row out at most once per run, mirroring the in-memory dev backend.
 */
export interface PostgresRepositories {
  grants: GrantsRepository;
  courseTeachers: CourseTeachersRepository;
  tokens: TokensRepository;
  enrollments: EnrollmentsRepository;
  rosterLog: RosterSyncLogRepository;
  contentSyncLog: ContentSyncLogRepository;
  dlq: DlqRepository;
}

export class PostgresGrantsRepository implements GrantsRepository {
  private readonly claimed = new Set<number>();

  constructor(private readonly db: PostgresJsDatabase) {}

  async claimPending(limit: number): Promise<Grant[]> {
    const conditions = [eq(grants.status, "pending")];
    if (this.claimed.size > 0) {
      conditions.push(notInArray(grants.courseId, [...this.claimed]));
    }
    const rows = await this.db.transaction((tx) =>
      tx
        .select()
        .from(grants)
        .where(and(...conditions))
        .orderBy(asc(grants.courseId))
        .limit(limit)
        .for("update", { skipLocked: true }),
    );
    for (const row of rows) this.claimed.add(row.courseId);
    return rows.map(toGrant);
  }

  async claimById(courseId: number): Promise<Grant | null> {
    if (this.claimed.has(courseId)) return null;
    const rows = await this.db.transaction((tx) =>
      tx
        .select()
        .from(grants)
        .where(eq(grants.courseId, courseId))
        .limit(1)
        .for("update", { skipLocked: true }),
    );
    const row = rows[0];
    if (row === undefined) return null;
    this.claimed.add(row.courseId);
    return toGrant(row);
  }

  async releaseClaim(courseId: number): Promise<void> {
    this.claimed.delete(courseId);
  }

  async getByCourseId(courseId: number): Promise<Grant | null> {
    const rows = await this.db.select().from(grants).where(eq(grants.courseId, courseId)).limit(1);
    const row = rows[0];
    return row === undefined ? null : toGrant(row);
  }

  async update(grant: Grant): Promise<void> {
    await this.db
      .insert(grants)
      .values(grant)
      .onConflictDoUpdate({
        target: grants.courseId,
        set: {
          activeSyncTeacherEmail: grant.activeSyncTeacherEmail,
          activeSyncTeacherSisUserId: grant.activeSyncTeacherSisUserId,
          status: grant.status,
          tenantId: grant.tenantId,
          kbId: grant.kbId,
          dsId: grant.dsId,
          ltiContextId: grant.ltiContextId,
          lastSyncError: grant.lastSyncError,
          termId: grant.termId,
          termName: grant.termName,
          syncPausedAt: grant.syncPausedAt,
          syncPauseAppliedAt: grant.syncPauseAppliedAt,
          syncPausedBy: grant.syncPausedBy,
          syncPauseReason: grant.syncPauseReason,
          syncRequestedAt: grant.syncRequestedAt,
          syncPauseAttempts: grant.syncPauseAttempts,
          syncPauseNextRetryAt: grant.syncPauseNextRetryAt,
          syncPauseLastError: grant.syncPauseLastError,
          syncPauseExhaustedAt: grant.syncPauseExhaustedAt,
          syncRequestAttempts: grant.syncRequestAttempts,
          syncRequestNextRetryAt: grant.syncRequestNextRetryAt,
          syncRequestLastError: grant.syncRequestLastError,
          syncRequestExhaustedAt: grant.syncRequestExhaustedAt,
          credentialPushAttempts: grant.credentialPushAttempts,
          credentialPushNextRetryAt: grant.credentialPushNextRetryAt,
          credentialPushLastError: grant.credentialPushLastError,
          credentialPushExhaustedAt: grant.credentialPushExhaustedAt,
          deleteAttempts: grant.deleteAttempts,
          deleteNextRetryAt: grant.deleteNextRetryAt,
          deleteLastError: grant.deleteLastError,
          deleteExhaustedAt: grant.deleteExhaustedAt,
          createdAt: grant.createdAt,
          updatedAt: grant.updatedAt,
        },
      });
  }

  async claimActiveForSweep(limit: number): Promise<Grant[]> {
    const rows = await this.db
      .select()
      .from(grants)
      .where(and(eq(grants.status, "active"), sql`${grants.syncPausedAt} is null`))
      .orderBy(asc(grants.courseId))
      .limit(limit);
    return rows.map(toGrant);
  }
  async claimActiveForManagement(limit: number, now: Date): Promise<Grant[]> {
    const rows = await this.db
      .select()
      .from(grants)
      .where(
        and(
          eq(grants.status, "active"),
          sql`(${grants.syncPausedAt} is not null and ${grants.syncPauseAppliedAt} is null)`,
          isNull(grants.syncPauseExhaustedAt),
          or(isNull(grants.syncPauseNextRetryAt), lte(grants.syncPauseNextRetryAt, now)),
        ),
      )
      .orderBy(asc(grants.courseId))
      .limit(limit);
    return rows.map(toGrant);
  }

  async claimDeleting(limit: number, now: Date): Promise<Grant[]> {
    const rows = await this.db.transaction((tx) =>
      tx
        .select()
        .from(grants)
        .where(
          and(
            inArray(grants.status, ["deleting", "delete_error"]),
            isNull(grants.deleteExhaustedAt),
            or(isNull(grants.deleteNextRetryAt), lte(grants.deleteNextRetryAt, now)),
          ),
        )
        .orderBy(asc(grants.courseId))
        .limit(limit)
        .for("update", { skipLocked: true }),
    );
    return rows.map(toGrant);
  }

  async claimDueSyncRequests(limit: number, now: Date): Promise<Grant[]> {
    const rows = await this.db
      .select()
      .from(grants)
      .where(
        and(
          eq(grants.status, "active"),
          isNull(grants.syncPausedAt),
          isNotNull(grants.syncRequestedAt),
          isNull(grants.syncRequestExhaustedAt),
          or(isNull(grants.syncRequestNextRetryAt), lte(grants.syncRequestNextRetryAt, now)),
        ),
      )
      .orderBy(asc(grants.courseId))
      .limit(limit);
    return rows.map(toGrant);
  }

  async claimDueCredentialPushes(limit: number, now: Date): Promise<Grant[]> {
    const rows = await this.db
      .select()
      .from(grants)
      .where(
        and(
          eq(grants.status, "active"),
          isNotNull(grants.credentialPushNextRetryAt),
          isNull(grants.credentialPushExhaustedAt),
          lte(grants.credentialPushNextRetryAt, now),
        ),
      )
      .orderBy(asc(grants.courseId))
      .limit(limit);
    return rows.map(toGrant);
  }

  async recordOperationFailure(
    courseId: number,
    operation: ManagementOperation,
    failure: ManagementFailure,
  ): Promise<void> {
    await this.db
      .update(grants)
      .set(managementRetrySet(operation, failure))
      .where(and(eq(grants.courseId, courseId), desiredStateGuard(operation)));
  }

  async clearCredentialPushRetry(courseId: number): Promise<void> {
    await this.db
      .update(grants)
      .set({ ...clearedCredentialPushRetry(), updatedAt: new Date() })
      .where(eq(grants.courseId, courseId));
  }

  async markCredentialPushPending(courseId: number, error: string): Promise<void> {
    await this.db
      .update(grants)
      .set({
        credentialPushNextRetryAt: new Date(),
        credentialPushLastError: error,
        lastSyncError: error,
      })
      .where(and(eq(grants.courseId, courseId), isNull(grants.credentialPushExhaustedAt)));
  }

  async markPauseApplied(courseId: number): Promise<void> {
    await this.db
      .update(grants)
      .set({
        syncPauseAppliedAt: new Date(),
        ...clearedPauseRetry(),
        lastSyncError: null,
        updatedAt: new Date(),
      })
      .where(and(eq(grants.courseId, courseId), isNotNull(grants.syncPausedAt)));
  }

  async clearSyncRequest(courseId: number): Promise<void> {
    await this.db
      .update(grants)
      .set({
        syncRequestedAt: null,
        ...clearedSyncRequestRetry(),
        lastSyncError: null,
        updatedAt: new Date(),
      })
      .where(and(eq(grants.courseId, courseId), isNotNull(grants.syncRequestedAt)));
  }

  async markPurged(courseId: number): Promise<void> {
    await this.db
      .update(grants)
      .set({
        status: "purged",
        ...clearedDeleteRetry(),
        lastSyncError: null,
        updatedAt: new Date(),
      })
      .where(
        and(eq(grants.courseId, courseId), inArray(grants.status, ["deleting", "delete_error"])),
      );
  }

  async listByActiveSyncTeacher(teacherEmail: string): Promise<Grant[]> {
    const rows = await this.db
      .select()
      .from(grants)
      .where(eq(grants.activeSyncTeacherEmail, teacherEmail));
    return rows.map(toGrant);
  }
}

export class PostgresCourseTeachersRepository implements CourseTeachersRepository {
  constructor(private readonly db: PostgresJsDatabase) {}

  async listByCourse(courseId: number): Promise<CourseTeacher[]> {
    const rows = await this.db
      .select()
      .from(courseTeachers)
      .where(eq(courseTeachers.courseId, courseId))
      .orderBy(asc(courseTeachers.authorizedAt), asc(courseTeachers.teacherEmail));
    return rows.map(toCourseTeacher);
  }

  async listPendingByCourse(courseId: number): Promise<CourseTeacher[]> {
    const rows = await this.db
      .select()
      .from(courseTeachers)
      .where(and(eq(courseTeachers.courseId, courseId), eq(courseTeachers.status, "pending")));
    return rows.map(toCourseTeacher);
  }
  async listRevoking(limit: number, now: Date): Promise<CourseTeacher[]> {
    const rows = await this.db
      .select()
      .from(courseTeachers)
      .where(
        and(
          eq(courseTeachers.status, "revoking"),
          isNull(courseTeachers.revokeExhaustedAt),
          or(isNull(courseTeachers.revokeNextRetryAt), lte(courseTeachers.revokeNextRetryAt, now)),
        ),
      )
      .orderBy(asc(courseTeachers.updatedAt))
      .limit(limit);
    return rows.map(toCourseTeacher);
  }

  async recordRevokeFailure(
    courseId: number,
    teacherEmail: string,
    failure: ManagementFailure,
  ): Promise<void> {
    await this.db
      .update(courseTeachers)
      .set({
        status: failure.exhaustedAt === null ? "revoking" : "revoke_failed",
        revokeAttempts: failure.attempts,
        revokeNextRetryAt: failure.nextRetryAt,
        revokeLastError: failure.error,
        revokeExhaustedAt: failure.exhaustedAt,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(courseTeachers.courseId, courseId),
          eq(courseTeachers.teacherEmail, teacherEmail),
          inArray(courseTeachers.status, ["revoking", "revoke_failed"]),
        ),
      );
  }

  async resolveRevocationsForCourse(courseId: number): Promise<void> {
    await this.db
      .update(courseTeachers)
      .set({
        status: "revoked",
        revokedAt: new Date(),
        ...clearedRevokeRetry(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(courseTeachers.courseId, courseId),
          inArray(courseTeachers.status, ["revoking", "revoke_failed"]),
        ),
      );
  }

  async updateStatus(
    courseId: number,
    teacherEmail: string,
    status: CourseTeacher["status"],
  ): Promise<void> {
    await this.db
      .update(courseTeachers)
      .set({
        status,
        revokedAt: status === "revoked" ? new Date() : undefined,
        ...(status === "revoked" ? clearedRevokeRetry() : {}),
        updatedAt: new Date(),
      })
      .where(
        and(eq(courseTeachers.courseId, courseId), eq(courseTeachers.teacherEmail, teacherEmail)),
      );
  }

  async upsert(teacher: CourseTeacher): Promise<void> {
    await this.db
      .insert(courseTeachers)
      .values(teacher)
      .onConflictDoUpdate({
        target: [courseTeachers.courseId, courseTeachers.teacherEmail],
        set: {
          status: teacher.status,
          authorizedAt: teacher.authorizedAt,
          revokedAt: teacher.revokedAt,
          ...clearedRevokeRetry(),
          updatedAt: teacher.updatedAt,
        },
      });
  }
}

export class PostgresTokensRepository implements TokensRepository {
  constructor(private readonly db: PostgresJsDatabase) {}

  async get(teacherEmail: string): Promise<TeacherToken | null> {
    const rows = await this.db
      .select()
      .from(tokens)
      .where(eq(tokens.teacherEmail, teacherEmail))
      .limit(1);
    const row = rows[0];
    return row === undefined ? null : toToken(row);
  }

  async save(token: TeacherToken): Promise<void> {
    await this.db
      .insert(tokens)
      .values(token)
      .onConflictDoUpdate({
        target: tokens.teacherEmail,
        set: {
          encryptedAccessToken: token.encryptedAccessToken,
          encryptedRefreshToken: token.encryptedRefreshToken,
          expiresAt: token.expiresAt,
          lastRefreshedAt: token.lastRefreshedAt,
        },
      });
  }

  async deleteInactiveOlderThan(cutoff: Date): Promise<number> {
    const result = await this.db.delete(tokens).where(
      and(
        notExists(
          this.db
            .select({ courseId: grants.courseId })
            .from(grants)
            .where(
              and(
                eq(grants.activeSyncTeacherEmail, tokens.teacherEmail),
                notInArray(grants.status, ["archived", "purged"]),
              ),
            ),
        ),
        notExists(
          this.db
            .select({ courseId: courseTeachers.courseId })
            .from(courseTeachers)
            .innerJoin(grants, eq(courseTeachers.courseId, grants.courseId))
            .where(
              and(
                eq(courseTeachers.teacherEmail, tokens.teacherEmail),
                inArray(courseTeachers.status, ["pending", "active"]),
                notInArray(grants.status, ["archived", "purged"]),
              ),
            ),
        ),
        notExists(
          this.db
            .select({ courseId: grants.courseId })
            .from(grants)
            .where(
              and(
                eq(grants.activeSyncTeacherEmail, tokens.teacherEmail),
                gte(grants.updatedAt, cutoff),
              ),
            ),
        ),
        notExists(
          this.db
            .select({ courseId: courseTeachers.courseId })
            .from(courseTeachers)
            .where(
              and(
                eq(courseTeachers.teacherEmail, tokens.teacherEmail),
                gte(courseTeachers.updatedAt, cutoff),
              ),
            ),
        ),
      ),
    );
    return result.count;
  }
}

export class PostgresEnrollmentsRepository implements EnrollmentsRepository {
  constructor(private readonly db: PostgresJsDatabase) {}

  async listByCourse(courseId: number): Promise<Enrollment[]> {
    const rows = await this.db.select().from(enrollments).where(eq(enrollments.courseId, courseId));
    return rows.map(toEnrollment);
  }

  async upsert(enrollment: Enrollment): Promise<void> {
    await this.db
      .insert(enrollments)
      .values(enrollment)
      .onConflictDoUpdate({
        target: [enrollments.courseId, enrollments.studentSisUserId],
        set: {
          studentEmail: enrollment.studentEmail,
          weknoraUserId: enrollment.weknoraUserId,
          status: enrollment.status,
          updatedAt: enrollment.updatedAt,
        },
      });
  }

  async deleteLeftOlderThan(cutoff: Date): Promise<number> {
    const result = await this.db
      .delete(enrollments)
      .where(and(eq(enrollments.status, "left"), lt(enrollments.updatedAt, cutoff)));
    return result.count;
  }
}

export class PostgresRosterSyncLogRepository implements RosterSyncLogRepository {
  constructor(private readonly db: PostgresJsDatabase) {}

  async append(
    courseId: number,
    status: RosterSyncStatus,
    error: string | null = null,
  ): Promise<void> {
    await this.db.insert(rosterSyncLog).values({ courseId, status, error });
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const result = await this.db.delete(rosterSyncLog).where(lt(rosterSyncLog.runAt, cutoff));
    return result.count;
  }
}

export class PostgresContentSyncLogRepository implements ContentSyncLogRepository {
  constructor(private readonly db: PostgresJsDatabase) {}

  async append(
    courseId: number,
    status: ContentSyncStatus,
    error: string | null,
    startedAt: Date,
    finishedAt: Date | null,
  ): Promise<void> {
    await this.db
      .insert(contentSyncLog)
      .values({ courseId, status, error, startedAt, finishedAt, observedAt: new Date() });
  }

  async latest(courseId: number): Promise<ContentSyncLogEntry | null> {
    const rows = await this.db
      .select()
      .from(contentSyncLog)
      .where(eq(contentSyncLog.courseId, courseId))
      .orderBy(desc(contentSyncLog.id))
      .limit(1);
    return rows[0] ? toContentSyncEntry(rows[0]) : null;
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const result = await this.db
      .delete(contentSyncLog)
      .where(lt(contentSyncLog.observedAt, cutoff));
    return result.count;
  }
}

export class PostgresDlqRepository implements DlqRepository {
  constructor(private readonly db: PostgresJsDatabase) {}

  async enqueue(entry: {
    courseId: number;
    operation: string;
    payload: unknown;
    error: string;
  }): Promise<DlqEntry> {
    const rows = await this.db
      .insert(dlq)
      .values({ ...entry, nextRetryAt: new Date(), createdAt: new Date() })
      .returning();
    return toDlqEntry(rows[0]);
  }

  async claimDue(limit: number): Promise<DlqEntry[]> {
    const rows = await this.db.transaction((tx) =>
      tx
        .select()
        .from(dlq)
        .where(lte(dlq.nextRetryAt, new Date()))
        .orderBy(asc(dlq.id))
        .limit(limit)
        .for("update", { skipLocked: true }),
    );
    return rows.map(toDlqEntry);
  }

  async findById(id: number): Promise<DlqEntry | null> {
    const rows = await this.db.select().from(dlq).where(eq(dlq.id, id)).limit(1);
    return rows[0] === undefined ? null : toDlqEntry(rows[0]);
  }

  async markSucceeded(id: number): Promise<void> {
    await this.db.delete(dlq).where(eq(dlq.id, id));
  }

  async markFailed(id: number, error: string, nextRetryAt: Date): Promise<void> {
    await this.db
      .update(dlq)
      .set({ error, nextRetryAt, retries: sql`${dlq.retries} + 1` })
      .where(eq(dlq.id, id));
  }

  async markParked(id: number, error: string, nextRetryAt: Date): Promise<void> {
    await this.db.update(dlq).set({ error, nextRetryAt }).where(eq(dlq.id, id));
  }

  async deleteByCourse(
    courseId: number,
    operations: readonly string[],
    before?: Date,
  ): Promise<number> {
    const conditions = [eq(dlq.courseId, courseId), inArray(dlq.operation, [...operations])];
    if (before !== undefined) conditions.push(lt(dlq.createdAt, before));
    const result = await this.db.delete(dlq).where(and(...conditions));
    return result.count;
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const result = await this.db.delete(dlq).where(lt(dlq.createdAt, cutoff));
    return result.count;
  }
}

/**
 * Open a connection to the database and return the six repositories plus a
 * close function that releases the connection pool. An optional query logger
 * receives every executed query; the shape matches drizzle's Logger so it is
 * wired straight into the drizzle client.
 */
export function createPostgresRepositories(
  databaseUrl: string,
  options: { logger?: { logQuery(query: string, params: unknown[]): void } } = {},
): {
  repositories: PostgresRepositories;
  close: () => Promise<void>;
} {
  const client = postgres(databaseUrl);
  const db =
    options.logger === undefined ? drizzle(client) : drizzle(client, { logger: options.logger });
  return {
    repositories: {
      grants: new PostgresGrantsRepository(db),
      courseTeachers: new PostgresCourseTeachersRepository(db),
      tokens: new PostgresTokensRepository(db),
      enrollments: new PostgresEnrollmentsRepository(db),
      rosterLog: new PostgresRosterSyncLogRepository(db),
      contentSyncLog: new PostgresContentSyncLogRepository(db),
      dlq: new PostgresDlqRepository(db),
    },
    close: () => client.end(),
  };
}
