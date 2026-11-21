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

import {
  type AppliedLocalTransition,
  applyLocalTransition as applyTransitionFields,
  type ContentSyncLogRepository,
  type CourseTeachersRepository,
  type DlqRepository,
  type EnrollmentsRepository,
  type GrantsRepository,
  type ManagementFailure,
  managementFailureFields,
  type PendingGrantInput,
  type RosterSyncLogRepository,
  revokeFailureFields,
  type TokensRepository,
} from "../repositories.js";
import { REVOCATION_BLOCKED_STATUSES } from "../status.js";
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
  type LocalTransitionRequest,
  type ManagementOperation,
  nextGrantState,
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
 * The drizzle client surface the repositories need. They only use the query
 * builder (`select` / `insert` / `update` / `transaction`), never the
 * relational `db.query` API, so the schema parameter is unused and a client
 * built against any schema module fits — including the portal's.
 */
// biome-ignore lint/suspicious/noExplicitAny: the schema parameter is unused here
export type RepositoryDatabase = PostgresJsDatabase<any>;

/**
 * The six daemon repositories backed by a shared PostgreSQL database. The
 * claim methods take FOR UPDATE SKIP LOCKED only for the selecting
 * transaction — the lock is released before the row is written back, so
 * cross-instance mutual exclusion rests on the idempotent pipeline steps and
 * each run handing a row out at most once (mirroring the in-memory backend),
 * not on row locks. Multi-instance evolution in ADR 0006.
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

  constructor(private readonly db: RepositoryDatabase) {}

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
          sisCourseId: grant.sisCourseId,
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

  /** Null-only, primary-email guarded write; see `GrantsRepository` for the guard rationale. */
  async backfillActiveSyncTeacherSisUserId(
    courseId: number,
    teacherEmail: string,
    sisUserId: string,
  ): Promise<boolean> {
    const rows = await this.db
      .update(grants)
      .set({ activeSyncTeacherSisUserId: sisUserId, updatedAt: new Date() })
      .where(
        and(
          eq(grants.courseId, courseId),
          eq(grants.activeSyncTeacherEmail, teacherEmail),
          isNull(grants.activeSyncTeacherSisUserId),
        ),
      )
      .returning({ courseId: grants.courseId });
    return rows.length === 1;
  }

  async insertPending(grant: PendingGrantInput): Promise<void> {
    await this.db
      .insert(grants)
      .values({
        ...grant,
        status: "pending",
        syncPausedAt: null,
        syncPauseAppliedAt: null,
        syncPausedBy: null,
        syncPauseReason: null,
        syncRequestedAt: null,
      })
      .onConflictDoNothing();
  }

  async applyLocalTransition(
    courseId: number,
    input: LocalTransitionRequest,
  ): Promise<AppliedLocalTransition | null> {
    return this.db.transaction(async (tx) => {
      // Plain FOR UPDATE: the row is the one this call was asked about, so a
      // lock held by a concurrent writer (the daemon's pipeline) must be
      // waited for. A SKIP LOCKED here would report the row as gone and the
      // portal would answer "refresh and retry" for a few milliseconds of
      // contention.
      const rows = await tx
        .select({
          courseId: grants.courseId,
          status: grants.status,
          activeSyncTeacherEmail: grants.activeSyncTeacherEmail,
          activeSyncTeacherSisUserId: grants.activeSyncTeacherSisUserId,
          syncRequestedAt: grants.syncRequestedAt,
        })
        .from(grants)
        .where(eq(grants.courseId, courseId))
        .for("update");
      const row = rows[0];
      if (row === undefined) return null;
      const plan = nextGrantState(row.status as GrantStatus);
      // Applying the transition is one write with the shared field surgery,
      // never a portal-side or backend-side guess at which fields move. A
      // deferred transition writes nothing at all: the deletion owns the row
      // until it lands, so a confirmation that changed nothing does not look
      // like a write either.
      if (plan.kind !== "defer") {
        await tx
          .update(grants)
          .set({ ...applyTransitionFields(row, plan, input), updatedAt: new Date() })
          .where(eq(grants.courseId, courseId));
      }
      return { courseId, plan };
    });
  }

  async requestPause(
    courseId: number,
    input: { pausedBy: string; reason: string | null; at: Date },
  ): Promise<boolean> {
    const rows = await this.db
      .update(grants)
      .set({
        syncPausedAt: input.at,
        syncPauseAppliedAt: null,
        syncPausedBy: input.pausedBy,
        syncPauseReason: input.reason,
        ...clearedPauseRetry(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(grants.courseId, courseId),
          eq(grants.status, "active"),
          isNull(grants.syncPausedAt),
        ),
      )
      .returning({ courseId: grants.courseId });
    return rows.length === 1;
  }

  async requestResume(courseId: number, at: Date): Promise<boolean> {
    const rows = await this.db
      .update(grants)
      .set({
        syncPausedAt: null,
        syncPauseAppliedAt: null,
        syncPausedBy: null,
        syncPauseReason: null,
        // At most one outstanding demand per course: an earlier demand stays
        // put, so a resume never pushes a queued run further out.
        syncRequestedAt: sql<Date | null>`coalesce(${grants.syncRequestedAt}, ${at.toISOString()}::timestamptz)`,
        ...clearedPauseRetry(),
        ...clearedSyncRequestRetry(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(grants.courseId, courseId),
          eq(grants.status, "active"),
          isNotNull(grants.syncPausedAt),
        ),
      )
      .returning({ courseId: grants.courseId });
    return rows.length === 1;
  }

  async requestSync(courseId: number, at: Date): Promise<boolean> {
    const rows = await this.db
      .update(grants)
      .set({
        syncRequestedAt: at,
        ...clearedSyncRequestRetry(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(grants.courseId, courseId),
          eq(grants.status, "active"),
          isNull(grants.syncPausedAt),
        ),
      )
      .returning({ courseId: grants.courseId });
    return rows.length === 1;
  }

  async applyRevocationDemand(
    courseId: number,
    input: { replacementEmail: string | null; at: Date },
  ): Promise<boolean> {
    // Two distinct demands share one entry point: a replacement hands primary
    // over and asks for a follow-up sync, while an empty hand-off demands
    // deletion. Both re-arm the delete budget so a fresh demand is claimable.
    const replacement = input.replacementEmail;
    const rows = await this.db
      .update(grants)
      .set(
        replacement === null
          ? { status: "deleting", ...clearedDeleteRetry(), updatedAt: new Date() }
          : {
              activeSyncTeacherEmail: replacement,
              // A replacement's sis id is unknown until their own consent
              // lands; only then does the daemon pre-create their membership.
              activeSyncTeacherSisUserId: null,
              syncRequestedAt: sql<Date | null>`coalesce(${grants.syncRequestedAt}, ${input.at.toISOString()}::timestamptz)`,
              ...clearedDeleteRetry(),
              updatedAt: new Date(),
            },
      )
      .where(
        and(
          eq(grants.courseId, courseId),
          // One list, read by the card too: a status the repository refuses is
          // a status the card does not offer, so the action cannot dead-end.
          notInArray(grants.status, [...REVOCATION_BLOCKED_STATUSES]),
        ),
      )
      .returning({ courseId: grants.courseId });
    return rows.length === 1;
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
      .set({ ...managementFailureFields(operation, failure), updatedAt: new Date() })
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
    // The resource mappings are cleared here and nowhere else: a rebuilt
    // workspace must be created fresh, and a non-null mapping would let the
    // pipeline resume against a resource that no longer exists. `ltiContextId`
    // survives as the Canvas routing key.
    await this.db
      .update(grants)
      .set({
        status: "purged",
        tenantId: null,
        kbId: null,
        dsId: null,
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
  constructor(private readonly db: RepositoryDatabase) {}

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
      .set({ ...revokeFailureFields(failure), updatedAt: new Date() })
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
  constructor(private readonly db: RepositoryDatabase) {}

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
  constructor(private readonly db: RepositoryDatabase) {}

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

  async markLeftForCourse(courseId: number): Promise<void> {
    await this.db
      .update(enrollments)
      .set({ status: "left", updatedAt: new Date() })
      .where(and(eq(enrollments.courseId, courseId), eq(enrollments.status, "active")));
  }

  async deleteLeftOlderThan(cutoff: Date): Promise<number> {
    const result = await this.db
      .delete(enrollments)
      .where(and(eq(enrollments.status, "left"), lt(enrollments.updatedAt, cutoff)));
    return result.count;
  }
}

export class PostgresRosterSyncLogRepository implements RosterSyncLogRepository {
  constructor(private readonly db: RepositoryDatabase) {}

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
  constructor(private readonly db: RepositoryDatabase) {}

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
  constructor(private readonly db: RepositoryDatabase) {}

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
