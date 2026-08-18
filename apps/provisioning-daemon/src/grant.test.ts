import { beforeEach, describe, expect, it } from "vitest";
import { recordGrant } from "./grant.ts";
import { makeActiveGrant, makeDeps, makeToken, type TestDeps } from "./test/fakes.ts";

let deps: TestDeps;

beforeEach(() => {
  deps = makeDeps();
});

describe("recordGrant", () => {
  it("writes a pending grant, encrypted tokens, and the primary teacher row", async () => {
    await recordGrant(deps, {
      courseId: 101,
      teacherEmail: "teacher@sjtu.edu.cn",
      teacherSisUserId: "1001",
      accessToken: "access-secret",
      refreshToken: "refresh-secret",
    });

    const grant = deps.grants.grants[0];
    expect(grant).toMatchObject({
      courseId: 101,
      primaryTeacherEmail: "teacher@sjtu.edu.cn",
      primaryTeacherSisUserId: "1001",
      status: "pending",
      tenantId: null,
      kbId: null,
      dsId: null,
    });

    const token = deps.tokens.tokens.get("teacher@sjtu.edu.cn");
    expect(token?.encryptedAccessToken).toBe("access-secret");
    expect(token?.encryptedRefreshToken).toBe("refresh-secret");

    expect(deps.courseTeachers.rows[0]).toMatchObject({
      courseId: 101,
      teacherEmail: "teacher@sjtu.edu.cn",
      role: "primary",
      status: "pending",
    });
  });

  it("rejects a course that already has a live grant", async () => {
    deps.grants.grants = [makeActiveGrant()];

    await expect(
      recordGrant(deps, {
        courseId: 101,
        teacherEmail: "teacher@sjtu.edu.cn",
        teacherSisUserId: null,
        accessToken: "a",
        refreshToken: "r",
      }),
    ).rejects.toThrow("already has a grant in status active");
  });

  it("resumes a reauthorized course as pending again", async () => {
    deps.grants.grants = [
      makeActiveGrant({ status: "reauthorize", tenantId: "t1", kbId: "kb1", dsId: "ds1" }),
    ];
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());

    await recordGrant(deps, {
      courseId: 101,
      teacherEmail: "teacher@sjtu.edu.cn",
      teacherSisUserId: null,
      accessToken: "fresh",
      refreshToken: "fresh-r",
    });

    expect(deps.grants.grants[0].status).toBe("pending");
    // The recovery pipeline reuses the existing mappings.
    expect(deps.grants.grants[0].tenantId).toBe("t1");
    expect(deps.tokens.tokens.get("teacher@sjtu.edu.cn")?.encryptedAccessToken).toBe("fresh");
  });
});
