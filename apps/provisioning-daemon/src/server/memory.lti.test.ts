import { describe, expect, it } from "vitest";
import { InMemoryEnrollmentsRepository } from "./memory";

function makeEnrollment(courseId: number, overrides: Record<string, unknown> = {}) {
  return {
    courseId,
    studentEmail: "student@example.edu",
    studentSisUserId: null,
    weknoraUserId: null,
    ltiBindingPushedAt: null,
    status: "active" as const,
    updatedAt: new Date(0),
    ...overrides,
  };
}

describe("InMemoryEnrollmentsRepository lti binding semantics", () => {
  it("keeps the marker across upserts and resets it when the sis id changes", async () => {
    const repo = new InMemoryEnrollmentsRepository();
    const pushedAt = new Date("2026-01-01T00:00:00Z");
    await repo.upsert(
      makeEnrollment(101, {
        studentSisUserId: "sis-1",
        weknoraUserId: "u1",
        ltiBindingPushedAt: pushedAt,
      }),
    );

    await repo.upsert(makeEnrollment(101, { studentSisUserId: "sis-1", weknoraUserId: "u1" }));
    expect((await repo.listByCourse(101))[0]?.ltiBindingPushedAt).toEqual(pushedAt);

    await repo.upsert(makeEnrollment(101, { studentSisUserId: "sis-1b", weknoraUserId: "u1" }));
    const row = (await repo.listByCourse(101))[0];
    expect(row?.ltiBindingPushedAt).toBeNull();
    expect(row?.studentSisUserId).toBe("sis-1b");
  });

  it("scans pending pushes oldest course first and records completion", async () => {
    const repo = new InMemoryEnrollmentsRepository();
    await repo.upsert(makeEnrollment(102, { studentSisUserId: "sis-2", weknoraUserId: "u2" }));
    await repo.upsert(makeEnrollment(101, { studentSisUserId: "sis-1", weknoraUserId: "u1" }));
    await repo.upsert(makeEnrollment(101, { studentEmail: "b@example.edu" }));
    await repo.upsert(
      makeEnrollment(101, {
        studentEmail: "c@example.edu",
        studentSisUserId: "sis-c",
        status: "left",
      }),
    );
    await repo.upsert(
      makeEnrollment(101, {
        studentEmail: "d@example.edu",
        studentSisUserId: "sis-d",
        weknoraUserId: "u-d",
        ltiBindingPushedAt: new Date("2026-01-01T00:00:00Z"),
      }),
    );

    const pending = await repo.listPendingLtiBindingPushes(10);
    expect(pending.map((row) => [row.courseId, row.studentEmail])).toEqual([
      [101, "student@example.edu"],
      [102, "student@example.edu"],
    ]);

    expect(await repo.listPendingLtiBindingPushes(1)).toHaveLength(1);
    const pushedAt = new Date("2026-02-01T00:00:00Z");
    await repo.markLtiBindingPushed(101, "student@example.edu", pushedAt);
    expect((await repo.listByCourse(101))[0]?.ltiBindingPushedAt).toEqual(pushedAt);
    expect(await repo.listPendingLtiBindingPushes(10)).toHaveLength(1);
  });
});
