import { beforeEach, describe, expect, it } from "vitest";
import { nextFailure, runCourseManagement } from "./course-management.ts";
import {
  makeActiveGrant,
  makeCourseTeacher,
  makeDeps,
  makeEnrollment,
  makeRetryPolicy,
  makeToken,
  type TestDeps,
} from "./test/fakes.ts";

let deps: TestDeps;
const policy = makeRetryPolicy();

beforeEach(() => {
  deps = makeDeps();
  deps.grants.grants = [makeActiveGrant()];
});

it("pauses the WeKnora datasource once for a newly paused course", async () => {
  deps.grants.grants = [makeActiveGrant({ syncPausedAt: new Date("2026-08-20T00:00:00Z") })];

  await runCourseManagement(deps, policy);
  await runCourseManagement(deps, policy);

  expect(deps.weknora.calls.filter((call) => call.op === "pauseDataSource")).toHaveLength(1);
  expect(deps.grants.grants[0]?.syncPauseAppliedAt).not.toBeNull();
});

it("records a failed pause on the grant and retries without a dlq entry", async () => {
  deps.grants.grants = [makeActiveGrant({ syncPausedAt: new Date("2026-08-20T00:00:00Z") })];
  deps.weknora.failNext("pauseDataSource", new Error("temporary"));

  await runCourseManagement(deps, policy);

  expect(deps.grants.grants[0]?.syncPauseAppliedAt).toBeNull();
  expect(deps.grants.grants[0]?.lastSyncError).toBe("temporary");
  expect(deps.dlq.entries).toHaveLength(0);

  await runCourseManagement(deps, policy);

  expect(deps.grants.grants[0]?.syncPauseAppliedAt).not.toBeNull();
  expect(deps.grants.grants[0]?.lastSyncError).toBeNull();
});

it("keeps retry state written during a successful pause attempt", async () => {
  deps.grants.grants = [makeActiveGrant({ syncPausedAt: new Date("2026-08-20T00:00:00Z") })];
  const due = new Date(Date.now() + 3_600_000);
  const pause = deps.weknora.pauseDataSource.bind(deps.weknora);
  deps.weknora.pauseDataSource = async (tenantId, dataSourceId) => {
    // Simulate the sweep tick's credential fan-out landing between the claim
    // snapshot and the success write: a full-row write would restore the old
    // copy and silently drop the scheduled push.
    const current = deps.grants.grants[0];
    if (current) {
      deps.grants.grants[0] = {
        ...current,
        credentialPushAttempts: 2,
        credentialPushNextRetryAt: due,
        credentialPushLastError: "down",
      };
    }
    await pause(tenantId, dataSourceId);
  };

  await runCourseManagement(deps, policy);

  expect(deps.grants.grants[0]?.syncPauseAppliedAt).not.toBeNull();
  expect(deps.grants.grants[0]?.credentialPushAttempts).toBe(2);
  expect(deps.grants.grants[0]?.credentialPushNextRetryAt).toEqual(due);
  expect(deps.grants.grants[0]?.credentialPushLastError).toBe("down");
});

