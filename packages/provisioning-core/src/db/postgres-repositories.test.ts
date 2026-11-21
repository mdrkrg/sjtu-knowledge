import { resolve } from "node:path";
import postgres, { type Sql } from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type CourseTeacher,
  clearedPauseRetry,
  type DlqEntry,
  type Enrollment,
  type Grant,
  type RosterSyncLogEntry,
  type TeacherToken,
} from "../types.js";
import { runMigrations } from "./migrate.js";
import { createPostgresRepositories, type PostgresRepositories } from "./postgres-repositories.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const migrationsDir = resolve(import.meta.dirname, "../../drizzle");

/**
 * Contract tests for the postgres repositories: the behaviors the daemon
 * relies on. Run them with TEST_DATABASE_URL pointing at a disposable
 * database; they are skipped when no database is available.
 */
const dbDescribe = databaseUrl === undefined ? describe.skip : describe;

function makeGrant(courseId: number, overrides: Partial<Grant> = {}): Grant {
  return {
    courseId,
    activeSyncTeacherEmail: "teacher@example.edu",
    activeSyncTeacherSisUserId: null,
    status: "pending",
    tenantId: null,
    kbId: null,
    dsId: null,
    ltiContextId: null,
    lastSyncError: null,
    termId: null,
    termName: null,
    courseName: "Course",
    courseCode: "COURSE",
    sisCourseId: null,
    syncPausedAt: null,
    syncPauseAppliedAt: null,
    syncPausedBy: null,
    syncPauseReason: null,
    syncRequestedAt: null,
    syncPauseAttempts: 0,
    syncPauseNextRetryAt: null,
    syncPauseLastError: null,
    syncPauseExhaustedAt: null,
    syncRequestAttempts: 0,
    syncRequestNextRetryAt: null,
    syncRequestLastError: null,
    syncRequestExhaustedAt: null,
    credentialPushAttempts: 0,
    credentialPushNextRetryAt: null,
    credentialPushLastError: null,
    credentialPushExhaustedAt: null,
    deleteAttempts: 0,
    deleteNextRetryAt: null,
    deleteLastError: null,
    deleteExhaustedAt: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  };
}

function makeTeacher(courseId: number, overrides: Partial<CourseTeacher> = {}): CourseTeacher {
  return {
    courseId,
    teacherEmail: "teacher@example.edu",
    status: "pending",
    authorizedAt: new Date(0),
    revokedAt: null,
    revokeAttempts: 0,
    revokeNextRetryAt: null,
    revokeLastError: null,
    revokeExhaustedAt: null,
    updatedAt: new Date(0),
    ...overrides,
  };
}

function makeToken(overrides: Partial<TeacherToken> = {}): TeacherToken {
  return {
    teacherEmail: "teacher@example.edu",
    encryptedAccessToken: "encrypted-access",
    encryptedRefreshToken: "encrypted-refresh",
    expiresAt: null,
    lastRefreshedAt: null,
    ...overrides,
  };
}

function makeEnrollment(courseId: number, overrides: Partial<Enrollment> = {}): Enrollment {
  return {
    courseId,
    studentSisUserId: "sis-student",
    studentEmail: "student@example.edu",
    weknoraUserId: null,
    status: "active",
    updatedAt: new Date(0),
    ...overrides,
  };
}

