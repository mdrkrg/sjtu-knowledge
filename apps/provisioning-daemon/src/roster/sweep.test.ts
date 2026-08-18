import { beforeEach, describe, expect, it } from "vitest";
import { CanvasApiError } from "../canvas.ts";
import {
  makeCourseTeacher,
  makeDeps,
  makeEnrollment,
  makeGrant,
  makeToken,
  type TestDeps,
} from "../test/fakes.ts";
import { runRosterSweep } from "./sweep.ts";

let deps: TestDeps;

/** A fresh environment with one active grant; courses are seeded per test. */
beforeEach(() => {
  deps = makeDeps();
  deps.grants.grants = [activeCourse()];
});

function activeCourse(
  overrides: { courseId?: number; teacherEmail?: string } = {},
): ReturnType<typeof makeGrant> {
  return makeGrant({
    courseId: overrides.courseId ?? 101,
    primaryTeacherEmail: overrides.teacherEmail ?? "teacher@sjtu.edu.cn",
    status: "active",
    tenantId: "t1",
    kbId: "kb1",
    dsId: `ds${overrides.courseId ?? 101}`,
  });
}

/** Seed a healthy course so the sweep proceeds past the health checks. */
function seedCourse(courseId: number, teacherEmail = "teacher@sjtu.edu.cn"): void {
  deps.canvas.courses.set(courseId, { id: courseId, workflowState: "available" });
  deps.canvas.teachers.set(courseId, [{ email: teacherEmail }]);
}