describe("course management convergence", () => {
  it("removes a revoking teacher admin membership and marks authorization revoked", async () => {
    deps.courseTeachers.rows = [
      makeCourseTeacher({ teacherEmail: "alice@sjtu.edu.cn", status: "revoking" }),
    ];
    await deps.weknora.ensureUser("alice@sjtu.edu.cn", "alice");
    await deps.weknora.addMember("t1", { email: "alice@sjtu.edu.cn", role: "admin" });
    deps.weknora.calls = [];

    await runCourseManagement(deps, policy);

    // A teacher without a resolvable sis id still matches her pre-rekey
    // account by its real email.
    expect(deps.weknora.calls).toContainEqual({ op: "removeMember", args: ["t1", "user-1"] });
    expect(deps.courseTeachers.rows[0]?.status).toBe("revoked");
  });

  it("removes a revoking active sync teacher by the synthetic account email", async () => {
    deps.courseTeachers.rows = [
      makeCourseTeacher({ teacherEmail: "teacher@sjtu.edu.cn", status: "revoking" }),
    ];
    await deps.weknora.ensureUser("1001@users.lti.invalid", "1001");
    await deps.weknora.addMember("t1", { email: "1001@users.lti.invalid", role: "admin" });
    deps.weknora.calls = [];

    await runCourseManagement(deps, policy);

    // The active sync teacher's WeKnora account is keyed by the synthetic
    // email derived from the grant's sis id.
    expect(deps.weknora.calls).toContainEqual({ op: "removeMember", args: ["t1", "user-1"] });
    expect(deps.courseTeachers.rows[0]?.status).toBe("revoked");
  });

  it("deletes the knowledge base before the tenant and clears the mapping ledger", async () => {
    deps.grants.grants = [makeActiveGrant({ status: "deleting", ltiContextId: "lti-101" })];

    await runCourseManagement(deps, policy);

    expect(deps.weknora.calls.map((call) => call.op)).toContain("deleteKnowledgeBase");
    expect(deps.weknora.calls.findIndex((call) => call.op === "deleteKnowledgeBase")).toBeLessThan(
      deps.weknora.calls.findIndex((call) => call.op === "deleteTenant"),
    );
    expect(deps.weknora.calls).toContainEqual({ op: "deleteKnowledgeBase", args: ["t1", "kb1"] });
    expect(deps.weknora.calls).toContainEqual({ op: "deleteTenant", args: ["t1"] });
    // The workspace is gone: the mappings must not survive into a rebuild,
    // while the LTI context id stays as the Canvas routing key.
    expect(deps.grants.grants[0]?.status).toBe("purged");
    expect(deps.grants.grants[0]?.tenantId).toBeNull();
    expect(deps.grants.grants[0]?.kbId).toBeNull();
    expect(deps.grants.grants[0]?.dsId).toBeNull();
    expect(deps.grants.grants[0]?.ltiContextId).toBe("lti-101");
  });

  it("marks course enrollments left before purging the workspace", async () => {
    deps.grants.grants = [makeActiveGrant({ status: "deleting" })];
    deps.enrollments.rows = [
      makeEnrollment({ studentSisUserId: "2001", status: "active" }),
      makeEnrollment({ studentSisUserId: "2002", status: "left" }),
    ];

    await runCourseManagement(deps, policy);

    expect(deps.grants.grants[0]?.status).toBe("purged");
    expect(deps.enrollments.rows.map((row) => row.status)).toEqual(["left", "left"]);
  });

  it("deletes a workspace without a knowledge base mapping", async () => {
    deps.grants.grants = [makeActiveGrant({ status: "deleting", kbId: null, dsId: null })];

    await runCourseManagement(deps, policy);

    expect(deps.weknora.calls.map((call) => call.op)).toEqual(["deleteTenant"]);
    expect(deps.grants.grants[0]?.status).toBe("purged");
  });

  it("keeps the tenant when knowledge base deletion fails and retries from the KB", async () => {
    deps.grants.grants = [makeActiveGrant({ status: "deleting" })];
    deps.weknora.failNext("deleteKnowledgeBase", new Error("temporary"));

    await runCourseManagement(deps, policy);

    expect(deps.grants.grants[0]?.status).toBe("delete_error");
    expect(deps.weknora.calls.filter((call) => call.op === "deleteTenant")).toHaveLength(0);

    await runCourseManagement(deps, policy);

    // The failed attempt throws before the fake records it; the retry records
    // one converged KB deletion followed by the tenant deletion.
    expect(deps.weknora.calls.map((call) => call.op)).toEqual([
      "deleteKnowledgeBase",
      "deleteTenant",
    ]);
    expect(deps.grants.grants[0]?.status).toBe("purged");
  });

  it("retries a failed workspace deletion on the next management run", async () => {
    deps.grants.grants = [makeActiveGrant({ status: "deleting" })];
    deps.weknora.failNext("deleteTenant", new Error("temporary"));

    await runCourseManagement(deps, policy);
    expect(deps.grants.grants[0]?.status).toBe("delete_error");

    await runCourseManagement(deps, policy);

    expect(deps.weknora.calls.filter((call) => call.op === "deleteTenant")).toHaveLength(1);
    expect(deps.grants.grants[0]?.status).toBe("purged");
  });

  it("keeps retry state written during a successful deletion attempt", async () => {
    deps.grants.grants = [makeActiveGrant({ status: "deleting" })];
    const due = new Date("2026-08-21T00:00:00Z");
    const deleteKnowledgeBase = deps.weknora.deleteKnowledgeBase.bind(deps.weknora);
    deps.weknora.deleteKnowledgeBase = async (tenantId, kbId) => {
      const current = deps.grants.grants[0];
      if (current) deps.grants.grants[0] = { ...current, credentialPushNextRetryAt: due };
      await deleteKnowledgeBase(tenantId, kbId);
    };

    await runCourseManagement(deps, policy);

    expect(deps.grants.grants[0]?.status).toBe("purged");
    expect(deps.grants.grants[0]?.credentialPushNextRetryAt).toEqual(due);
  });

  it("applies one requested resume sync and clears the demand only after success", async () => {
    deps.grants.grants = [makeActiveGrant({ syncRequestedAt: new Date("2026-08-20T00:00:00Z") })];
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());

    await runCourseManagement(deps, policy);

    expect(deps.weknora.calls.map((call) => call.op)).toEqual([
      "putCredentials",
      "resumeDataSource",
      "triggerSync",
    ]);
    expect(deps.weknora.calls[0]?.args[2]).toEqual({
      access_token: "access",
      refresh_token: "refresh",
    });
    expect(deps.grants.grants[0]?.syncRequestedAt).toBeNull();
  });

  it("clears an exhausted credential push when a sync request pushes the credentials", async () => {
    const exhaustedAt = new Date("2026-08-20T00:00:00Z");
    deps.grants.grants = [
      makeActiveGrant({
        syncRequestedAt: exhaustedAt,
        credentialPushAttempts: 8,
        credentialPushExhaustedAt: exhaustedAt,
        credentialPushLastError: "credential push failed: down",
      }),
    ];
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());

    await runCourseManagement(deps, policy);

    expect(deps.grants.grants[0]?.syncRequestedAt).toBeNull();
    expect(deps.grants.grants[0]?.credentialPushAttempts).toBe(0);
    expect(deps.grants.grants[0]?.credentialPushExhaustedAt).toBeNull();
    expect(deps.grants.grants[0]?.credentialPushLastError).toBeNull();
  });
});