dbDescribe("postgres repositories", () => {
  let sql: Sql;
  let backend: PostgresRepositories;
  let closeBackend: () => Promise<void>;

  beforeAll(async () => {
    if (databaseUrl === undefined) throw new Error("TEST_DATABASE_URL is required");
    sql = postgres(databaseUrl, { max: 1 });
    await runMigrations(databaseUrl, migrationsDir);
  });

  beforeEach(async () => {
    if (databaseUrl === undefined) throw new Error("TEST_DATABASE_URL is required");
    const created = createPostgresRepositories(databaseUrl);
    backend = created.repositories;
    closeBackend = created.close;
  });

  afterEach(async () => {
    await closeBackend();
    await sql`truncate table grants, course_teachers, tokens, enrollments, roster_sync_log, dlq restart identity cascade`;
  });

  afterAll(async () => {
    await sql.end();
  });

  it("reports every executed query through the drizzle logger", async () => {
    if (databaseUrl === undefined) throw new Error("TEST_DATABASE_URL is required");
    const queries: string[] = [];
    const created = createPostgresRepositories(databaseUrl, {
      logger: { logQuery: (query) => queries.push(query) },
    });

    await created.repositories.grants.getByCourseId(999);
    await created.close();

    expect(queries.some((query) => query.includes('from "grants"'))).toBe(true);
  });

  describe("grants", () => {
    it("round-trips the Canvas SIS course id", async () => {
      await backend.grants.insertPending({
        courseId: 101,
        activeSyncTeacherEmail: "teacher@example.edu",
        activeSyncTeacherSisUserId: null,
        termId: null,
        termName: null,
        courseName: "Course",
        courseCode: "COURSE",
        sisCourseId: "SIS-101",
      });
      expect((await backend.grants.getByCourseId(101))?.sisCourseId).toBe("SIS-101");

      await backend.grants.update(makeGrant(101, { sisCourseId: "SIS-101b" }));
      expect((await backend.grants.getByCourseId(101))?.sisCourseId).toBe("SIS-101b");
    });

    it("claims each pending row at most once per run", async () => {
      await backend.grants.update(makeGrant(101));
      await backend.grants.update(makeGrant(102));
      await backend.grants.update(makeGrant(103, { status: "active" }));

      const first = await backend.grants.claimPending(10);
      const second = await backend.grants.claimPending(10);

      expect(first.map((grant) => grant.courseId)).toEqual([101, 102]);
      expect(second).toEqual([]);
    });

    it("claims no more than the requested limit", async () => {
      await backend.grants.update(makeGrant(101));
      await backend.grants.update(makeGrant(102));
      await backend.grants.update(makeGrant(103));

      const first = await backend.grants.claimPending(2);

      expect(first.map((grant) => grant.courseId)).toEqual([101, 102]);
      expect(await backend.grants.claimPending(10)).toHaveLength(1);
    });

    it("reclaims one row once per run through claimById", async () => {
      await backend.grants.update(makeGrant(101));

      expect((await backend.grants.claimById(101))?.courseId).toBe(101);
      expect(await backend.grants.claimById(101)).toBeNull();
    });

    it("reclaims a released row for a later run", async () => {
      await backend.grants.update(makeGrant(101));

      expect((await backend.grants.claimById(101))?.courseId).toBe(101);
      await backend.grants.releaseClaim(101);
      expect((await backend.grants.claimById(101))?.courseId).toBe(101);

      await backend.grants.releaseClaim(101);
      expect((await backend.grants.claimPending(10)).map((grant) => grant.courseId)).toEqual([101]);
    });

    it("returns null from claimById for a missing course", async () => {
      expect(await backend.grants.claimById(999)).toBeNull();
    });

    it("returns null from getByCourseId for a missing course", async () => {
      expect(await backend.grants.getByCourseId(999)).toBeNull();
    });

    it("creates a row on update and overwrites it afterwards", async () => {
      await backend.grants.update(makeGrant(101));
      expect((await backend.grants.getByCourseId(101))?.status).toBe("pending");

      await backend.grants.update(
        makeGrant(101, {
          status: "active",
          activeSyncTeacherEmail: "new@example.edu",
          activeSyncTeacherSisUserId: "2001",
          tenantId: "t1",
          kbId: "kb1",
          dsId: "ds1",
          lastSyncError: "credentials rejected",
          termId: "term-1",
          termName: "2026 Autumn",
        }),
      );

      const stored = await backend.grants.getByCourseId(101);
      expect(stored).toMatchObject({
        courseId: 101,
        status: "active",
        activeSyncTeacherEmail: "new@example.edu",
        activeSyncTeacherSisUserId: "2001",
        tenantId: "t1",
        kbId: "kb1",
        dsId: "ds1",
        lastSyncError: "credentials rejected",
        termId: "term-1",
        termName: "2026 Autumn",
        createdAt: new Date(0),
      });
    });

    it("backfills a null sis id once and never overwrites it", async () => {
      await backend.grants.update(makeGrant(101, { activeSyncTeacherSisUserId: null }));

      expect(
        await backend.grants.backfillActiveSyncTeacherSisUserId(101, "teacher@example.edu", "2001"),
      ).toBe(true);
      expect((await backend.grants.getByCourseId(101))?.activeSyncTeacherSisUserId).toBe("2001");

      expect(
        await backend.grants.backfillActiveSyncTeacherSisUserId(101, "teacher@example.edu", "9999"),
      ).toBe(false);
      expect((await backend.grants.getByCourseId(101))?.activeSyncTeacherSisUserId).toBe("2001");
    });

    it("does not backfill through a different primary teacher email", async () => {
      await backend.grants.update(makeGrant(101, { activeSyncTeacherSisUserId: null }));

      expect(
        await backend.grants.backfillActiveSyncTeacherSisUserId(
          101,
          "someone-else@example.edu",
          "2001",
        ),
      ).toBe(false);
      expect((await backend.grants.getByCourseId(101))?.activeSyncTeacherSisUserId).toBeNull();
    });

    it("skips rows whose claim lock is held by another instance", async () => {
      await backend.grants.update(makeGrant(101));
      await backend.grants.update(makeGrant(102));
      await sql.begin(async (tx) => {
        await tx`select course_id from grants where course_id = 101 for update`;
        const claimed = await backend.grants.claimPending(10);
        expect(claimed.map((grant) => grant.courseId)).toEqual([102]);
      });
    });

    it("skips a single row whose claim lock is held by another instance", async () => {
      await backend.grants.update(makeGrant(101));
      await sql.begin(async (tx) => {
        await tx`select course_id from grants where course_id = 101 for update`;
        expect(await backend.grants.claimById(101)).toBeNull();
      });
    });

    it("claims only active grants for a sweep", async () => {
      await backend.grants.update(makeGrant(101, { status: "active" }));
      await backend.grants.update(makeGrant(102));

      expect((await backend.grants.claimActiveForSweep(10)).map((grant) => grant.courseId)).toEqual(
        [101],
      );
    });

    it("lists grants driven by one active sync teacher", async () => {
      await backend.grants.update(makeGrant(101, { activeSyncTeacherEmail: "a@example.edu" }));
      await backend.grants.update(makeGrant(102, { activeSyncTeacherEmail: "b@example.edu" }));
      await backend.grants.update(makeGrant(103, { activeSyncTeacherEmail: "a@example.edu" }));

      expect(
        (await backend.grants.listByActiveSyncTeacher("a@example.edu")).map(
          (grant) => grant.courseId,
        ),
      ).toEqual([101, 103]);
    });

    it("does not record a failure whose desired state was cancelled", async () => {
      const failure = (attempts: number, error: string) => ({
        attempts,
        error,
        nextRetryAt: null,
        exhaustedAt: new Date("2026-08-20T00:00:00Z"),
      });
      await backend.grants.update(makeGrant(101, { status: "active", syncPausedAt: new Date(0) }));

      await backend.grants.recordOperationFailure(101, "pause", failure(8, "boom"));
      expect((await backend.grants.getByCourseId(101))?.syncPauseExhaustedAt).not.toBeNull();

      // A portal resume clears the desire and the budget; the stale failure
      // must not resurrect them.
      const paused = await backend.grants.getByCourseId(101);
      if (paused === null) throw new Error("grant disappeared");
      await backend.grants.update({
        ...paused,
        syncPausedAt: null,
        lastSyncError: null,
        ...clearedPauseRetry(),
      });
      await backend.grants.recordOperationFailure(101, "pause", failure(8, "stale"));

      const row = await backend.grants.getByCourseId(101);
      expect(row?.syncPauseAttempts).toBe(0);
      expect(row?.syncPauseExhaustedAt).toBeNull();
      expect(row?.syncPauseLastError).toBeNull();
      expect(row?.lastSyncError).toBeNull();
    });

    it("keeps a purged grant purged when a stale delete failure lands", async () => {
      const now = new Date("2026-08-20T00:00:00Z");
      await backend.grants.update(makeGrant(101, { status: "deleting" }));

      await backend.grants.recordOperationFailure(101, "delete", {
        attempts: 1,
        error: "boom",
        nextRetryAt: now,
        exhaustedAt: null,
      });
      expect((await backend.grants.getByCourseId(101))?.status).toBe("delete_error");

      // The workspace landed purged while this attempt was still in flight;
      // the stale failure must not resurrect the delete state or its budget.
      await backend.grants.markPurged(101);
      await backend.grants.recordOperationFailure(101, "delete", {
        attempts: 2,
        error: "stale",
        nextRetryAt: now,
        exhaustedAt: now,
      });

      const row = await backend.grants.getByCourseId(101);
      expect(row?.status).toBe("purged");
      expect(row?.deleteAttempts).toBe(0);
      expect(row?.deleteExhaustedAt).toBeNull();
      expect(row?.lastSyncError).toBeNull();
    });

    it("lands a pause without clobbering another operation's retry state", async () => {
      const due = new Date("2026-08-21T00:00:00Z");
      await backend.grants.update(
        makeGrant(101, {
          status: "active",
          syncPausedAt: new Date(0),
          syncPauseAttempts: 2,
          syncPauseLastError: "old pause error",
          credentialPushAttempts: 1,
          credentialPushNextRetryAt: due,
          credentialPushLastError: "down",
        }),
      );

      await backend.grants.markPauseApplied(101);

      const row = await backend.grants.getByCourseId(101);
      expect(row?.syncPauseAppliedAt).not.toBeNull();
      expect(row?.syncPauseAttempts).toBe(0);
      expect(row?.syncPauseLastError).toBeNull();
      expect(row?.lastSyncError).toBeNull();
      // The concurrent credential push state survives the success write.
      expect(row?.credentialPushAttempts).toBe(1);
      expect(row?.credentialPushNextRetryAt).toEqual(due);
      expect(row?.credentialPushLastError).toBe("down");
    });

    it("does not land a pause after the portal resumed", async () => {
      await backend.grants.update(makeGrant(101, { status: "active", syncPausedAt: null }));

      await backend.grants.markPauseApplied(101);

      expect((await backend.grants.getByCourseId(101))?.syncPauseAppliedAt).toBeNull();
    });

    it("consumes a sync request without clobbering another operation's retry state", async () => {
      const due = new Date("2026-08-21T00:00:00Z");
      await backend.grants.update(
        makeGrant(101, {
          status: "active",
          syncRequestedAt: new Date(0),
          syncRequestAttempts: 3,
          syncRequestLastError: "old sync error",
          credentialPushNextRetryAt: due,
        }),
      );

      await backend.grants.clearSyncRequest(101);

      const row = await backend.grants.getByCourseId(101);
      expect(row?.syncRequestedAt).toBeNull();
      expect(row?.syncRequestAttempts).toBe(0);
      expect(row?.syncRequestLastError).toBeNull();
      expect(row?.credentialPushNextRetryAt).toEqual(due);
    });

    it("purges a deleting grant without clobbering another operation's retry state", async () => {
      const due = new Date("2026-08-21T00:00:00Z");
      await backend.grants.update(
        makeGrant(101, {
          status: "deleting",
          deleteAttempts: 2,
          deleteLastError: "old delete error",
          credentialPushNextRetryAt: due,
        }),
      );

      await backend.grants.markPurged(101);

      const row = await backend.grants.getByCourseId(101);
      expect(row?.status).toBe("purged");
      expect(row?.deleteAttempts).toBe(0);
      expect(row?.deleteLastError).toBeNull();
      expect(row?.credentialPushNextRetryAt).toEqual(due);
    });

    const claimCases: Array<{
      operation: string;
      rows: (past: Date, future: Date) => Partial<Grant>[];
      claim: (now: Date) => Promise<Grant[]>;
    }> = [
      {
        operation: "management pauses",
        rows: (past, future) => [
          { status: "active", syncPausedAt: past, syncPauseNextRetryAt: past },
          { status: "active", syncPausedAt: past, syncPauseNextRetryAt: future },
          {
            status: "active",
            syncPausedAt: past,
            syncPauseNextRetryAt: past,
            syncPauseExhaustedAt: past,
          },
          { status: "active", syncPausedAt: past, syncPauseAppliedAt: past },
        ],
        claim: (now) => backend.grants.claimActiveForManagement(10, now),
      },
      {
        operation: "deletions",
        rows: (past, future) => [
          { status: "deleting", deleteNextRetryAt: past },
          { status: "delete_error", deleteNextRetryAt: future },
          { status: "deleting", deleteNextRetryAt: past, deleteExhaustedAt: past },
          { status: "active", deleteNextRetryAt: past },
        ],
        claim: (now) => backend.grants.claimDeleting(10, now),
      },
      {
        operation: "sync requests",
        rows: (past, future) => [
          { status: "active", syncRequestedAt: past, syncRequestNextRetryAt: past },
          { status: "active", syncRequestedAt: past, syncRequestNextRetryAt: future },
          {
            status: "active",
            syncRequestedAt: past,
            syncRequestNextRetryAt: past,
            syncRequestExhaustedAt: past,
          },
          { status: "active", syncRequestedAt: past, syncPausedAt: past },
        ],
        claim: (now) => backend.grants.claimDueSyncRequests(10, now),
      },
      {
        operation: "credential pushes",
        rows: (past, future) => [
          { status: "active", credentialPushNextRetryAt: past },
          { status: "active", credentialPushNextRetryAt: future },
          { status: "active", credentialPushNextRetryAt: past, credentialPushExhaustedAt: past },
          { status: "pending", credentialPushNextRetryAt: past },
        ],
        claim: (now) => backend.grants.claimDueCredentialPushes(10, now),
      },
    ];

    it.each(claimCases)("claims only due, unexhausted $operation", async ({ rows, claim }) => {
      const now = new Date("2026-08-21T00:00:00Z");
      const past = new Date("2026-08-20T00:00:00Z");
      const future = new Date("2026-08-22T00:00:00Z");
      for (const [index, row] of rows(past, future).entries()) {
        await backend.grants.update(makeGrant(101 + index, row));
      }

      expect((await claim(now)).map((grant) => grant.courseId)).toEqual([101]);
    });

    it("records a failure for one operation without touching the other retry groups", async () => {
      const due = new Date("2026-08-21T00:00:00Z");
      await backend.grants.update(
        makeGrant(101, {
          status: "deleting",
          syncPauseAttempts: 1,
          syncPauseLastError: "pause",
          syncPauseNextRetryAt: due,
          syncRequestAttempts: 2,
          syncRequestLastError: "sync",
          syncRequestNextRetryAt: due,
          credentialPushAttempts: 3,
          credentialPushLastError: "push",
          credentialPushNextRetryAt: due,
          deleteAttempts: 4,
          deleteLastError: "delete",
          deleteNextRetryAt: due,
        }),
      );

      await backend.grants.recordOperationFailure(101, "delete", {
        attempts: 5,
        error: "boom",
        nextRetryAt: due,
        exhaustedAt: null,
      });

      const row = await backend.grants.getByCourseId(101);
      expect(row?.status).toBe("delete_error");
      expect(row?.deleteAttempts).toBe(5);
      expect(row?.deleteLastError).toBe("boom");
      expect(row?.deleteNextRetryAt).toEqual(due);
      expect(row?.syncPauseAttempts).toBe(1);
      expect(row?.syncPauseLastError).toBe("pause");
      expect(row?.syncPauseNextRetryAt).toEqual(due);
      expect(row?.syncRequestAttempts).toBe(2);
      expect(row?.syncRequestLastError).toBe("sync");
      expect(row?.credentialPushAttempts).toBe(3);
      expect(row?.credentialPushLastError).toBe("push");
      expect(row?.credentialPushNextRetryAt).toEqual(due);
    });

    it("clears only the credential push retry state", async () => {
      const due = new Date("2026-08-21T00:00:00Z");
      await backend.grants.update(
        makeGrant(101, {
          status: "active",
          credentialPushAttempts: 3,
          credentialPushNextRetryAt: due,
          credentialPushLastError: "down",
          credentialPushExhaustedAt: due,
          syncRequestAttempts: 2,
          syncRequestNextRetryAt: due,
        }),
      );

      await backend.grants.clearCredentialPushRetry(101);

      const row = await backend.grants.getByCourseId(101);
      expect(row?.credentialPushAttempts).toBe(0);
      expect(row?.credentialPushNextRetryAt).toBeNull();
      expect(row?.credentialPushLastError).toBeNull();
      expect(row?.credentialPushExhaustedAt).toBeNull();
      expect(row?.syncRequestAttempts).toBe(2);
      expect(row?.syncRequestNextRetryAt).toEqual(due);
    });

    it("marks a credential push pending without spending the retry budget", async () => {
      await backend.grants.update(makeGrant(101, { status: "active", credentialPushAttempts: 2 }));

      await backend.grants.markCredentialPushPending(101, "down");

      const row = await backend.grants.getByCourseId(101);
      expect(row?.credentialPushAttempts).toBe(2);
      expect(row?.credentialPushNextRetryAt).not.toBeNull();
      expect(row?.credentialPushLastError).toBe("down");
      expect(row?.lastSyncError).toBe("down");
    });

    it("ignores a credential push request after the budget exhausted", async () => {
      await backend.grants.update(
        makeGrant(101, { status: "active", credentialPushExhaustedAt: new Date(0) }),
      );

      await backend.grants.markCredentialPushPending(101, "down");

      const row = await backend.grants.getByCourseId(101);
      expect(row?.credentialPushNextRetryAt).toBeNull();
      expect(row?.credentialPushLastError).toBeNull();
      expect(row?.lastSyncError).toBeNull();
    });
  });

  describe("course_teachers", () => {
    it("upserts a row without creating duplicates", async () => {
      await backend.courseTeachers.upsert(makeTeacher(101));
      await backend.courseTeachers.upsert(makeTeacher(101, { status: "active" }));

      const rows = await sql<
        { teacher_email: string; status: string }[]
      >`select teacher_email, status from course_teachers where course_id = 101`;
      expect(rows).toEqual([{ teacher_email: "teacher@example.edu", status: "active" }]);
    });

    it("lists only pending rows of the course", async () => {
      await backend.courseTeachers.upsert(makeTeacher(101));
      await backend.courseTeachers.upsert(makeTeacher(101, { teacherEmail: "b@example.edu" }));
      await backend.courseTeachers.upsert(
        makeTeacher(101, { teacherEmail: "c@example.edu", status: "active" }),
      );
      await backend.courseTeachers.upsert(makeTeacher(102));

      const rows = await backend.courseTeachers.listPendingByCourse(101);

      expect(rows.map((row) => row.teacherEmail).sort()).toEqual([
        "b@example.edu",
        "teacher@example.edu",
      ]);
    });

    it("updates the status of one teacher row", async () => {
      await backend.courseTeachers.upsert(makeTeacher(101));

      await backend.courseTeachers.updateStatus(101, "teacher@example.edu", "active");

      expect(await backend.courseTeachers.listPendingByCourse(101)).toHaveLength(0);
    });

    it("lists only due, unexhausted revocations", async () => {
      const now = new Date("2026-08-21T00:00:00Z");
      const past = new Date("2026-08-20T00:00:00Z");
      const future = new Date("2026-08-22T00:00:00Z");
      await backend.courseTeachers.upsert(
        makeTeacher(101, {
          teacherEmail: "a@example.edu",
          status: "revoking",
          revokeNextRetryAt: past,
        }),
      );
      await backend.courseTeachers.upsert(
        makeTeacher(101, {
          teacherEmail: "b@example.edu",
          status: "revoking",
          revokeNextRetryAt: future,
        }),
      );
      await backend.courseTeachers.upsert(
        makeTeacher(101, {
          teacherEmail: "c@example.edu",
          status: "revoking",
          revokeNextRetryAt: past,
          revokeExhaustedAt: past,
        }),
      );
      await backend.courseTeachers.upsert(
        makeTeacher(101, {
          teacherEmail: "d@example.edu",
          status: "revoke_failed",
          revokeNextRetryAt: past,
        }),
      );

      const rows = await backend.courseTeachers.listRevoking(10, now);

      expect(rows.map((row) => row.teacherEmail)).toEqual(["a@example.edu"]);
    });

    it("resolves every revocation of one course without touching another", async () => {
      const due = new Date("2026-08-21T00:00:00Z");
      await backend.courseTeachers.upsert(
        makeTeacher(101, {
          teacherEmail: "a@example.edu",
          status: "revoking",
          revokeAttempts: 2,
          revokeLastError: "boom",
          revokeNextRetryAt: due,
        }),
      );
      await backend.courseTeachers.upsert(
        makeTeacher(101, { teacherEmail: "b@example.edu", status: "revoke_failed" }),
      );
      await backend.courseTeachers.upsert(
        makeTeacher(102, { teacherEmail: "c@example.edu", status: "revoking" }),
      );

      await backend.courseTeachers.resolveRevocationsForCourse(101);

      const resolved = await backend.courseTeachers.listByCourse(101);
      expect(resolved.map((row) => row.status)).toEqual(["revoked", "revoked"]);
      expect(resolved.every((row) => row.revokedAt !== null)).toBe(true);
      expect(
        resolved.every(
          (row) =>
            row.revokeAttempts === 0 &&
            row.revokeNextRetryAt === null &&
            row.revokeLastError === null &&
            row.revokeExhaustedAt === null,
        ),
      ).toBe(true);
      const other = await backend.courseTeachers.listByCourse(102);
      expect(other[0]?.status).toBe("revoking");
    });

    it("does not record a revocation failure after the status resolved", async () => {
      const now = new Date("2026-08-20T00:00:00Z");
      await backend.courseTeachers.upsert(makeTeacher(101, { status: "revoked", revokedAt: now }));

      await backend.courseTeachers.recordRevokeFailure(101, "teacher@example.edu", {
        attempts: 8,
        error: "stale",
        nextRetryAt: null,
        exhaustedAt: now,
      });

      const row = (await backend.courseTeachers.listByCourse(101))[0];
      expect(row?.status).toBe("revoked");
      expect(row?.revokeAttempts).toBe(0);
      expect(row?.revokeExhaustedAt).toBeNull();
    });
  });

  describe("tokens", () => {
    it("returns null for an unknown teacher and the row after save", async () => {
      expect(await backend.tokens.get("teacher@example.edu")).toBeNull();

      await backend.tokens.save(makeToken());

      expect((await backend.tokens.get("teacher@example.edu"))?.encryptedAccessToken).toBe(
        "encrypted-access",
      );
    });

    it("overwrites the stored token on a second save", async () => {
      await backend.tokens.save(makeToken());
      await backend.tokens.save(makeToken({ encryptedAccessToken: "rotated-access" }));

      expect((await backend.tokens.get("teacher@example.edu"))?.encryptedAccessToken).toBe(
        "rotated-access",
      );
    });

    it("deletes tokens of teachers with only archived and stale grants", async () => {
      await backend.tokens.save(makeToken({ teacherEmail: "old@example.edu" }));
      await backend.grants.update(
        makeGrant(101, {
          activeSyncTeacherEmail: "old@example.edu",
          status: "archived",
          updatedAt: new Date("2024-01-01T00:00:00Z"),
        }),
      );

      expect(await backend.tokens.deleteInactiveOlderThan(new Date("2025-01-01T00:00:00Z"))).toBe(
        1,
      );
      expect(await backend.tokens.get("old@example.edu")).toBeNull();
    });

    it("treats purged grants like archived ones for token retention", async () => {
      await backend.tokens.save(makeToken({ teacherEmail: "purged@example.edu" }));
      await backend.grants.update(
        makeGrant(101, {
          activeSyncTeacherEmail: "purged@example.edu",
          status: "purged",
          updatedAt: new Date("2024-01-01T00:00:00Z"),
        }),
      );
      await backend.tokens.save(makeToken({ teacherEmail: "fresh@example.edu" }));
      await backend.grants.update(
        makeGrant(102, {
          activeSyncTeacherEmail: "fresh@example.edu",
          status: "purged",
          updatedAt: new Date("2026-06-01T00:00:00Z"),
        }),
      );

      await backend.tokens.deleteInactiveOlderThan(new Date("2025-01-01T00:00:00Z"));

      expect(await backend.tokens.get("purged@example.edu")).toBeNull();
      expect(await backend.tokens.get("fresh@example.edu")).not.toBeNull();
    });

    it("keeps tokens while any grant is live or was recently updated", async () => {
      await backend.tokens.save(makeToken({ teacherEmail: "live@example.edu" }));
      await backend.grants.update(
        makeGrant(101, { activeSyncTeacherEmail: "live@example.edu", status: "active" }),
      );
      await backend.tokens.save(makeToken({ teacherEmail: "recent@example.edu" }));
      await backend.grants.update(
        makeGrant(102, {
          activeSyncTeacherEmail: "recent@example.edu",
          status: "archived",
          updatedAt: new Date("2026-06-01T00:00:00Z"),
        }),
      );

      await backend.tokens.deleteInactiveOlderThan(new Date("2025-01-01T00:00:00Z"));

      expect(await backend.tokens.get("live@example.edu")).not.toBeNull();
      expect(await backend.tokens.get("recent@example.edu")).not.toBeNull();
    });

    it("keeps secondary teacher tokens while involved, drops them after the course archives", async () => {
      await backend.tokens.save(makeToken({ teacherEmail: "admin@example.edu" }));
      await backend.courseTeachers.upsert(
        makeTeacher(101, { teacherEmail: "admin@example.edu", status: "active" }),
      );
      await backend.grants.update(makeGrant(101));
      const cutoff = new Date("2025-01-01T00:00:00Z");

      expect(await backend.tokens.deleteInactiveOlderThan(cutoff)).toBe(0);

      await backend.grants.update(
        makeGrant(101, { status: "archived", updatedAt: new Date("2024-01-01T00:00:00Z") }),
      );
      await sql`update course_teachers set updated_at = now() where course_id = 101`;
      expect(await backend.tokens.deleteInactiveOlderThan(cutoff)).toBe(0);

      await sql`update course_teachers set updated_at = '2024-01-01T00:00:00Z' where course_id = 101`;
      expect(await backend.tokens.deleteInactiveOlderThan(cutoff)).toBe(1);
    });

    it("keeps a token whose last grant activity is exactly at the cutoff", async () => {
      const cutoff = new Date("2025-01-01T00:00:00Z");
      await backend.tokens.save(makeToken({ teacherEmail: "edge@example.edu" }));
      await backend.grants.update(
        makeGrant(101, {
          activeSyncTeacherEmail: "edge@example.edu",
          status: "archived",
          updatedAt: cutoff,
        }),
      );

      expect(await backend.tokens.deleteInactiveOlderThan(cutoff)).toBe(0);
      expect(await backend.tokens.get("edge@example.edu")).not.toBeNull();
    });

    it("keeps a token while a pending teacher role is on a live course", async () => {
      await backend.tokens.save(makeToken({ teacherEmail: "pending@example.edu" }));
      await backend.courseTeachers.upsert(
        makeTeacher(101, { teacherEmail: "pending@example.edu", status: "pending" }),
      );
      await backend.grants.update(makeGrant(101));

      expect(await backend.tokens.deleteInactiveOlderThan(new Date("2025-01-01T00:00:00Z"))).toBe(
        0,
      );
      expect(await backend.tokens.get("pending@example.edu")).not.toBeNull();
    });

    it("deletes tokens of teachers without any live relation rows", async () => {
      const cutoff = new Date("2025-01-01T00:00:00Z");
      await backend.tokens.save(makeToken({ teacherEmail: "bare@example.edu" }));
      // A teacher role on a course without a grant is not live involvement:
      // the join with grants finds nothing, so it does not block deletion.
      await backend.courseTeachers.upsert(
        makeTeacher(999, { teacherEmail: "bare@example.edu", status: "active" }),
      );

      expect(await backend.tokens.deleteInactiveOlderThan(cutoff)).toBe(1);
      expect(await backend.tokens.get("bare@example.edu")).toBeNull();
    });
  });

  describe("enrollments", () => {
    it("upserts a row without creating duplicates", async () => {
      await backend.enrollments.upsert(makeEnrollment(101));
      await backend.enrollments.upsert(
        makeEnrollment(101, { status: "left", weknoraUserId: "u1" }),
      );

      const rows = await backend.enrollments.listByCourse(101);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toBe("left");
      expect(rows[0]?.weknoraUserId).toBe("u1");
    });

    it("keys rows by sis id and allows a missing email", async () => {
      await backend.enrollments.upsert(makeEnrollment(101, { studentEmail: null }));
      await backend.enrollments.upsert(makeEnrollment(101, { studentEmail: "new@example.edu" }));

      const rows = await backend.enrollments.listByCourse(101);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.studentSisUserId).toBe("sis-student");
      expect(rows[0]?.studentEmail).toBe("new@example.edu");
    });

    it("lists only the rows of one course", async () => {
      await backend.enrollments.upsert(makeEnrollment(101));
      await backend.enrollments.upsert(
        makeEnrollment(101, { studentSisUserId: "sis-b", studentEmail: null }),
      );
      await backend.enrollments.upsert(makeEnrollment(102));

      const rows = await backend.enrollments.listByCourse(101);

      expect(rows.map((row) => row.studentSisUserId).sort()).toEqual(["sis-b", "sis-student"]);
      expect(rows.find((row) => row.studentSisUserId === "sis-b")?.studentEmail).toBeNull();
    });

    it("marks only the active rows of one course left", async () => {
      await backend.enrollments.upsert(makeEnrollment(101, { studentSisUserId: "sis-a" }));
      await backend.enrollments.upsert(
        makeEnrollment(101, { studentSisUserId: "sis-b", status: "left" }),
      );
      await backend.enrollments.upsert(makeEnrollment(102, { studentSisUserId: "sis-a" }));

      await backend.enrollments.markLeftForCourse(101);

      const rows = await backend.enrollments.listByCourse(101);
      expect(rows.map((row) => [row.studentSisUserId, row.status]).sort()).toEqual([
        ["sis-a", "left"],
        ["sis-b", "left"],
      ]);
      expect((await backend.enrollments.listByCourse(102))[0]?.status).toBe("active");
    });

    it("deletes only left rows older than the cutoff", async () => {
      const old = new Date("2024-01-01T00:00:00Z");
      const recent = new Date("2026-01-01T00:00:00Z");
      const cutoff = new Date("2025-01-01T00:00:00Z");
      await backend.enrollments.upsert(
        makeEnrollment(101, { studentEmail: null, status: "left", updatedAt: old }),
      );
      await backend.enrollments.upsert(
        makeEnrollment(101, { studentSisUserId: "sis-b", status: "left", updatedAt: recent }),
      );
      await backend.enrollments.upsert(
        makeEnrollment(101, { studentSisUserId: "sis-c", status: "active", updatedAt: old }),
      );
      await backend.enrollments.upsert(
        makeEnrollment(101, { studentSisUserId: "sis-d", status: "left", updatedAt: cutoff }),
      );

      expect(await backend.enrollments.deleteLeftOlderThan(cutoff)).toBe(1);

      const rows = await backend.enrollments.listByCourse(101);
      expect(rows.map((row) => row.studentSisUserId).sort()).toEqual(["sis-b", "sis-c", "sis-d"]);
    });

    it("keeps the routing context id unique per course", async () => {
      await backend.grants.update(makeGrant(101, { ltiContextId: "ctx-shared" }));
      await expect(
        backend.grants.update(makeGrant(102, { ltiContextId: "ctx-shared" })),
      ).rejects.toThrow();
      await backend.grants.update(makeGrant(102, { ltiContextId: "ctx-102" }));
      await backend.grants.update(makeGrant(103, { ltiContextId: null }));
      await backend.grants.update(makeGrant(104, { ltiContextId: null }));
      const rows = await sql<{ courseId: number; ltiContextId: string | null }[]>`
        select course_id as "courseId", lti_context_id as "ltiContextId" from grants order by course_id`;
      expect(rows.map((row) => row.ltiContextId)).toEqual(["ctx-shared", "ctx-102", null, null]);
    });
  });

  describe("roster_sync_log", () => {
    it("appends entries with increasing ids", async () => {
      await backend.rosterLog.append(101, "success");
      await backend.rosterLog.append(101, "failed", "boom");

      const rows = await sql<
        RosterSyncLogEntry[]
      >`select id::int, course_id as "courseId", status, error, run_at as "runAt" from roster_sync_log order by id`;
      expect(rows.map((row) => row.status)).toEqual(["success", "failed"]);
      expect(rows[0]?.id).toBeLessThan(rows[1]?.id ?? 0);
      expect(rows[1]?.error).toBe("boom");
    });

    it("deletes only log entries older than the cutoff", async () => {
      await backend.rosterLog.append(101, "failed", "boom");
      await backend.rosterLog.append(101, "success");
      await sql`update roster_sync_log set run_at = now() - interval '2 years' where id = (select min(id) from roster_sync_log)`;

      const cutoff = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
      expect(await backend.rosterLog.deleteOlderThan(cutoff)).toBe(1);

      const rows = await sql<{ id: number }[]>`select id from roster_sync_log`;
      expect(rows).toHaveLength(1);
    });
  });

  describe("dlq", () => {
    it("enqueues a due entry and claims it back", async () => {
      const entry = await backend.dlq.enqueue({
        courseId: 101,
        operation: "create_tenant",
        payload: { courseId: 101 },
        error: "boom",
      });

      expect(entry.retries).toBe(0);
      const due = await backend.dlq.claimDue(10);
      expect(due.map((row) => row.id)).toEqual([entry.id]);
      expect(due[0]?.payload).toEqual({ courseId: 101 });
    });

    it("does not claim entries whose retry time is in the future", async () => {
      const entry = await backend.dlq.enqueue({
        courseId: 101,
        operation: "create_tenant",
        payload: { courseId: 101 },
        error: "boom",
      });
      await sql`update dlq set next_retry_at = now() + interval '1 hour' where id = ${entry.id}`;

      expect(await backend.dlq.claimDue(10)).toEqual([]);
    });

    it("removes the entry after it succeeds", async () => {
      const entry = await backend.dlq.enqueue({
        courseId: 101,
        operation: "create_tenant",
        payload: { courseId: 101 },
        error: "boom",
      });

      expect((await backend.dlq.findById(entry.id))?.id).toBe(entry.id);
      await backend.dlq.markSucceeded(entry.id);

      expect(await backend.dlq.findById(entry.id)).toBeNull();
      expect(await backend.dlq.claimDue(10)).toEqual([]);
    });

    it("bumps retries and schedules the next attempt on failure", async () => {
      const entry = await backend.dlq.enqueue({
        courseId: 101,
        operation: "create_tenant",
        payload: { courseId: 101 },
        error: "boom",
      });

      await backend.dlq.markFailed(entry.id, "boom again", new Date(Date.now() + 60_000));

      const rows = await sql<
        DlqEntry[]
      >`select id::int, course_id as "courseId", operation, payload, error, retries, next_retry_at as "nextRetryAt", created_at as "createdAt" from dlq`;
      expect(rows).toHaveLength(1);
      expect(rows[0]?.retries).toBe(1);
      expect(rows[0]?.error).toBe("boom again");
      expect(rows[0]?.nextRetryAt.getTime()).toBeGreaterThan(Date.now());
    });

    it("parks an entry without spending a retry", async () => {
      const entry = await backend.dlq.enqueue({
        courseId: 101,
        operation: "create_tenant",
        payload: { courseId: 101 },
        error: "canvas down",
      });
      const nextRetryAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);

      await backend.dlq.markParked(entry.id, "retry cap reached: canvas down", nextRetryAt);

      const rows = await sql<
        DlqEntry[]
      >`select id::int, course_id as "courseId", operation, payload, error, retries, next_retry_at as "nextRetryAt", created_at as "createdAt" from dlq`;
      expect(rows).toHaveLength(1);
      expect(rows[0]?.retries).toBe(0);
      expect(rows[0]?.error).toBe("retry cap reached: canvas down");
      expect(rows[0]?.nextRetryAt.getTime()).toBe(nextRetryAt.getTime());
    });

    it("deletes only entries older than the cutoff", async () => {
      await backend.dlq.enqueue({
        courseId: 101,
        operation: "create_tenant",
        payload: { courseId: 101 },
        error: "boom",
      });
      await backend.dlq.enqueue({
        courseId: 102,
        operation: "create_knowledge_base",
        payload: { courseId: 102 },
        error: "boom",
      });
      await sql`update dlq set created_at = now() - interval '2 years' where course_id = 101`;

      const cutoff = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
      expect(await backend.dlq.deleteOlderThan(cutoff)).toBe(1);

      const due = await backend.dlq.claimDue(10);
      expect(due.map((row) => row.courseId)).toEqual([102]);
    });

    it("keeps entries created exactly at the cutoff", async () => {
      const cutoff = new Date();
      await backend.dlq.enqueue({
        courseId: 101,
        operation: "create_tenant",
        payload: { courseId: 101 },
        error: "boom",
      });
      await sql`update dlq set created_at = ${cutoff} where course_id = 101`;

      expect(await backend.dlq.deleteOlderThan(cutoff)).toBe(0);
      expect(await backend.dlq.claimDue(10)).toHaveLength(1);
    });

    it("deletes one course's entries for the given operations before the cutoff", async () => {
      for (const [courseId, operation] of [
        [101, "add_member"],
        [101, "remove_member"],
        [101, "trigger_sync"],
        [102, "add_member"],
      ] as const) {
        await backend.dlq.enqueue({
          courseId,
          operation,
          payload: { courseId },
          error: "boom",
        });
      }

      const removed = await backend.dlq.deleteByCourse(
        101,
        ["add_member", "remove_member"],
        new Date(Date.now() + 60_000),
      );

      expect(removed).toBe(2);
      const due = await backend.dlq.claimDue(10);
      expect(due.map((row) => row.operation).sort()).toEqual(["add_member", "trigger_sync"]);
    });
  });

  describe("applyLocalTransition", () => {
    const REQUESTED_AT = new Date("2026-10-01T00:00:00Z");

    it("rebuilds a purged grant and hands the primary to the authorizer", async () => {
      await backend.grants.update(
        makeGrant(101, {
          status: "purged",
          activeSyncTeacherEmail: "alice@example.edu",
          activeSyncTeacherSisUserId: "1001",
          ltiContextId: "canvas-course-101",
          lastSyncError: "workspace deleted",
        }),
      );

      expect(
        await backend.grants.applyLocalTransition(101, {
          teacherEmail: "bob@example.edu",
          teacherSisUserId: "2002",
          requestedAt: REQUESTED_AT,
        }),
      ).toEqual({ courseId: 101, plan: { kind: "rebuild" } });

      const grant = await backend.grants.getByCourseId(101);
      expect(grant).toMatchObject({
        status: "pending",
        tenantId: null,
        kbId: null,
        dsId: null,
        activeSyncTeacherEmail: "bob@example.edu",
        activeSyncTeacherSisUserId: "2002",
        ltiContextId: "canvas-course-101",
        lastSyncError: null,
      });
    });

    it("requeues a failed provisioning with the mappings kept", async () => {
      await backend.grants.update(
        makeGrant(101, {
          status: "error",
          activeSyncTeacherEmail: "alice@example.edu",
          activeSyncTeacherSisUserId: "1001",
          lastSyncError: "boom",
          tenantId: "t1",
        }),
      );

      expect(
        await backend.grants.applyLocalTransition(101, {
          teacherEmail: "bob@example.edu",
          teacherSisUserId: null,
          requestedAt: REQUESTED_AT,
        }),
      ).toEqual({ courseId: 101, plan: { kind: "requeue" } });

      const grant = await backend.grants.getByCourseId(101);
      expect(grant).toMatchObject({
        status: "pending",
        tenantId: "t1",
        activeSyncTeacherEmail: "bob@example.edu",
        activeSyncTeacherSisUserId: null,
        lastSyncError: null,
      });
    });

    it("restores a reauthorize grant and raises one sync demand", async () => {
      await backend.grants.update(makeGrant(101, { status: "reauthorize" }));

      expect(
        await backend.grants.applyLocalTransition(101, {
          teacherEmail: "alice@example.edu",
          teacherSisUserId: "1001",
          requestedAt: REQUESTED_AT,
        }),
      ).toEqual({ courseId: 101, plan: { kind: "restore" } });

      const grant = await backend.grants.getByCourseId(101);
      expect(grant).toMatchObject({ status: "active", syncRequestedAt: REQUESTED_AT });
    });

    it("defers while a deletion rolls forward, moving nothing", async () => {
      // Cancelling a deletion mid-flight is not safe, and this stage keeps no
      // durable record of the intent, so the row is left exactly as it is and
      // the caller has to report that nothing was applied.
      const seeded = makeGrant(101, {
        status: "deleting",
        tenantId: "t1",
        kbId: "kb1",
        dsId: "ds1",
        lastSyncError: "boom",
      });
      await backend.grants.update(seeded);

      expect(
        await backend.grants.applyLocalTransition(101, {
          teacherEmail: "bob@example.edu",
          teacherSisUserId: "2002",
          requestedAt: REQUESTED_AT,
        }),
      ).toEqual({ courseId: 101, plan: { kind: "defer" } });
      expect(await backend.grants.getByCourseId(101)).toMatchObject({
        status: "deleting",
        tenantId: "t1",
        kbId: "kb1",
        dsId: "ds1",
        activeSyncTeacherEmail: seeded.activeSyncTeacherEmail,
        activeSyncTeacherSisUserId: seeded.activeSyncTeacherSisUserId,
        lastSyncError: "boom",
      });
    });

    it("waits for a locked row instead of reporting it as gone", async () => {
      // The portal calls this inside its own transaction, after locking the
      // row itself, so a lock held by anyone else means a concurrent writer
      // (the daemon's pipeline) is mid-flight: waiting is correct, skipping
      // would turn a millisecond of contention into "refresh and retry".
      await backend.grants.update(
        makeGrant(101, { status: "error", activeSyncTeacherEmail: "alice@example.edu" }),
      );

      let releaseLock!: () => void;
      const held = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      let lockTaken!: () => void;
      const taken = new Promise<void>((resolve) => {
        lockTaken = resolve;
      });
      const blocker = sql.begin(async (tx) => {
        await tx`select course_id from grants where course_id = ${101} for update`;
        lockTaken();
        await held;
      });
      await taken;

      let settled = false;
      const applied = backend.grants
        .applyLocalTransition(101, {
          teacherEmail: "bob@example.edu",
          teacherSisUserId: "2002",
          requestedAt: REQUESTED_AT,
        })
        .then((result) => {
          settled = true;
          return result;
        });

      // The select has had ample time to run against the locked row.
      try {
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(settled).toBe(false);
      } finally {
        // The blocker must never outlive the test: a failing assertion above
        // would otherwise leave the row locked for the next case.
        releaseLock();
        await blocker;
      }
      await expect(applied).resolves.toEqual({ courseId: 101, plan: { kind: "requeue" } });
    });

    it("reports a stale request when the grant row is gone", async () => {
      expect(
        await backend.grants.applyLocalTransition(999, {
          teacherEmail: "alice@example.edu",
          teacherSisUserId: "1001",
          requestedAt: REQUESTED_AT,
        }),
      ).toBeNull();
    });
  });
});
