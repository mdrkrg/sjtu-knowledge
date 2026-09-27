import { beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasApiError } from "../canvas.ts";
import {
  makeActiveGrant,
  makeCourseTeacher,
  makeDeps,
  makeDlqEntry,
  makeEnrollment,
  makeToken,
  type TestDeps,
} from "../test/fakes.ts";
import { ensureStudentActive, runRosterSweep, sweepCourse } from "./sweep.ts";

let deps: TestDeps;

/** A fresh environment with one active grant; courses are seeded per test. */
beforeEach(() => {
  deps = makeDeps();
  deps.grants.grants = [makeActiveGrant()];
  deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
});

/** Seed a healthy course so the sweep proceeds past the health checks. */
function seedCourse(courseId: number, teacherEmail = "teacher@sjtu.edu.cn"): void {
  deps.canvas.courses.set(courseId, { id: courseId, workflowState: "available" });
  deps.canvas.teachers.set(courseId, [{ email: teacherEmail }]);
}

/** The canvas calls that carry the teacher's token and can return 401. */
const CANVAS_OPS = [
  ["enrollments pull", "listEnrollments"],
  ["course health check", "getCourse"],
  ["teacher health check", "listTeachers"],
] as const;

describe("runRosterSweep", () => {
  it("does nothing when there are no active grants", async () => {
    deps.grants.grants = [];
    await runRosterSweep(deps);
    expect(deps.canvas.calls).toEqual([]);
    expect(deps.rosterLog.entries).toEqual([]);
  });

  it("uses each teacher's own token when two courses sweep concurrently", async () => {
    deps.grants.grants = [
      makeActiveGrant({ courseId: 101, activeSyncTeacherEmail: "a@sjtu.edu.cn" }),
      makeActiveGrant({ courseId: 202, activeSyncTeacherEmail: "b@sjtu.edu.cn" }),
    ];
    deps.tokens.tokens.set(
      "a@sjtu.edu.cn",
      makeToken({ teacherEmail: "a@sjtu.edu.cn", encryptedAccessToken: "token-a" }),
    );
    deps.tokens.tokens.set(
      "b@sjtu.edu.cn",
      makeToken({ teacherEmail: "b@sjtu.edu.cn", encryptedAccessToken: "token-b" }),
    );
    for (const [courseId, email] of [
      [101, "a@sjtu.edu.cn"],
      [202, "b@sjtu.edu.cn"],
    ] as const) {
      deps.canvas.courses.set(courseId, { id: courseId, workflowState: "available" });
      deps.canvas.teachers.set(courseId, [{ email }]);
      deps.canvas.enrollmentPages.set(courseId, [{ items: [], nextPage: null }]);
    }

    await Promise.all([
      sweepCourse(deps, deps.grants.grants[0]),
      sweepCourse(deps, deps.grants.grants[1]),
    ]);

    const tokensByCourse = new Map(
      deps.canvas.calls
        .filter((call) => call.op === "getCourse")
        .map((call) => [call.args[0] as number, call.args[1] as string]),
    );
    expect(tokensByCourse.get(101)).toBe("token-a");
    expect(tokensByCourse.get(202)).toBe("token-b");
  });

  it("authenticates the first canvas read with the stored teacher token", async () => {
    seedCourse(101);
    deps.canvas.enrollmentPages.set(101, [{ items: [], nextPage: null }]);

    await runRosterSweep(deps);

    const firstRead = deps.canvas.calls.find((call) => call.op === "getCourse");
    expect(firstRead?.args[1]).toBe("access");
    // A still-valid stored token must not trigger an OAuth refresh.
    expect(deps.canvas.calls.filter((call) => call.op === "refreshToken")).toHaveLength(0);
  });

  it("recaptures the lti context id during the sweep", async () => {
    deps.canvas.courses.set(101, {
      id: 101,
      workflowState: "available",
      ltiContextId: "ctx-101",
    });
    deps.canvas.teachers.set(101, [{ email: "teacher@sjtu.edu.cn" }]);
    deps.canvas.enrollmentPages.set(101, [{ items: [], nextPage: null }]);

    await runRosterSweep(deps);
    expect(deps.grants.grants[0]?.ltiContextId).toBe("ctx-101");

    // A corrected value from Canvas converges on the next sweep.
    deps.canvas.courses.set(101, {
      id: 101,
      workflowState: "available",
      ltiContextId: "ctx-101b",
    });
    await runRosterSweep(deps);
    expect(deps.grants.grants[0]?.ltiContextId).toBe("ctx-101b");
  });

  it("reauthorizes when no token is stored for the primary teacher", async () => {
    seedCourse(101);
    deps.tokens.tokens.clear();

    await runRosterSweep(deps);

    expect(deps.grants.grants[0].status).toBe("reauthorize");
    expect(deps.grants.grants[0].lastSyncError).toContain("no token");
    expect(deps.rosterLog.entries[0].status).toBe("failed");
  });

  it("adds new students as viewer members and records their user id", async () => {
    seedCourse(101);
    deps.canvas.enrollmentPages.set(101, [
      {
        items: [
          { email: "s1@sjtu.edu.cn", sisUserId: "2001" },
          { email: "s2@sjtu.edu.cn", sisUserId: "2002" },
        ],
        nextPage: null,
      },
    ]);

    await runRosterSweep(deps);

    const rows = deps.enrollments.rows;
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.studentSisUserId)).toEqual(["2001", "2002"]);
    expect(rows.map((row) => row.studentEmail)).toEqual(["s1@sjtu.edu.cn", "s2@sjtu.edu.cn"]);
    expect(rows.every((row) => row.status === "active")).toBe(true);
    expect(rows.every((row) => row.weknoraUserId !== null)).toBe(true);

    // Students are pre-created under their deterministic account identity
    // (synthetic email, username = sis id) and then added to the course
    // tenant as viewers.
    const ensureCalls = deps.weknora.calls.filter((call) => call.op === "ensureUser");
    expect(ensureCalls.map((call) => call.args)).toEqual([
      ["2001@users.lti.invalid", "2001"],
      ["2002@users.lti.invalid", "2002"],
    ]);
    const memberCalls = deps.weknora.calls.filter((call) => call.op === "addMember");
    expect(memberCalls).toHaveLength(2);
    expect(
      memberCalls.every(
        (call) => call.args[0] === "t1" && (call.args[1] as { role: string }).role === "viewer",
      ),
    ).toBe(true);
    expect(memberCalls.map((call) => (call.args[1] as { email: string }).email)).toEqual([
      "2001@users.lti.invalid",
      "2002@users.lti.invalid",
    ]);

    expect(deps.rosterLog.entries[0].status).toBe("success");
  });

  it("ignores teacher enrollments when converging the roster", async () => {
    seedCourse(101);
    deps.canvas.enrollmentPages.set(101, [
      {
        items: [
          { email: "teacher@sjtu.edu.cn", type: "TeacherEnrollment" },
          { email: "s1@sjtu.edu.cn", sisUserId: "2001", type: "StudentEnrollment" },
        ],
        nextPage: null,
      },
    ]);

    await runRosterSweep(deps);

    const memberCalls = deps.weknora.calls.filter((call) => call.op === "addMember");
    expect(memberCalls.map((call) => call.args[1])).toEqual([
      { email: "2001@users.lti.invalid", role: "viewer" },
    ]);
    expect(deps.enrollments.rows.map((row) => row.studentSisUserId)).toEqual(["2001"]);
    expect(deps.rosterLog.entries[0].status).toBe("success");
  });

  it("walks every enrollment page before converging", async () => {
    seedCourse(101);
    deps.canvas.enrollmentPages.set(101, [
      {
        items: Array.from({ length: 10 }, (_, i) => ({ sisUserId: String(100 + i) })),
        nextPage: "1",
      },
      {
        items: Array.from({ length: 10 }, (_, i) => ({ sisUserId: String(110 + i) })),
        nextPage: "2",
      },
      {
        items: Array.from({ length: 5 }, (_, i) => ({ sisUserId: String(120 + i) })),
        nextPage: null,
      },
    ]);

    await runRosterSweep(deps);

    expect(deps.canvas.calls.filter((call) => call.op === "listEnrollments")).toHaveLength(3);
    expect(deps.enrollments.rows).toHaveLength(25);
  });

  it("fails the sweep when pagination never terminates", async () => {
    seedCourse(101);
    // The next-page token points back at the same page forever.
    deps.canvas.enrollmentPages.set(101, [{ items: [], nextPage: "0" }]);

    await runRosterSweep(deps);

    expect(deps.grants.grants[0].status).toBe("active");
    expect(deps.rosterLog.entries[0].status).toBe("failed");
    expect(deps.rosterLog.entries[0].error).toContain("pagination exceeded");
  });

  it("marks departed students left and removes them from the tenant", async () => {
    seedCourse(101);
    deps.enrollments.rows = [
      makeEnrollment({
        studentSisUserId: "2001",
        studentEmail: "s1@sjtu.edu.cn",
        weknoraUserId: "u1",
      }),
      makeEnrollment({
        studentSisUserId: "2002",
        studentEmail: "s2@sjtu.edu.cn",
        weknoraUserId: "u2",
      }),
    ];
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ sisUserId: "2001", email: "s1@sjtu.edu.cn" }], nextPage: null },
    ]);

    await runRosterSweep(deps);

    expect(deps.enrollments.rows.find((row) => row.studentSisUserId === "2001")?.status).toBe(
      "active",
    );
    expect(deps.enrollments.rows.find((row) => row.studentSisUserId === "2002")?.status).toBe(
      "left",
    );
    expect(deps.weknora.calls.filter((call) => call.op === "removeMember")).toEqual([
      { op: "removeMember", args: ["t1", "u2"] },
    ]);
    expect(deps.rosterLog.entries[0].status).toBe("success");
  });

  it("reads the local roster once per sweep for joins and departures", async () => {
    seedCourse(101);
    deps.enrollments.rows = [
      makeEnrollment({
        studentSisUserId: "2002",
        studentEmail: "s2@sjtu.edu.cn",
        weknoraUserId: "u2",
      }),
    ];
    deps.canvas.enrollmentPages.set(101, [
      {
        items: [
          { sisUserId: "2001", email: "s1@sjtu.edu.cn" },
          { sisUserId: "2003", email: "s3@sjtu.edu.cn" },
        ],
        nextPage: null,
      },
    ]);
    const listByCourse = vi.spyOn(deps.enrollments, "listByCourse");

    await runRosterSweep(deps);

    expect(listByCourse).toHaveBeenCalledTimes(1);
    expect(deps.enrollments.rows.map((row) => [row.studentSisUserId, row.status]).sort()).toEqual([
      ["2001", "active"],
      ["2002", "left"],
      ["2003", "active"],
    ]);
  });

  it("keeps a departed student's email when they re-enroll", async () => {
    seedCourse(101);
    deps.enrollments.rows = [
      makeEnrollment({
        studentSisUserId: "2001",
        studentEmail: "old@sjtu.edu.cn",
        weknoraUserId: "u1",
        status: "left",
      }),
    ];
    deps.canvas.enrollmentPages.set(101, [{ items: [{ sisUserId: "2001" }], nextPage: null }]);

    await runRosterSweep(deps);

    expect(deps.enrollments.rows).toHaveLength(1);
    expect(deps.enrollments.rows[0].status).toBe("active");
    expect(deps.enrollments.rows[0].studentEmail).toBe("old@sjtu.edu.cn");
  });

  it("keeps the single-entry lookup for callers without a roster snapshot", async () => {
    const listByCourse = vi.spyOn(deps.enrollments, "listByCourse");

    await ensureStudentActive(deps, deps.grants.grants[0], "2001", "s1@sjtu.edu.cn");

    expect(listByCourse).toHaveBeenCalledTimes(1);
    expect(deps.enrollments.rows[0].studentSisUserId).toBe("2001");
  });

  it("falls back to a member lookup when the stored user id is missing", async () => {
    seedCourse(101);
    deps.enrollments.rows = [
      makeEnrollment({ studentSisUserId: "2002", studentEmail: null, weknoraUserId: null }),
    ];
    deps.weknora.membersByTenant.set("t1", [
      { userId: "u9", email: "2002@users.lti.invalid", role: "viewer" },
    ]);
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ sisUserId: "2001", email: "s1@sjtu.edu.cn" }], nextPage: null },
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
    expect(deps.rosterLog.entries[0].error).toContain("sis user id");
  });

  it("fails closed when a student row has an email but no sis user id", async () => {
    seedCourse(101);
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ email: "s1@sjtu.edu.cn" }], nextPage: null },
    ]);

    await runRosterSweep(deps);

    // The email is display-only and cannot identify a WeKnora account, so an
    // enrollment without a sis id is neither matched nor enrolled.
    expect(deps.enrollments.rows).toHaveLength(0);
    expect(deps.weknora.calls.some((call) => call.op === "ensureUser")).toBe(false);
    expect(deps.rosterLog.entries[0].status).toBe("partial");
    expect(deps.rosterLog.entries[0].error).toContain("sis user id");
  });

  it("skips removals when every remote student row lacks a sis user id", async () => {
    seedCourse(101);
    deps.enrollments.rows = [
      makeEnrollment({ studentSisUserId: "2001", studentEmail: "s1@sjtu.edu.cn" }),
    ];
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ email: "s1@sjtu.edu.cn" }, { email: "s2@sjtu.edu.cn" }], nextPage: null },
    ]);

    await runRosterSweep(deps);

    // Zero identifiable student rows is a data-quality fault (read_sis off,
    // SIS gap), not roster truth: removals are deferred so memberships
    // survive until Canvas supplies the ids again.
    expect(deps.enrollments.rows[0]?.status).toBe("active");
    expect(deps.weknora.calls.some((call) => call.op === "removeMember")).toBe(false);
    expect(deps.rosterLog.entries[0].status).toBe("partial");
    expect(deps.rosterLog.entries[0].error).toContain(
      "all 2 remote student rows lack sis user ids; removals deferred",
    );
  });

  it("still removes departed students when the roster also has identifiable rows", async () => {
    seedCourse(101);
    deps.enrollments.rows = [
      makeEnrollment({ studentSisUserId: "2001", studentEmail: "s1@sjtu.edu.cn" }),
      makeEnrollment({
        studentSisUserId: "2002",
        studentEmail: "s2@sjtu.edu.cn",
        weknoraUserId: "u2",
      }),
    ];
    deps.canvas.enrollmentPages.set(101, [
      {
        items: [{ sisUserId: "2001", email: "s1@sjtu.edu.cn" }, { email: "s3@sjtu.edu.cn" }],
        nextPage: null,
      },
    ]);

    await runRosterSweep(deps);

    // Partial identifiability converges removals normally: 2001 stays, 2002
    // is removed as departed, the unidentifiable row only fails to enroll.
    expect(deps.enrollments.rows.find((row) => row.studentSisUserId === "2001")?.status).toBe(
      "active",
    );
    expect(deps.enrollments.rows.find((row) => row.studentSisUserId === "2002")?.status).toBe(
      "left",
    );
    expect(deps.weknora.calls.filter((call) => call.op === "removeMember")).toEqual([
      { op: "removeMember", args: ["t1", "u2"] },
    ]);
    expect(deps.rosterLog.entries[0].status).toBe("partial");
  });

  it("archives the grant, pauses the datasource, and clears credentials when the course is gone", async () => {
    await runRosterSweep(deps);

    expect(deps.grants.grants[0].status).toBe("archived");
    const ops = deps.weknora.calls.map((call) => call.op);
    expect(ops.filter((op) => op === "pauseDataSource")).toHaveLength(1);
    expect(ops.indexOf("clearCredentials")).toBeGreaterThan(ops.indexOf("pauseDataSource"));
    expect(deps.weknora.calls.find((call) => call.op === "clearCredentials")?.args).toEqual([
      "t1",
      "ds101",
    ]);
    expect(deps.rosterLog.entries[0].status).toBe("failed");
    // No roster is pulled for a course that no longer exists.
    expect(deps.canvas.calls.some((call) => call.op === "listEnrollments")).toBe(false);
  });

  it("archives the grant when the course is no longer active", async () => {
    deps.canvas.courses.set(101, { id: 101, workflowState: "completed" });

    await runRosterSweep(deps);

    expect(deps.grants.grants[0].status).toBe("archived");
    expect(deps.weknora.calls.some((call) => call.op === "pauseDataSource")).toBe(true);
    expect(deps.weknora.calls.some((call) => call.op === "clearCredentials")).toBe(true);
  });

  it("keeps the grant active when clearing credentials fails so the archive retries", async () => {
    deps.weknora.failNext("clearCredentials", new Error("wipe rejected"));

    await runRosterSweep(deps);

    expect(deps.grants.grants[0].status).toBe("active");
    expect(deps.rosterLog.entries[0].status).toBe("failed");
    expect(deps.rosterLog.entries[0].error).toContain("wipe rejected");
    // The pause landed, but the incomplete archive must not be recorded.
    expect(deps.weknora.calls.some((call) => call.op === "pauseDataSource")).toBe(true);
  });

  it("keeps the course active while it is unpublished", async () => {
    deps.canvas.courses.set(101, { id: 101, workflowState: "unpublished" });
    deps.canvas.teachers.set(101, [{ email: "teacher@sjtu.edu.cn" }]);
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ sisUserId: "2001", email: "s1@sjtu.edu.cn" }], nextPage: null },
    ]);

    await runRosterSweep(deps);

    // Unpublished is a transient pre-live state: the grant stays active, the
    // datasource keeps running, and the roster still converges so nothing is
    // needed when the course is finally published.
    expect(deps.grants.grants[0].status).toBe("active");
    expect(deps.weknora.calls.some((call) => call.op === "pauseDataSource")).toBe(false);
    expect(deps.enrollments.rows.map((row) => row.studentSisUserId)).toEqual(["2001"]);
    expect(deps.rosterLog.entries[0].status).toBe("success");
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
      makeActiveGrant({ courseId: 101 }),
      makeActiveGrant({ courseId: 202 }),
      makeActiveGrant({ courseId: 303, activeSyncTeacherEmail: "other@sjtu.edu.cn" }),
    ];
    deps.tokens.tokens.set("other@sjtu.edu.cn", makeToken({ teacherEmail: "other@sjtu.edu.cn" }));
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

  it.each(CANVAS_OPS)("refreshes and retries the %s after a 401", async (_label, op) => {
    seedCourse(101);
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    if (op === "listEnrollments") {
      deps.canvas.enrollmentPages.set(101, [
        { items: [{ sisUserId: "2001", email: "s1@sjtu.edu.cn" }], nextPage: null },
      ]);
    }
    deps.canvas.failNext(op, new CanvasApiError("Expired access token.", 401));

    await runRosterSweep(deps);

    // One refresh, then the retried call converges normally.
    expect(deps.canvas.calls.filter((call) => call.op === "refreshToken")).toHaveLength(1);
    expect(deps.grants.grants[0].status).toBe("active");
    expect(deps.rosterLog.entries[0].status).toBe("success");
    if (op === "listEnrollments") {
      expect(deps.enrollments.rows).toHaveLength(1);
    }
  });

  it("reauthorizes the course when the token cannot be refreshed", async () => {
    seedCourse(101);
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.failNext("getCourse", new CanvasApiError("Expired access token.", 401));
    deps.canvas.refreshError = new Error("refresh failed");

    await runRosterSweep(deps);

    expect(deps.grants.grants[0].status).toBe("reauthorize");
    expect(deps.grants.grants[0].lastSyncError).toContain("refresh");
    expect(deps.rosterLog.entries[0].status).toBe("failed");
  });

  it("reauthorizes the course when a canvas read is forbidden", async () => {
    seedCourse(101);
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.failures.set(
      "getCourse",
      new CanvasApiError("Insufficient scopes on access token.", 403),
    );

    await runRosterSweep(deps);

    // A 403 is a scope failure a refresh cannot fix, so no refresh is tried
    // and the teacher is sent to re-authorize with the corrected scope set.
    expect(deps.canvas.calls.filter((call) => call.op === "refreshToken")).toHaveLength(0);
    expect(deps.grants.grants[0].status).toBe("reauthorize");
    expect(deps.grants.grants[0].lastSyncError).toContain("forbidden");
  });

  it("retires superseded membership entries once the roster converges", async () => {
    seedCourse(101);
    deps.canvas.enrollmentPages.set(101, [{ items: [], nextPage: null }]);
    deps.dlq.entries = [
      makeDlqEntry({
        id: 1,
        operation: "add_member",
        payload: { courseId: 101, sisUserId: "2001" },
        createdAt: new Date(0),
      }),
      makeDlqEntry({
        id: 2,
        operation: "remove_member",
        payload: { courseId: 101, sisUserId: "2002" },
        createdAt: new Date(0),
      }),
      makeDlqEntry({ id: 3, operation: "trigger_sync", createdAt: new Date(0) }),
    ];

    await runRosterSweep(deps);

    // The roster just read is authoritative, so the queued membership
    // operations are superseded and must not replay; other operations stay.
    expect(deps.dlq.entries.map((entry) => entry.id)).toEqual([3]);
    expect(deps.enrollments.rows).toHaveLength(0);
  });

  it("keeps membership entries when the roster is not authoritative", async () => {
    seedCourse(101);
    deps.enrollments.rows = [
      makeEnrollment({ studentSisUserId: "2001", weknoraUserId: "u1", status: "active" }),
    ];
    // Every remote student row lacks a sis user id: a data-quality fault, not
    // evidence that the student left.
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ email: "s1@sjtu.edu.cn" }], nextPage: null },
    ]);
    deps.dlq.entries = [
      makeDlqEntry({
        id: 1,
        operation: "remove_member",
        payload: { courseId: 101, sisUserId: "2001" },
        createdAt: new Date(0),
      }),
    ];

    await runRosterSweep(deps);

    // The queued removal must survive the fail-closed sweep so it can converge
    // against a later healthy roster instead of being discarded.
    expect(deps.dlq.entries.map((entry) => entry.id)).toEqual([1]);
    expect(deps.enrollments.rows[0]?.status).toBe("active");
    expect(deps.weknora.calls.some((call) => call.op === "removeMember")).toBe(false);
  });

  it("reauthorizes the course when the retry after a refresh is still unauthorized", async () => {
    seedCourse(101);
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.failures.set("getCourse", new CanvasApiError("Expired access token.", 401));

    await runRosterSweep(deps);

    expect(deps.canvas.calls.filter((call) => call.op === "refreshToken")).toHaveLength(1);
    expect(deps.grants.grants[0].status).toBe("reauthorize");
  });

  it("ignores a stale sync failure right after a successful refresh", async () => {
    seedCourse(101);
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ sisUserId: "2001", email: "s1@sjtu.edu.cn" }], nextPage: null },
    ]);
    deps.canvas.failNext("listEnrollments", new CanvasApiError("Expired access token.", 401));
    // The sync log still reports the credential failure that triggered the
    // refresh; fresh credentials were just pushed, so the course stays active.
    deps.weknora.syncLogs.set("ds101", [
      {
        status: "failed",
        errorMessage: "invalid access token",
        startedAt: new Date(0),
        finishedAt: new Date(1),
      },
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
    deps.canvas.teachers.set(101, [
      { email: "teacher@sjtu.edu.cn" },
      { email: "co@sjtu.edu.cn", sisUserId: "9001" },
    ]);
    deps.courseTeachers.rows = [
      makeCourseTeacher({
        courseId: 101,
        teacherEmail: "co@sjtu.edu.cn",

        status: "pending",
      }),
    ];
    deps.canvas.enrollmentPages.set(101, [{ items: [], nextPage: null }]);

    await runRosterSweep(deps);

    // The co-teacher is pre-created under the deterministic account identity
    // from the Canvas teacher list and granted admin membership in the
    // course tenant, then the pending row is consumed.
    expect(
      deps.weknora.calls.some(
        (call) =>
          call.op === "ensureUser" &&
          call.args[0] === "9001@users.lti.invalid" &&
          call.args[1] === "9001",
      ),
    ).toBe(true);
    const memberCalls = deps.weknora.calls.filter((call) => call.op === "addMember");
    expect(memberCalls.map((call) => call.args[1])).toContainEqual({
      email: "9001@users.lti.invalid",
      role: "admin",
    });
    expect(deps.courseTeachers.rows[0].status).toBe("active");
    expect(deps.rosterLog.entries[0].status).toBe("success");
  });

  it("defers teachers without a sis user id without enqueueing the DLQ", async () => {
    seedCourse(101);
    deps.canvas.teachers.set(101, [{ email: "teacher@sjtu.edu.cn" }, { email: "co@sjtu.edu.cn" }]);
    deps.courseTeachers.rows = [
      makeCourseTeacher({
        courseId: 101,
        teacherEmail: "co@sjtu.edu.cn",

        status: "pending",
      }),
    ];
    deps.canvas.enrollmentPages.set(101, [{ items: [], nextPage: null }]);

    await runRosterSweep(deps);

    // Without the identity key the membership cannot be keyed and replay
    // cannot succeed either, so the deferral only logs; the next sweep
    // retries the Canvas teacher list instead of a DLQ entry.
    expect(deps.dlq.entries).toHaveLength(0);
    expect(deps.weknora.calls.some((call) => call.op === "ensureUser")).toBe(false);
    expect(deps.courseTeachers.rows[0].status).toBe("pending");
    expect(deps.rosterLog.entries[0].status).toBe("partial");
    expect(deps.rosterLog.entries[0].error).toContain(
      "teacher co@sjtu.edu.cn has no sis user id in Canvas; membership deferred",
    );
  });

  it("backfills the grant sis id for an active course without pending teachers", async () => {
    seedCourse(101);
    deps.grants.grants = [makeActiveGrant({ activeSyncTeacherSisUserId: null })];
    deps.canvas.teachers.set(101, [{ email: "teacher@sjtu.edu.cn", sisUserId: "9001" }]);
    deps.canvas.enrollmentPages.set(101, [{ items: [], nextPage: null }]);

    await runRosterSweep(deps);

    // Consent-time capture left the column null; the sweep resolves the
    // identity from the Canvas teacher list even though no teacher row needed
    // convergence, so replays and later sis-keyed checks find it.
    expect(deps.grants.grants[0].activeSyncTeacherSisUserId).toBe("9001");
    expect(deps.rosterLog.entries[0].status).toBe("success");
  });

  it("skips the grant sis backfill when the grant already carries an id", async () => {
    seedCourse(101);
    deps.canvas.teachers.set(101, [{ email: "teacher@sjtu.edu.cn", sisUserId: "9001" }]);
    deps.canvas.enrollmentPages.set(101, [{ items: [], nextPage: null }]);
    const backfill = vi.spyOn(deps.grants, "backfillActiveSyncTeacherSisUserId");

    await runRosterSweep(deps);

    // makeActiveGrant seeds "1001"; the sweep returns before the write, so a
    // stale sweep snapshot cannot even race the consent capture.
    expect(backfill).not.toHaveBeenCalled();
    expect(deps.grants.grants[0].activeSyncTeacherSisUserId).toBe("1001");
  });

  it("records a partial sweep when the grant sis backfill fails", async () => {
    seedCourse(101);
    deps.grants.grants = [makeActiveGrant({ activeSyncTeacherSisUserId: null })];
    deps.canvas.teachers.set(101, [{ email: "teacher@sjtu.edu.cn", sisUserId: "9001" }]);
    deps.canvas.enrollmentPages.set(101, [{ items: [], nextPage: null }]);
    vi.spyOn(deps.grants, "backfillActiveSyncTeacherSisUserId").mockRejectedValue(
      new Error("db down"),
    );

    await runRosterSweep(deps);

    expect(deps.rosterLog.entries[0].status).toBe("partial");
    expect(deps.rosterLog.entries[0].error).toContain("grant sis backfill failed: db down");
  });

  it("enqueues failed teacher member additions and reports partial", async () => {
    seedCourse(101);
    deps.canvas.teachers.set(101, [
      { email: "teacher@sjtu.edu.cn" },
      { email: "co@sjtu.edu.cn", sisUserId: "9001" },
    ]);
    deps.courseTeachers.rows = [
      makeCourseTeacher({
        courseId: 101,
        teacherEmail: "co@sjtu.edu.cn",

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

  it("logs teacher member failures when a reauthorization cuts the run short", async () => {
    seedCourse(101);
    deps.canvas.teachers.set(101, [
      { email: "teacher@sjtu.edu.cn" },
      { email: "co@sjtu.edu.cn", sisUserId: "9001" },
    ]);
    deps.courseTeachers.rows = [
      makeCourseTeacher({
        courseId: 101,
        teacherEmail: "co@sjtu.edu.cn",

        status: "pending",
      }),
    ];
    deps.weknora.failures.set("addMember", new Error("boom"));
    deps.canvas.enrollmentPages.set(101, [{ items: [], nextPage: null }]);
    deps.canvas.failNext("listEnrollments", new CanvasApiError("Expired access token.", 401));
    deps.canvas.refreshError = new Error("refresh failed");

    await runRosterSweep(deps);

    // The reauthorize reason and the teacher member failure are both logged;
    // the failed addition is still enqueued for replay.
    const errors = deps.rosterLog.entries.map((entry) => entry.error);
    expect(errors.some((error) => error?.includes("refresh"))).toBe(true);
    expect(errors.some((error) => error?.includes("boom"))).toBe(true);
    expect(deps.dlq.entries).toHaveLength(1);
  });

  it("enqueues member operations that fail and reports partial", async () => {
    seedCourse(101);
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ sisUserId: "2001", email: "s1@sjtu.edu.cn" }], nextPage: null },
    ]);
    deps.weknora.failures.set("addMember", new Error("boom"));

    await runRosterSweep(deps);

    expect(deps.dlq.entries).toHaveLength(1);
    expect(deps.dlq.entries[0]).toMatchObject({
      operation: "add_member",
      payload: { courseId: 101, sisUserId: "2001", email: "s1@sjtu.edu.cn" },
      error: "boom",
    });
    expect(deps.rosterLog.entries[0].status).toBe("partial");
  });

  it("reauthorizes the course when the datasource sync reports credential failure", async () => {
    deps.grants.grants = [makeActiveGrant(), makeActiveGrant({ courseId: 202 })];
    seedCourse(101);
    seedCourse(202);
    deps.weknora.syncLogs.set("ds101", [
      {
        status: "failed",
        errorMessage: "invalid access token",
        startedAt: new Date(0),
        finishedAt: new Date(1),
      },
    ]);

    await runRosterSweep(deps);

    // A credential failure in the latest sync run marks the course and every
    // other active course of the same teacher for reauthorization.
    const byCourse = new Map(deps.grants.grants.map((grant) => [grant.courseId, grant.status]));
    expect(byCourse.get(101)).toBe("reauthorize");
    expect(byCourse.get(202)).toBe("reauthorize");
    expect(deps.rosterLog.entries[0].status).toBe("failed");
  });

  it("ignores a stale sync failure when an earlier health check refreshed the credential", async () => {
    seedCourse(101);
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.enrollmentPages.set(101, [{ items: [], nextPage: null }]);
    // The first Canvas read refreshes the token; the roster pull that follows
    // uses the fresh token without refreshing again.
    deps.canvas.failNext("getCourse", new CanvasApiError("Expired access token.", 401));
    deps.weknora.syncLogs.set("ds101", [
      {
        status: "failed",
        errorMessage: "invalid access token",
        startedAt: new Date(0),
        finishedAt: new Date(1),
      },
    ]);

    await runRosterSweep(deps);

    expect(deps.canvas.calls.filter((call) => call.op === "refreshToken")).toHaveLength(1);
    expect(deps.grants.grants[0].status).toBe("active");
  });

  it("ignores a stale sync failure while a credential push is still owed", async () => {
    seedCourse(101);
    deps.grants.grants = [makeActiveGrant({ credentialPushNextRetryAt: new Date(0) })];
    deps.canvas.enrollmentPages.set(101, [{ items: [], nextPage: null }]);
    deps.weknora.syncLogs.set("ds101", [
      {
        status: "failed",
        errorMessage: "invalid access token",
        startedAt: new Date(0),
        finishedAt: new Date(1),
      },
    ]);

    await runRosterSweep(deps);

    expect(deps.grants.grants[0].status).toBe("active");
  });

  it("ignores sync failures that are not credential related", async () => {
    seedCourse(101);
    deps.weknora.syncLogs.set("ds101", [
      {
        status: "failed",
        errorMessage: "connector error: timeout",
        startedAt: new Date(0),
        finishedAt: new Date(1),
      },
    ]);

    await runRosterSweep(deps);

    expect(deps.grants.grants[0].status).toBe("active");
    expect(deps.rosterLog.entries[0].status).toBe("success");
  });

  it("enqueues failed member removals and reports partial", async () => {
    seedCourse(101);
    deps.enrollments.rows = [
      makeEnrollment({
        studentSisUserId: "2002",
        studentEmail: "s2@sjtu.edu.cn",
        weknoraUserId: "u2",
      }),
    ];
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ sisUserId: "2001", email: "s1@sjtu.edu.cn" }], nextPage: null },
    ]);
    deps.weknora.failures.set("removeMember", new Error("boom"));

    await runRosterSweep(deps);

    expect(deps.dlq.entries).toHaveLength(1);
    expect(deps.dlq.entries[0]).toMatchObject({
      operation: "remove_member",
      payload: { courseId: 101, sisUserId: "2002" },
      error: "boom",
    });
    expect(deps.rosterLog.entries[0].status).toBe("partial");
  });

  it("continues sweeping the other courses when one course fails", async () => {
    deps.grants.grants = [makeActiveGrant({ courseId: 101 }), makeActiveGrant({ courseId: 202 })];
    seedCourse(101);
    seedCourse(202);
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ sisUserId: "2001", email: "s1@sjtu.edu.cn" }], nextPage: null },
    ]);
    deps.canvas.enrollmentPages.set(202, [
      { items: [{ sisUserId: "2002", email: "s2@sjtu.edu.cn" }], nextPage: null },
    ]);
    deps.canvas.failNext("listEnrollments", new Error("network down"));

    await runRosterSweep(deps);

    // Course 101 lost its first pull to the transient error, course 202
    // converged normally.
    expect(deps.enrollments.rows.map((row) => row.studentSisUserId)).toEqual(["2002"]);
    expect(deps.rosterLog.entries.map((entry) => entry.status).sort()).toEqual([
      "failed",
      "success",
    ]);
  });
});
