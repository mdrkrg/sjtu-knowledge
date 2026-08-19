import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeDeps, makeEnrollment, type TestDeps } from "../test/fakes.ts";
import { type RetentionPolicy, runRetentionCleanup } from "./retention.ts";

const POLICY: RetentionPolicy = {
  leftEnrollmentRetentionDays: 365,
  rosterLogRetentionDays: 90,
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
    const old = new Date("2024-01-01T00:00:00.000Z");
    const recent = new Date("2025-12-01T00:00:00.000Z");
    await deps.enrollments.upsert(
      makeEnrollment({ studentEmail: "old@example.edu", status: "left", updatedAt: old }),
    );
    await deps.enrollments.upsert(
      makeEnrollment({ studentEmail: "recent@example.edu", status: "left", updatedAt: recent }),
    );
    await deps.enrollments.upsert(
      makeEnrollment({ studentEmail: "active@example.edu", status: "active", updatedAt: old }),
    );

    await runRetentionCleanup(deps, POLICY);

    const rows = await deps.enrollments.listByCourse(101);
    expect(rows.map((row) => row.studentEmail).sort()).toEqual([
      "active@example.edu",
      "recent@example.edu",
    ]);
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

  it("keeps every row when nothing is strictly older than the retention period", async () => {
    const leftBoundary = new Date(NOW.getTime() - 365 * 24 * 60 * 60 * 1000);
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
});
