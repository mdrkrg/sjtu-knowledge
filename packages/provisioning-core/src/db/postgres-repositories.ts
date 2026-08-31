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
  RosterSyncLogRepository,
  TokensRepository,
} from "../repositories.js";
import type {
  ContentSyncLogEntry,
  ContentSyncStatus,
  CourseTeacher,
  CourseTeacherStatus,
  DlqEntry,
  Enrollment,
  EnrollmentStatus,
  Grant,
  GrantStatus,
  RosterSyncStatus,
  TeacherToken,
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
  async claimActiveForManagement(limit: number): Promise<Grant[]> {
    const rows = await this.db
      .select()
      .from(grants)
      .where(
        and(
          eq(grants.status, "active"),
          sql`(${grants.syncPausedAt} is not null and ${grants.syncPauseAppliedAt} is null)`,
        ),
      )
      .orderBy(asc(grants.courseId))
      .limit(limit);
    return rows.map(toGrant);
  }

  async claimDeleting(limit: number): Promise<Grant[]> {
    const rows = await this.db.transaction((tx) =>
      tx
        .select()
        .from(grants)
        .where(inArray(grants.status, ["deleting", "delete_error"]))
        .orderBy(asc(grants.courseId))
        .limit(limit)
        .for("update", { skipLocked: true }),
    );
    return rows.map(toGrant);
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
  async listRevoking(limit: number): Promise<CourseTeacher[]> {
    const rows = await this.db
      .select()
      .from(courseTeachers)
      .where(eq(courseTeachers.status, "revoking"))
      .orderBy(asc(courseTeachers.updatedAt))
      .limit(limit);
    return rows.map(toCourseTeacher);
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
        target: [enrollments.courseId, enrollments.studentEmail],
        set: {
          studentSisUserId: enrollment.studentSisUserId,
          weknoraUserId: enrollment.weknoraUserId,
          status: enrollment.status,
          updatedAt: enrollment.updatedAt,
          // A changed SIS id means Canvas corrected the directory value; the
          // stale binding marker must reset so the push re-converges.
          ltiBindingPushedAt: sql`case
            when ${enrollments.studentSisUserId} is distinct from ${enrollment.studentSisUserId}
            then null
            else ${enrollments.ltiBindingPushedAt}
          end`,
        },
      });
  }

  async deleteLeftOlderThan(cutoff: Date): Promise<number> {
    const result = await this.db
      .delete(enrollments)
      .where(and(eq(enrollments.status, "left"), lt(enrollments.updatedAt, cutoff)));
    return result.count;
  }

  async listPendingLtiBindingPushes(limit: number): Promise<Enrollment[]> {
    const rows = await this.db
      .select()
      .from(enrollments)
      .where(
        and(
          eq(enrollments.status, "active"),
          isNotNull(enrollments.studentSisUserId),
          isNotNull(enrollments.weknoraUserId),
          isNull(enrollments.ltiBindingPushedAt),
        ),
      )
      .orderBy(asc(enrollments.courseId), asc(enrollments.studentEmail))
      .limit(limit);
    return rows.map(toEnrollment);
  }

  async markLtiBindingPushed(
    courseId: number,
    studentEmail: string,
    pushedAt: Date,
  ): Promise<void> {
    await this.db
      .update(enrollments)
      .set({ ltiBindingPushedAt: pushedAt })
      .where(and(eq(enrollments.courseId, courseId), eq(enrollments.studentEmail, studentEmail)));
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

  async markSucceeded(id: number): Promise<void> {
    await this.db.delete(dlq).where(eq(dlq.id, id));
  }

  async markFailed(id: number, error: string, nextRetryAt: Date): Promise<void> {
    await this.db
      .update(dlq)
      .set({ error, nextRetryAt, retries: sql`${dlq.retries} + 1` })
      .where(eq(dlq.id, id));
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
