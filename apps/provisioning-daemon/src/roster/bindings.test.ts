import { beforeEach, describe, expect, it } from "vitest";
import {
  makeActiveGrant,
  makeDeps,
  makeEnrollment,
  makeToken,
  type TestDeps,
} from "../test/fakes.ts";
import { WeKnoraBindingError } from "../weknora.ts";
import { pushPendingLtiBindings } from "./bindings.ts";

let deps: TestDeps;

beforeEach(() => {
  deps = makeDeps();
  deps.grants.grants = [makeActiveGrant()];
  deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
});

describe("pushPendingLtiBindings", () => {
  it("pushes every pending binding and records completion", async () => {
    deps.enrollments.rows = [
      makeEnrollment({ studentSisUserId: "1001", weknoraUserId: "u-1" }),
      makeEnrollment({
        studentEmail: "b@example.edu",
        studentSisUserId: "1002",
        weknoraUserId: "u-2",
      }),
    ];

    await pushPendingLtiBindings(deps, 1);

    expect(deps.weknora.calls).toEqual([
      { op: "pushLtiBinding", args: [1, "1002", "u-2"] },
      { op: "pushLtiBinding", args: [1, "1001", "u-1"] },
    ]);
    expect(deps.enrollments.rows.every((row) => row.ltiBindingPushedAt !== null)).toBe(true);
  });

  it("does nothing when the registration id is not configured", async () => {
    deps.enrollments.rows = [makeEnrollment({ studentSisUserId: "1001", weknoraUserId: "u-1" })];

    await pushPendingLtiBindings(deps, null);

    expect(deps.weknora.calls).toEqual([]);
    expect(deps.enrollments.rows[0]?.ltiBindingPushedAt).toBeNull();
  });

  it("marks deterministic rejections as pushed and logs them once", async () => {
    deps.enrollments.rows = [makeEnrollment({ studentSisUserId: "1001", weknoraUserId: "u-1" })];
    deps.weknora.failures.set(
      "pushLtiBinding",
      new WeKnoraBindingError("lti binding rejected with 422", true),
    );

    await pushPendingLtiBindings(deps, 1);

    expect(deps.enrollments.rows[0]?.ltiBindingPushedAt).not.toBeNull();
    expect(deps.rosterLog.entries).toHaveLength(1);
    expect(deps.rosterLog.entries[0]).toMatchObject({ courseId: 101, status: "partial" });
    expect(deps.rosterLog.entries[0]?.error).toContain("student@sjtu.edu.cn");
  });

  it("leaves transient failures unpushed for the next sweep", async () => {
    deps.enrollments.rows = [makeEnrollment({ studentSisUserId: "1001", weknoraUserId: "u-1" })];
    deps.weknora.failures.set("pushLtiBinding", new Error("connection refused"));

    await pushPendingLtiBindings(deps, 1);

    expect(deps.enrollments.rows[0]?.ltiBindingPushedAt).toBeNull();
    expect(deps.rosterLog.entries).toHaveLength(1);
  });

  it("honors the scan limit so one run cannot push unbounded rows", async () => {
    deps.enrollments.rows = Array.from({ length: 105 }, (_, index) =>
      makeEnrollment({
        studentEmail: `student-${String(index).padStart(3, "0")}@example.edu`,
        studentSisUserId: `sis-${index}`,
        weknoraUserId: `u-${index}`,
      }),
    );

    await pushPendingLtiBindings(deps, 1);

    expect(deps.weknora.calls).toHaveLength(100);
    expect(deps.enrollments.rows.filter((row) => row.ltiBindingPushedAt !== null)).toHaveLength(
      100,
    );
    expect(deps.enrollments.rows.filter((row) => row.ltiBindingPushedAt === null)).toHaveLength(5);
  });
});