describe("runRosterSweep", () => {
  it("does nothing when there are no active grants", async () => {
    deps.grants.grants = [];
    await runRosterSweep(deps);
    expect(deps.canvas.calls).toEqual([]);
    expect(deps.rosterLog.entries).toEqual([]);
  });

  it("adds new students as viewer members and records their user id", async () => {
    seedCourse(101);
    deps.canvas.enrollmentPages.set(101, [
      {
        items: [{ email: "s1@sjtu.edu.cn" }, { email: "s2@sjtu.edu.cn", sisUserId: "2002" }],
        nextPage: null,
      },
    ]);

    await runRosterSweep(deps);

    const rows = deps.enrollments.rows;
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.studentEmail)).toEqual(["s1@sjtu.edu.cn", "s2@sjtu.edu.cn"]);
    expect(rows.every((row) => row.status === "active")).toBe(true);
    expect(rows.every((row) => row.weknoraUserId !== null)).toBe(true);

    // Students are pre-created and then added to the course tenant as viewers.
    const ensureCalls = deps.weknora.calls.filter((call) => call.op === "ensureUser");
    expect(ensureCalls.map((call) => call.args[0])).toEqual(["s1@sjtu.edu.cn", "s2@sjtu.edu.cn"]);
    const memberCalls = deps.weknora.calls.filter((call) => call.op === "addMember");
    expect(memberCalls).toHaveLength(2);
    expect(
      memberCalls.every(
        (call) => call.args[0] === "t1" && (call.args[1] as { role: string }).role === "viewer",
      ),
    ).toBe(true);

    expect(deps.rosterLog.entries[0].status).toBe("success");
  });

  it("walks every enrollment page before converging", async () => {
    seedCourse(101);
    deps.canvas.enrollmentPages.set(101, [
      {
        items: Array.from({ length: 10 }, (_, i) => ({ email: `s${i}@sjtu.edu.cn` })),
        nextPage: "1",
      },
      {
        items: Array.from({ length: 10 }, (_, i) => ({ email: `s${i + 10}@sjtu.edu.cn` })),
        nextPage: "2",
      },
      {
        items: Array.from({ length: 5 }, (_, i) => ({ email: `s${i + 20}@sjtu.edu.cn` })),
        nextPage: null,
      },
    ]);

    await runRosterSweep(deps);

    expect(deps.canvas.calls.filter((call) => call.op === "listEnrollments")).toHaveLength(3);
    expect(deps.enrollments.rows).toHaveLength(25);
  });

  it("marks departed students left and removes them from the tenant", async () => {
    seedCourse(101);
    deps.enrollments.rows = [
      makeEnrollment({ studentEmail: "s1@sjtu.edu.cn", weknoraUserId: "u1" }),
      makeEnrollment({ studentEmail: "s2@sjtu.edu.cn", weknoraUserId: "u2" }),
    ];
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ email: "s1@sjtu.edu.cn" }], nextPage: null },
    ]);

    await runRosterSweep(deps);

    expect(deps.enrollments.rows.find((row) => row.studentEmail === "s1@sjtu.edu.cn")?.status).toBe(
      "active",
    );
    expect(deps.enrollments.rows.find((row) => row.studentEmail === "s2@sjtu.edu.cn")?.status).toBe(
      "left",
    );
    expect(deps.weknora.calls.filter((call) => call.op === "removeMember")).toEqual([
      { op: "removeMember", args: ["t1", "u2"] },
    ]);
    expect(deps.rosterLog.entries[0].status).toBe("success");
  });

  it("falls back to a member lookup when the stored user id is missing", async () => {
    seedCourse(101);
    deps.enrollments.rows = [
      makeEnrollment({ studentEmail: "s2@sjtu.edu.cn", weknoraUserId: null }),
    ];
    deps.weknora.membersByTenant.set("t1", [
      { userId: "u9", email: "s2@sjtu.edu.cn", role: "viewer" },
    ]);
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ email: "s1@sjtu.edu.cn" }], nextPage: null },
    ]);

    await runRosterSweep(deps);

    expect(deps.weknora.calls.some((call) => call.op === "listMembers")).toBe(true);
    expect(
      deps.weknora.calls.some((call) => call.op === "removeMember" && call.args[1] === "u9"),
    ).toBe(true);
  });

  it("matches students by sis user id when their email is missing", async () => {
    seedCourse(101);
    deps.enrollments.rows = [
      makeEnrollment({ studentEmail: "s2@sjtu.edu.cn", studentSisUserId: "2002" }),
    ];
    deps.canvas.enrollmentPages.set(101, [{ items: [{ sisUserId: "2002" }], nextPage: null }]);

    await runRosterSweep(deps);

    // The remote student without an email is the same person as the local
    // row and keeps the locally stored email.
    expect(deps.enrollments.rows).toHaveLength(1);
    expect(deps.enrollments.rows[0].studentEmail).toBe("s2@sjtu.edu.cn");
    expect(deps.enrollments.rows[0].status).toBe("active");
    expect(deps.weknora.calls.some((call) => call.op === "addMember")).toBe(false);
  });

  it("reports partial when a remote student has no usable identity", async () => {
    seedCourse(101);
    deps.canvas.enrollmentPages.set(101, [{ items: [{}], nextPage: null }]);

    await runRosterSweep(deps);

    expect(deps.enrollments.rows).toHaveLength(0);
    expect(deps.rosterLog.entries[0].status).toBe("partial");
    expect(deps.rosterLog.entries[0].error).toContain("identity");
  });

  it("archives the grant and pauses the datasource when the course is gone", async () => {
    await runRosterSweep(deps);

    expect(deps.grants.grants[0].status).toBe("archived");
    expect(deps.weknora.calls.filter((call) => call.op === "pauseDataSource")).toHaveLength(1);
    expect(deps.rosterLog.entries[0].status).toBe("failed");
    // No roster is pulled for a course that no longer exists.
    expect(deps.canvas.calls.some((call) => call.op === "listEnrollments")).toBe(false);
  });

  it("archives the grant when the course is no longer active", async () => {
    deps.canvas.courses.set(101, { id: 101, workflowState: "completed" });

    await runRosterSweep(deps);

    expect(deps.grants.grants[0].status).toBe("archived");
    expect(deps.weknora.calls.some((call) => call.op === "pauseDataSource")).toBe(true);
  });

  it("reauthorizes the course when the primary teacher leaves", async () => {
    deps.canvas.courses.set(101, { id: 101, workflowState: "available" });
    deps.canvas.teachers.set(101, [{ email: "other@sjtu.edu.cn" }]);

    await runRosterSweep(deps);

    expect(deps.grants.grants[0].status).toBe("reauthorize");
    expect(deps.grants.grants[0].lastSyncError).toContain("teacher");
    expect(deps.rosterLog.entries[0].status).toBe("failed");
  });

  it("fans reauthorization out to every course of the same teacher", async () => {
    deps.grants.grants = [
      activeCourse({ courseId: 101 }),
      activeCourse({ courseId: 202 }),
      activeCourse({ courseId: 303, teacherEmail: "other@sjtu.edu.cn" }),
    ];
    seedCourse(101);
    seedCourse(202);
    seedCourse(303, "other@sjtu.edu.cn");
    deps.canvas.teachers.set(101, [{ email: "replacement@sjtu.edu.cn" }]);

    await runRosterSweep(deps);

    const byCourse = new Map(deps.grants.grants.map((grant) => [grant.courseId, grant.status]));
    expect(byCourse.get(101)).toBe("reauthorize");
    expect(byCourse.get(202)).toBe("reauthorize");
    expect(byCourse.get(303)).toBe("active");
  });

  it("refreshes the token and retries once after a 401", async () => {
    seedCourse(101);
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ email: "s1@sjtu.edu.cn" }], nextPage: null },
    ]);
    deps.canvas.failNext("listEnrollments", new CanvasApiError("Expired access token.", 401));

    await runRosterSweep(deps);

    // One refresh, the fresh token is stored and pushed to WeKnora, and the
    // retried pull converges normally.
    expect(deps.canvas.calls.filter((call) => call.op === "refreshToken")).toHaveLength(1);
    expect(deps.tokens.tokens.get("teacher@sjtu.edu.cn")?.encryptedAccessToken).toBe("new-access");
    expect(deps.weknora.calls.some((call) => call.op === "putCredentials")).toBe(true);
    expect(deps.enrollments.rows).toHaveLength(1);
    expect(deps.rosterLog.entries[0].status).toBe("success");
  });

  it("reauthorizes the course when the token cannot be refreshed", async () => {
    seedCourse(101);
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.failures.set("listEnrollments", new CanvasApiError("Expired access token.", 401));
    deps.canvas.refreshError = new Error("refresh failed");

    await runRosterSweep(deps);

    expect(deps.grants.grants[0].status).toBe("reauthorize");
    expect(deps.grants.grants[0].lastSyncError).toContain("refresh");
    expect(deps.rosterLog.entries[0].status).toBe("failed");
  });

  it("reauthorizes when the retry after a successful refresh is still unauthorized", async () => {
    seedCourse(101);
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.failures.set("listEnrollments", new CanvasApiError("Expired access token.", 401));

    await runRosterSweep(deps);

    expect(deps.canvas.calls.filter((call) => call.op === "refreshToken")).toHaveLength(1);
    expect(deps.grants.grants[0].status).toBe("reauthorize");
  });

  it("refreshes and retries the course health check after a 401", async () => {
    seedCourse(101);
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.failNext("getCourse", new CanvasApiError("Expired access token.", 401));
    deps.canvas.enrollmentPages.set(101, [{ items: [], nextPage: null }]);

    await runRosterSweep(deps);

    // The health check 401 triggers one refresh, then the retry converges.
    expect(deps.canvas.calls.filter((call) => call.op === "refreshToken")).toHaveLength(1);
    expect(deps.grants.grants[0].status).toBe("active");
    expect(deps.rosterLog.entries[0].status).toBe("success");
  });

  it("reauthorizes when the course health check still rejects the refreshed token", async () => {
    seedCourse(101);
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.failures.set("getCourse", new CanvasApiError("Expired access token.", 401));

    await runRosterSweep(deps);

    expect(deps.canvas.calls.filter((call) => call.op === "refreshToken")).toHaveLength(1);
    expect(deps.grants.grants[0].status).toBe("reauthorize");
    expect(deps.grants.grants[0].lastSyncError).toContain("refresh");
    expect(deps.rosterLog.entries[0].status).toBe("failed");
  });

  it("reauthorizes when the token refresh fails during a health check 401", async () => {
    seedCourse(101);
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.failNext("getCourse", new CanvasApiError("Expired access token.", 401));
    deps.canvas.refreshError = new Error("refresh failed");

    await runRosterSweep(deps);

    expect(deps.grants.grants[0].status).toBe("reauthorize");
    expect(deps.grants.grants[0].lastSyncError).toContain("refresh");
    expect(deps.rosterLog.entries[0].status).toBe("failed");
  });

  it("refreshes and retries the teacher health check after a 401", async () => {
    seedCourse(101);
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.failNext("listTeachers", new CanvasApiError("Expired access token.", 401));
    deps.canvas.enrollmentPages.set(101, [{ items: [], nextPage: null }]);

    await runRosterSweep(deps);

    expect(deps.canvas.calls.filter((call) => call.op === "refreshToken")).toHaveLength(1);
    expect(deps.grants.grants[0].status).toBe("active");
    expect(deps.rosterLog.entries[0].status).toBe("success");
  });

  it("ignores a stale sync failure right after a successful refresh", async () => {
    seedCourse(101);
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ email: "s1@sjtu.edu.cn" }], nextPage: null },
    ]);
    deps.canvas.failNext("listEnrollments", new CanvasApiError("Expired access token.", 401));
    // The sync log still reports the credential failure that triggered the
    // refresh; fresh credentials were just pushed, so the course stays active.
    deps.weknora.syncLogs.set("ds101", [
      { status: "failed", errorMessage: "invalid access token" },
    ]);

    await runRosterSweep(deps);

    expect(deps.grants.grants[0].status).toBe("active");
    expect(deps.enrollments.rows).toHaveLength(1);
    expect(deps.rosterLog.entries[0].status).toBe("success");
  });

  it("logs a failed sweep without changing the grant on transient errors", async () => {
    seedCourse(101);
    deps.canvas.failNext("listEnrollments", new Error("network down"));

    await runRosterSweep(deps);

    expect(deps.grants.grants[0].status).toBe("active");
    expect(deps.rosterLog.entries[0].status).toBe("failed");
    expect(deps.rosterLog.entries[0].error).toContain("network down");
  });

  it("adds pending teachers to the tenant as admin members", async () => {
    seedCourse(101);
    deps.courseTeachers.rows = [
      makeCourseTeacher({
        courseId: 101,
        teacherEmail: "co@sjtu.edu.cn",
        role: "admin",
        status: "pending",
      }),
    ];
    deps.canvas.enrollmentPages.set(101, [{ items: [], nextPage: null }]);

    await runRosterSweep(deps);

    // The co-teacher is pre-created and granted admin membership in the
    // course tenant, then the pending row is consumed.
    expect(
      deps.weknora.calls.some(
        (call) => call.op === "ensureUser" && call.args[0] === "co@sjtu.edu.cn",
      ),
    ).toBe(true);
    const memberCalls = deps.weknora.calls.filter((call) => call.op === "addMember");
    expect(memberCalls.map((call) => call.args[1])).toContainEqual({
      email: "co@sjtu.edu.cn",
      role: "admin",
    });
    expect(deps.courseTeachers.rows[0].status).toBe("active");
    expect(deps.rosterLog.entries[0].status).toBe("success");
  });

  it("enqueues failed teacher member additions and reports partial", async () => {
    seedCourse(101);
    deps.courseTeachers.rows = [
      makeCourseTeacher({
        courseId: 101,
        teacherEmail: "co@sjtu.edu.cn",
        role: "admin",
        status: "pending",
      }),
    ];
    deps.weknora.failures.set("addMember", new Error("boom"));
    deps.canvas.enrollmentPages.set(101, [{ items: [], nextPage: null }]);

    await runRosterSweep(deps);

    // The failed addition is enqueued for replay through the pipeline and the
    // teacher row stays pending so the retry picks it up again.
    expect(deps.dlq.entries).toHaveLength(1);
    expect(deps.dlq.entries[0]).toMatchObject({
      operation: "add_teacher_member",
      payload: { courseId: 101, teacherEmail: "co@sjtu.edu.cn" },
      error: "boom",
    });
    expect(deps.courseTeachers.rows[0].status).toBe("pending");
    expect(deps.rosterLog.entries[0].status).toBe("partial");
  });

  it("enqueues member operations that fail and reports partial", async () => {
    seedCourse(101);
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ email: "s1@sjtu.edu.cn" }], nextPage: null },
    ]);
    deps.weknora.failures.set("addMember", new Error("boom"));

    await runRosterSweep(deps);

    expect(deps.dlq.entries).toHaveLength(1);
    expect(deps.dlq.entries[0]).toMatchObject({
      operation: "add_member",
      payload: { courseId: 101, email: "s1@sjtu.edu.cn" },
      error: "boom",
    });
    expect(deps.rosterLog.entries[0].status).toBe("partial");
  });

  it("reauthorizes the course when the datasource sync reports credential failure", async () => {
    deps.grants.grants = [activeCourse(), activeCourse({ courseId: 202 })];
    seedCourse(101);
    seedCourse(202);
    deps.weknora.syncLogs.set("ds101", [
      { status: "failed", errorMessage: "invalid access token" },
    ]);

    await runRosterSweep(deps);

    // A credential failure in the latest sync run marks the course and every
    // other active course of the same teacher for reauthorization.
    const byCourse = new Map(deps.grants.grants.map((grant) => [grant.courseId, grant.status]));
    expect(byCourse.get(101)).toBe("reauthorize");
    expect(byCourse.get(202)).toBe("reauthorize");
    expect(deps.rosterLog.entries[0].status).toBe("failed");
  });

  it("ignores sync failures that are not credential related", async () => {
    seedCourse(101);
    deps.weknora.syncLogs.set("ds101", [
      { status: "failed", errorMessage: "connector error: timeout" },
    ]);

    await runRosterSweep(deps);

    expect(deps.grants.grants[0].status).toBe("active");
    expect(deps.rosterLog.entries[0].status).toBe("success");
  });

  it("enqueues failed member removals and reports partial", async () => {
    seedCourse(101);
    deps.enrollments.rows = [
      makeEnrollment({ studentEmail: "s2@sjtu.edu.cn", weknoraUserId: "u2" }),
    ];
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ email: "s1@sjtu.edu.cn" }], nextPage: null },
    ]);
    deps.weknora.failures.set("removeMember", new Error("boom"));

    await runRosterSweep(deps);

    expect(deps.dlq.entries).toHaveLength(1);
    expect(deps.dlq.entries[0]).toMatchObject({
      operation: "remove_member",
      payload: { courseId: 101, email: "s2@sjtu.edu.cn" },
      error: "boom",
    });
    expect(deps.rosterLog.entries[0].status).toBe("partial");
  });

  it("continues sweeping the other courses when one course fails", async () => {
    deps.grants.grants = [activeCourse({ courseId: 101 }), activeCourse({ courseId: 202 })];
    seedCourse(101);
    seedCourse(202);
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ email: "s1@sjtu.edu.cn" }], nextPage: null },
    ]);
    deps.canvas.enrollmentPages.set(202, [
      { items: [{ email: "s2@sjtu.edu.cn" }], nextPage: null },
    ]);
    deps.canvas.failNext("listEnrollments", new Error("network down"));

    await runRosterSweep(deps);

    // Course 101 lost its first pull to the transient error, course 202
    // converged normally.
    expect(deps.enrollments.rows.map((row) => row.studentEmail)).toEqual(["s2@sjtu.edu.cn"]);
    expect(deps.rosterLog.entries.map((entry) => entry.status).sort()).toEqual([
      "failed",
      "success",
    ]);
  });
});
