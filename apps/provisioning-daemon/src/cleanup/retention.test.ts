import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeDeps, makeEnrollment, makeGrant, makeToken, type TestDeps } from "../test/fakes.ts";
import { type RetentionPolicy, runRetentionCleanup } from "./retention.ts";

const POLICY: RetentionPolicy = {
  leftEnrollmentRetentionDays: 30,
  rosterLogRetentionDays: 90,
  tokenRetentionDays: 90,
  dlqRetentionDays: 365,
};

const NOW = new Date("2026-01-01T00:00:00.000Z");

let deps: TestDeps;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  deps = makeDeps();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("runRetentionCleanup", () => {
  it("deletes only left enrollments older than the retention period", async () => {
    const old = new Date("2025-11-01T00:00:00.000Z");
    const recent = new Date("2025-12-15T00:00:00.000Z");
    await deps.enrollments.upsert(
      makeEnrollment({
        studentSisUserId: "2001",
        studentEmail: "old@example.edu",
        status: "left",
        updatedAt: old,
      }),
    );
    await deps.enrollments.upsert(
      makeEnrollment({
        studentSisUserId: "2002",
        studentEmail: "recent@example.edu",
        status: "left",
        updatedAt: recent,
      }),
    );
    await deps.enrollments.upsert(
      makeEnrollment({
        studentSisUserId: "2003",
        studentEmail: "active@example.edu",
        status: "active",
        updatedAt: old,
      }),
    );

    const counts = await runRetentionCleanup(deps, POLICY);

    const rows = await deps.enrollments.listByCourse(101);
    expect(rows.map((row) => row.studentEmail).sort()).toEqual([
      "active@example.edu",
      "recent@example.edu",
    ]);
    expect(counts).toEqual({
      leftEnrollments: 1,
      rosterLog: 0,
      contentSyncLog: 0,
      dlq: 0,
      tokens: 0,
    });
  });

  it("deletes only roster sync log entries older than the retention period", async () => {
    deps.rosterLog.entries = [
      {
        id: 1,
        courseId: 101,
        status: "failed",
        error: "boom",
        runAt: new Date("2025-01-01T00:00:00.000Z"),
      },
      {
        id: 2,
        courseId: 101,
        status: "success",
        error: null,
        runAt: new Date("2025-12-01T00:00:00.000Z"),
      },
    ];

    await runRetentionCleanup(deps, POLICY);

    expect(deps.rosterLog.entries.map((entry) => entry.id)).toEqual([2]);
  });

  it("deletes only projected content sync logs older than the retention period", async () => {
    deps.contentSyncLog.entries = [
      {
        id: 1,
        courseId: 101,
        status: "failed",
        error: "boom",
        startedAt: new Date("2025-01-01T00:00:00.000Z"),
        finishedAt: new Date("2025-01-01T00:05:00.000Z"),
        observedAt: new Date("2025-01-01T00:05:00.000Z"),
      },
      {
        id: 2,
        courseId: 101,
        status: "success",
        error: null,
        startedAt: new Date("2025-12-01T00:00:00.000Z"),
        finishedAt: new Date("2025-12-01T00:05:00.000Z"),
        observedAt: new Date("2025-12-01T00:05:00.000Z"),
      },
    ];

    await runRetentionCleanup(deps, POLICY);

    expect(deps.contentSyncLog.entries.map((entry) => entry.id)).toEqual([2]);
  });

  it("keeps every row when nothing is strictly older than the retention period", async () => {
    const leftBoundary = new Date(NOW.getTime() - 30 * 24 * 60 * 60 * 1000);
    const logBoundary = new Date(NOW.getTime() - 90 * 24 * 60 * 60 * 1000);
    await deps.enrollments.upsert(
      makeEnrollment({ studentEmail: "edge@example.edu", status: "left", updatedAt: leftBoundary }),
    );
    deps.rosterLog.entries = [
      { id: 1, courseId: 101, status: "success", error: null, runAt: logBoundary },
    ];

    await runRetentionCleanup(deps, POLICY);

    expect(await deps.enrollments.listByCourse(101)).toHaveLength(1);
    expect(deps.rosterLog.entries).toHaveLength(1);
  });

  it("deletes dlq entries older than the retention period", async () => {
    const old = new Date(NOW.getTime() - 2 * 365 * 24 * 60 * 60 * 1000);
    const recent = new Date(NOW.getTime() - 30 * 24 * 60 * 60 * 1000);
    deps.dlq.entries = [
      {
        id: 1,
        courseId: 101,
        operation: "create_tenant",
        payload: { courseId: 101 },
        error: "boom",
        retries: 5,
        nextRetryAt: NOW,
        createdAt: old,
      },
      {
        id: 2,
        courseId: 102,
        operation: "create_tenant",
        payload: { courseId: 102 },
        error: "boom",
        retries: 5,
        nextRetryAt: NOW,
        createdAt: recent,
      },
    ];

    await runRetentionCleanup(deps, POLICY);

    expect(deps.dlq.entries.map((entry) => entry.id)).toEqual([2]);
  });

  it("deletes tokens of teachers with no live course involvement", async () => {
    const old = new Date(NOW.getTime() - 2 * 365 * 24 * 60 * 60 * 1000);
    deps.grants.grants = [
      makeGrant({
        activeSyncTeacherEmail: "retired@example.edu",
        status: "archived",
        updatedAt: old,
      }),
      makeGrant({ courseId: 102, activeSyncTeacherEmail: "live@example.edu", status: "active" }),
    ];
    deps.tokens.tokens.set(
      "retired@example.edu",
      makeToken({ teacherEmail: "retired@example.edu" }),
    );
    deps.tokens.tokens.set("live@example.edu", makeToken({ teacherEmail: "live@example.edu" }));

    await runRetentionCleanup(deps, POLICY);

    expect([...deps.tokens.tokens.keys()]).toEqual(["live@example.edu"]);
  });

  it("keeps tokens of teachers involved within the retention period", async () => {
    const recent = new Date(NOW.getTime() - 30 * 24 * 60 * 60 * 1000);
    deps.grants.grants = [
      makeGrant({
        activeSyncTeacherEmail: "recent@example.edu",
        status: "archived",
        updatedAt: recent,
      }),
      makeGrant({ courseId: 102, activeSyncTeacherEmail: "live@example.edu", status: "active" }),
      makeGrant({ courseId: 103, activeSyncTeacherEmail: "primary@example.edu", status: "active" }),
    ];
    deps.courseTeachers.rows = [
      {
        courseId: 103,
        teacherEmail: "secondary@example.edu",
        status: "active",
        authorizedAt: recent,
        revokedAt: null,
        revokeAttempts: 0,
        revokeNextRetryAt: null,
        revokeLastError: null,
        revokeExhaustedAt: null,
        updatedAt: recent,
      },
    ];
    for (const email of ["recent@example.edu", "live@example.edu", "secondary@example.edu"]) {
      deps.tokens.tokens.set(email, makeToken({ teacherEmail: email }));
    }

    await runRetentionCleanup(deps, POLICY);

    expect([...deps.tokens.tokens.keys()].sort()).toEqual([
      "live@example.edu",
      "recent@example.edu",
      "secondary@example.edu",
    ]);
  });

  it("reports how many rows each pass deleted", async () => {
    const old = new Date(NOW.getTime() - 2 * 365 * 24 * 60 * 60 * 1000);
    await deps.enrollments.upsert(
      makeEnrollment({ studentSisUserId: "3001", status: "left", updatedAt: old }),
    );
    deps.rosterLog.entries = [
      { id: 1, courseId: 101, status: "failed", error: "boom", runAt: old },
    ];
    deps.contentSyncLog.entries = [
      {
        id: 2,
        courseId: 101,
        status: "failed",
        error: "boom",
        startedAt: old,
        finishedAt: old,
        observedAt: old,
      },
    ];
    deps.dlq.entries = [
      {
        id: 3,
        courseId: 101,
        operation: "create_tenant",
        payload: { courseId: 101 },
        error: "boom",
        retries: 5,
        nextRetryAt: NOW,
        createdAt: old,
      },
    ];
    deps.grants.grants = [
      makeGrant({
        activeSyncTeacherEmail: "retired@example.edu",
        status: "archived",
        updatedAt: old,
      }),
    ];
    deps.tokens.tokens.set(
      "retired@example.edu",
      makeToken({ teacherEmail: "retired@example.edu" }),
    );

    const counts = await runRetentionCleanup(deps, POLICY);

    expect(counts).toEqual({
      leftEnrollments: 1,
      rosterLog: 1,
      contentSyncLog: 1,
      dlq: 1,
      tokens: 1,
    });
  });
});
