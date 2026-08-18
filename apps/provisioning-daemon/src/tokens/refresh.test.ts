import { describe, expect, it } from "vitest";
import { makeDeps, makeGrant, makeToken } from "../test/fakes.ts";
import type { Grant } from "../types.ts";
import { refreshTeacherToken } from "./refresh.ts";

function activeCourse(overrides: Partial<Pick<Grant, "courseId" | "dsId" | "status">> = {}): Grant {
  return makeGrant({
    primaryTeacherEmail: "teacher@sjtu.edu.cn",
    status: "active",
    tenantId: "t1",
    kbId: "kb1",
    dsId: "ds1",
    ...overrides,
  });
}

describe("refreshTeacherToken", () => {
  it("refreshes the stored token and pushes credentials to every active course", async () => {
    const deps = makeDeps();
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.grants.grants = [
      activeCourse({ courseId: 101, dsId: "ds1" }),
      activeCourse({ courseId: 202, dsId: "ds2" }),
      activeCourse({ courseId: 303, dsId: "ds3", status: "archived" }),
    ];

    expect(await refreshTeacherToken(deps, "teacher@sjtu.edu.cn")).toBe(true);

    expect(deps.canvas.calls.filter((call) => call.op === "refreshToken")).toHaveLength(1);
    // The fresh access and refresh tokens are stored in the vault.
    const stored = deps.tokens.tokens.get("teacher@sjtu.edu.cn");
    expect(stored?.encryptedAccessToken).toBe("new-access");
    expect(stored?.encryptedRefreshToken).toBe("new-refresh");
    // Credentials are pushed to active datasources only.
    const credsCalls = deps.weknora.calls.filter((call) => call.op === "putCredentials");
    expect(credsCalls.map((call) => call.args[0]).sort()).toEqual(["ds1", "ds2"]);
  });

  it("returns false when no token is stored", async () => {
    const deps = makeDeps();
    expect(await refreshTeacherToken(deps, "ghost@sjtu.edu.cn")).toBe(false);
    expect(deps.canvas.calls).toEqual([]);
  });

  it("returns false when the refresh call fails", async () => {
    const deps = makeDeps();
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.refreshError = new Error("refresh failed");

    expect(await refreshTeacherToken(deps, "teacher@sjtu.edu.cn")).toBe(false);
    expect(deps.weknora.calls).toEqual([]);
  });

  it("decrypts the stored envelope before calling the Canvas token endpoint", async () => {
    const deps = makeDeps();
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.grants.grants = [activeCourse({ courseId: 101, dsId: "ds1" })];
    deps.vault.tokens.set("refresh", "plain-refresh");
    deps.canvas.refreshResult = { accessToken: "new-access", refreshToken: "new-refresh" };

    expect(await refreshTeacherToken(deps, "teacher@sjtu.edu.cn")).toBe(true);

    // The OAuth grant receives the plaintext refresh token, and the fresh
    // credentials are pushed to the active datasource.
    const refreshCall = deps.canvas.calls.find((call) => call.op === "refreshToken");
    expect(refreshCall?.args[0]).toBe("plain-refresh");
    expect(deps.weknora.calls.find((call) => call.op === "putCredentials")?.args[1]).toEqual({
      access_token: "new-access",
      refresh_token: "new-refresh",
    });
  });

  it("keeps the stored refresh token when the response omits it", async () => {
    const deps = makeDeps();
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.grants.grants = [activeCourse({ courseId: 101, dsId: "ds1" })];
    deps.canvas.refreshResult = { accessToken: "new-access" };

    expect(await refreshTeacherToken(deps, "teacher@sjtu.edu.cn")).toBe(true);

    // Confidential clients never rotate the refresh token, so the vault and
    // the datasource credentials keep the stored one.
    const stored = deps.tokens.tokens.get("teacher@sjtu.edu.cn");
    expect(stored?.encryptedAccessToken).toBe("new-access");
    expect(stored?.encryptedRefreshToken).toBe("refresh");
    expect(deps.weknora.calls.find((call) => call.op === "putCredentials")?.args[1]).toEqual({
      access_token: "new-access",
      refresh_token: "refresh",
    });
  });

  it("still stores the refreshed token when the teacher has no active courses", async () => {
    const deps = makeDeps();
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());

    expect(await refreshTeacherToken(deps, "teacher@sjtu.edu.cn")).toBe(true);
    expect(deps.weknora.calls.filter((call) => call.op === "putCredentials")).toHaveLength(0);
    expect(deps.tokens.tokens.get("teacher@sjtu.edu.cn")?.encryptedAccessToken).toBe("new-access");
  });
});
