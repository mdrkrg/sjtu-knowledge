import { beforeEach, describe, expect, it } from "vitest";
import { runCourseManagement } from "./course-management.ts";
import {
  makeActiveGrant,
  makeCourseTeacher,
  makeDeps,
  makeToken,
  type TestDeps,
} from "./test/fakes.ts";

let deps: TestDeps;

beforeEach(() => {
  deps = makeDeps();
  deps.grants.grants = [makeActiveGrant()];
});

it("pauses the WeKnora datasource once for a newly paused course", async () => {
  deps.grants.grants = [makeActiveGrant({ syncPausedAt: new Date("2026-08-20T00:00:00Z") })];

  await runCourseManagement(deps);
  await runCourseManagement(deps);

  expect(deps.weknora.calls.filter((call) => call.op === "pauseDataSource")).toHaveLength(1);
  expect(deps.grants.grants[0]?.syncPauseAppliedAt).not.toBeNull();
});

it("records a failed pause on the grant and retries without a dlq entry", async () => {
  deps.grants.grants = [makeActiveGrant({ syncPausedAt: new Date("2026-08-20T00:00:00Z") })];
  deps.weknora.failNext("pauseDataSource", new Error("temporary"));

  await runCourseManagement(deps);

  expect(deps.grants.grants[0]?.syncPauseAppliedAt).toBeNull();
  expect(deps.grants.grants[0]?.lastSyncError).toBe("temporary");
  expect(deps.dlq.entries).toHaveLength(0);

  await runCourseManagement(deps);

  expect(deps.grants.grants[0]?.syncPauseAppliedAt).not.toBeNull();
  expect(deps.grants.grants[0]?.lastSyncError).toBeNull();
});

describe("course management convergence", () => {
  it("removes a revoking teacher admin membership and marks authorization revoked", async () => {
    deps.courseTeachers.rows = [
      makeCourseTeacher({ teacherEmail: "alice@sjtu.edu.cn", status: "revoking" }),
    ];
    await deps.weknora.ensureUser("alice@sjtu.edu.cn", "alice");
    await deps.weknora.addMember("t1", { email: "alice@sjtu.edu.cn", role: "admin" });
    deps.weknora.calls = [];

    await runCourseManagement(deps);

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

    await runCourseManagement(deps);

    // The active sync teacher's WeKnora account is keyed by the synthetic
    // email derived from the grant's sis id.
    expect(deps.weknora.calls).toContainEqual({ op: "removeMember", args: ["t1", "user-1"] });
    expect(deps.courseTeachers.rows[0]?.status).toBe("revoked");
  });

  it("deletes the knowledge base before the tenant and purges its ledger", async () => {
    deps.grants.grants = [makeActiveGrant({ status: "deleting" })];

    await runCourseManagement(deps);

    expect(deps.weknora.calls.map((call) => call.op)).toContain("deleteKnowledgeBase");
    expect(deps.weknora.calls.findIndex((call) => call.op === "deleteKnowledgeBase")).toBeLessThan(
      deps.weknora.calls.findIndex((call) => call.op === "deleteTenant"),
    );
    expect(deps.weknora.calls).toContainEqual({ op: "deleteKnowledgeBase", args: ["t1", "kb1"] });
    expect(deps.weknora.calls).toContainEqual({ op: "deleteTenant", args: ["t1"] });
    expect(deps.grants.grants[0]?.status).toBe("purged");
    expect(deps.grants.grants[0]?.tenantId).toBe("t1");
  });

  it("deletes a workspace without a knowledge base mapping", async () => {
    deps.grants.grants = [makeActiveGrant({ status: "deleting", kbId: null, dsId: null })];

    await runCourseManagement(deps);

    expect(deps.weknora.calls.map((call) => call.op)).toEqual(["deleteTenant"]);
    expect(deps.grants.grants[0]?.status).toBe("purged");
  });

  it("keeps the tenant when knowledge base deletion fails and retries from the KB", async () => {
    deps.grants.grants = [makeActiveGrant({ status: "deleting" })];
    deps.weknora.failNext("deleteKnowledgeBase", new Error("temporary"));

    await runCourseManagement(deps);

    expect(deps.grants.grants[0]?.status).toBe("delete_error");
    expect(deps.weknora.calls.filter((call) => call.op === "deleteTenant")).toHaveLength(0);

    await runCourseManagement(deps);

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

    await runCourseManagement(deps);
    expect(deps.grants.grants[0]?.status).toBe("delete_error");

    await runCourseManagement(deps);

    expect(deps.weknora.calls.filter((call) => call.op === "deleteTenant")).toHaveLength(1);
    expect(deps.grants.grants[0]?.status).toBe("purged");
  });

  it("applies one requested resume sync and clears the demand only after success", async () => {
    deps.grants.grants = [makeActiveGrant({ syncRequestedAt: new Date("2026-08-20T00:00:00Z") })];
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());

    await runCourseManagement(deps);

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
});