describe("bounded management retries", () => {
  it("waits the base delay first, doubles per attempt, then exhausts", () => {
    const now = new Date("2026-08-20T00:00:00Z");
    const retry = makeRetryPolicy({
      maxAttempts: 8,
      baseBackoffMs: 30_000,
      maxBackoffMs: 1_800_000,
    });

    expect(nextFailure(1, "boom", retry, now)).toEqual({
      attempts: 1,
      error: "boom",
      nextRetryAt: new Date(now.getTime() + 30_000),
      exhaustedAt: null,
    });
    expect(nextFailure(4, "boom", retry, now).nextRetryAt).toEqual(
      new Date(now.getTime() + 240_000),
    );
    // The default budget must be able to reach the documented 30m cap: the
    // seventh delay is the first one clamped by maxBackoffMs.
    expect(nextFailure(7, "boom", retry, now).nextRetryAt).toEqual(
      new Date(now.getTime() + 1_800_000),
    );
    expect(nextFailure(8, "boom", retry, now)).toEqual({
      attempts: 8,
      error: "boom",
      nextRetryAt: null,
      exhaustedAt: now,
    });
  });

  it("backs off, then exhausts a failing pause without enqueuing", async () => {
    deps.grants.grants = [makeActiveGrant({ syncPausedAt: new Date("2026-08-20T00:00:00Z") })];
    const retry = makeRetryPolicy({ maxAttempts: 2, baseBackoffMs: 60_000, maxBackoffMs: 600_000 });
    deps.weknora.failNext("pauseDataSource", new Error("permanent"));

    await runCourseManagement(deps, retry);

    const paused = deps.grants.grants[0];
    expect(paused?.syncPauseAttempts).toBe(1);
    expect(paused?.syncPauseNextRetryAt?.getTime()).toBeGreaterThan(Date.now());
    expect(paused?.syncPauseExhaustedAt).toBeNull();

    // Not due yet: the loop neither retries nor claims the row.
    deps.weknora.calls = [];
    await runCourseManagement(deps, retry);
    expect(deps.weknora.calls).toHaveLength(0);

    // Once due, the second failure marks the operation exhausted.
    if (paused) paused.syncPauseNextRetryAt = new Date(0);
    deps.weknora.failNext("pauseDataSource", new Error("permanent"));
    await runCourseManagement(deps, retry);
    expect(deps.grants.grants[0]?.syncPauseAttempts).toBe(2);
    expect(deps.grants.grants[0]?.syncPauseExhaustedAt).not.toBeNull();

    // An exhausted operation is never claimed again.
    deps.weknora.calls = [];
    await runCourseManagement(deps, retry);
    expect(deps.weknora.calls).toHaveLength(0);
    expect(deps.dlq.entries).toHaveLength(0);
  });

  it("exhausts a failing revocation on the teacher row", async () => {
    deps.courseTeachers.rows = [
      makeCourseTeacher({ teacherEmail: "alice@sjtu.edu.cn", status: "revoking" }),
    ];
    deps.weknora.failNext("listMembers", new Error("permanent"));
    const retry = makeRetryPolicy({ maxAttempts: 1 });

    await runCourseManagement(deps, retry);

    expect(deps.courseTeachers.rows[0]?.status).toBe("revoke_failed");
    expect(deps.courseTeachers.rows[0]?.revokeExhaustedAt).not.toBeNull();
    expect(deps.dlq.entries).toHaveLength(0);

    deps.weknora.calls = [];
    await runCourseManagement(deps, retry);
    expect(deps.weknora.calls).toHaveLength(0);
  });

  it("completes a revocation with nothing external to remove", async () => {
    deps.grants.grants = [makeActiveGrant({ tenantId: null, kbId: null, dsId: null })];
    deps.courseTeachers.rows = [makeCourseTeacher({ status: "revoking" })];

    await runCourseManagement(deps, policy);

    expect(deps.courseTeachers.rows[0]?.status).toBe("revoked");
  });

  it("resolves unfinished revocations when the workspace is deleted", async () => {
    deps.grants.grants = [makeActiveGrant({ status: "deleting" })];
    deps.courseTeachers.rows = [makeCourseTeacher({ status: "revoking" })];

    await runCourseManagement(deps, policy);

    expect(deps.grants.grants[0]?.status).toBe("purged");
    expect(deps.courseTeachers.rows[0]?.status).toBe("revoked");
  });

  it("exhausts a failing resume sync while keeping the demand", async () => {
    deps.grants.grants = [makeActiveGrant({ syncRequestedAt: new Date("2026-08-20T00:00:00Z") })];
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.weknora.failNext("resumeDataSource", new Error("permanent"));
    const retry = makeRetryPolicy({ maxAttempts: 1 });

    await runCourseManagement(deps, retry);

    expect(deps.grants.grants[0]?.syncRequestExhaustedAt).not.toBeNull();
    expect(deps.grants.grants[0]?.syncRequestedAt).not.toBeNull();
    expect(deps.dlq.entries).toHaveLength(0);

    deps.weknora.calls = [];
    await runCourseManagement(deps, retry);
    expect(deps.weknora.calls).toHaveLength(0);
  });

  it("retries a failed credential push from the grant retry state", async () => {
    deps.grants.grants = [
      makeActiveGrant({
        credentialPushAttempts: 1,
        credentialPushNextRetryAt: new Date(0),
        credentialPushLastError: "credential push failed: temporary",
      }),
    ];
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());

    await runCourseManagement(deps, policy);

    expect(deps.weknora.calls).toContainEqual({
      op: "putCredentials",
      args: ["t1", "ds101", { access_token: "access", refresh_token: "refresh" }],
    });
    expect(deps.grants.grants[0]?.credentialPushAttempts).toBe(0);
    expect(deps.grants.grants[0]?.credentialPushNextRetryAt).toBeNull();
  });
});
