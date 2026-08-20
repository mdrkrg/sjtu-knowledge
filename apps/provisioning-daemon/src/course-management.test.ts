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

describe("course management convergence", () => {
  it("removes a revoking teacher admin membership and marks authorization revoked", async () => {
    deps.courseTeachers.rows = [
      makeCourseTeacher({ teacherEmail: "alice@sjtu.edu.cn", status: "revoking" }),
    ];
    await deps.weknora.ensureUser("alice@sjtu.edu.cn", "alice");
    await deps.weknora.addMember("t1", { email: "alice@sjtu.edu.cn", role: "admin" });
    deps.weknora.calls = [];

    await runCourseManagement(deps);

    expect(deps.weknora.calls).toContainEqual({ op: "removeMember", args: ["t1", "user-1"] });
    expect(deps.courseTeachers.rows[0]?.status).toBe("revoked");
  });

  it("deletes a workspace for a deleting course and archives its ledger", async () => {
    deps.grants.grants = [makeActiveGrant({ status: "deleting" })];

    await runCourseManagement(deps);

    expect(deps.weknora.calls).toContainEqual({ op: "deleteTenant", args: ["t1"] });
    expect(deps.grants.grants[0]?.status).toBe("archived");
    expect(deps.grants.grants[0]?.tenantId).toBe("t1");
  });

  it("retries a failed workspace deletion on the next management run", async () => {
    deps.grants.grants = [makeActiveGrant({ status: "deleting" })];
    deps.weknora.failNext("deleteTenant", new Error("temporary"));

    await runCourseManagement(deps);
    expect(deps.grants.grants[0]?.status).toBe("delete_error");

    await runCourseManagement(deps);

    expect(deps.weknora.calls.filter((call) => call.op === "deleteTenant")).toHaveLength(1);
    expect(deps.grants.grants[0]?.status).toBe("archived");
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
