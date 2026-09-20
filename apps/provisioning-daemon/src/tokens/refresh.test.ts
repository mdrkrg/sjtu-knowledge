import { beforeEach, describe, expect, it } from "vitest";
import { makeActiveGrant, makeDeps, makeToken, type TestDeps } from "../test/fakes.ts";
import { refreshTeacherToken, withTeacherTokenRetry } from "./refresh.ts";

let deps: TestDeps;

/** A fresh environment with the primary teacher's token; no grants by default. */
beforeEach(() => {
  deps = makeDeps();
  deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
});

describe("withTeacherTokenRetry", () => {
  it("maps a vault decrypt failure to no_token", async () => {
    // An unmapped v1 envelope makes the in-memory vault throw, like a corrupt
    // ciphertext or a rotated vault key.
    deps.tokens.tokens.set(
      "teacher@sjtu.edu.cn",
      makeToken({ encryptedAccessToken: "v1.corrupt.nonce.tag" }),
    );

    const outcome = await withTeacherTokenRetry(deps, "teacher@sjtu.edu.cn", async () => "ok");

    // Callers can only reauthorize on an unavailable token, so a decode
    // failure must surface as one instead of propagating out of the sweep.
    expect(outcome).toEqual({ kind: "unavailable", reason: "no_token" });
    expect(deps.canvas.calls).toEqual([]);
  });
});

describe("refreshTeacherToken", () => {
  it("refreshes the stored token and pushes credentials to every active course", async () => {
    deps.grants.grants = [
      makeActiveGrant({ courseId: 101, dsId: "ds1" }),
      makeActiveGrant({ courseId: 202, dsId: "ds2" }),
      makeActiveGrant({ courseId: 303, dsId: "ds3", status: "archived" }),
    ];

    expect(await refreshTeacherToken(deps, "teacher@sjtu.edu.cn")).toBe(true);

    expect(deps.canvas.calls.filter((call) => call.op === "refreshToken")).toHaveLength(1);
    // The fresh access and refresh tokens are stored in the vault.
    const stored = deps.tokens.tokens.get("teacher@sjtu.edu.cn");
    expect(stored?.encryptedAccessToken).toBe("new-access");
    expect(stored?.encryptedRefreshToken).toBe("new-refresh");
    // Credentials are pushed to active datasources only.
    const credsCalls = deps.weknora.calls.filter((call) => call.op === "putCredentials");
    expect(credsCalls.map((call) => call.args[1]).sort()).toEqual(["ds1", "ds2"]);
    expect(credsCalls.every((call) => call.args[0] === "t1")).toBe(true);
  });

  it("returns false when no token is stored", async () => {
    deps.tokens.tokens.clear();
    expect(await refreshTeacherToken(deps, "ghost@sjtu.edu.cn")).toBe(false);
    expect(deps.canvas.calls).toEqual([]);
  });

  it("returns false when the refresh call fails", async () => {
    deps.canvas.refreshError = new Error("refresh failed");

    expect(await refreshTeacherToken(deps, "teacher@sjtu.edu.cn")).toBe(false);
    expect(deps.weknora.calls).toEqual([]);
  });

  it("decrypts the stored envelope before calling the Canvas token endpoint", async () => {
    deps.grants.grants = [makeActiveGrant({ courseId: 101, dsId: "ds1" })];
    deps.vault.tokens.set("refresh", "plain-refresh");
    deps.canvas.refreshResult = { accessToken: "new-access", refreshToken: "new-refresh" };

    expect(await refreshTeacherToken(deps, "teacher@sjtu.edu.cn")).toBe(true);

    // The OAuth grant receives the plaintext refresh token, and the fresh
    // credentials are pushed to the active datasource.
    const refreshCall = deps.canvas.calls.find((call) => call.op === "refreshToken");
    expect(refreshCall?.args[0]).toBe("plain-refresh");
    expect(deps.weknora.calls.find((call) => call.op === "putCredentials")?.args[2]).toEqual({
      access_token: "new-access",
      refresh_token: "new-refresh",
    });
  });

  it("keeps the stored refresh token when the response omits it", async () => {
    deps.grants.grants = [makeActiveGrant({ courseId: 101, dsId: "ds1" })];
    // The envelope and its plaintext differ, so a mixup fails the test.
    deps.vault.tokens.set("refresh", "plain-refresh");
    deps.canvas.refreshResult = { accessToken: "new-access" };

    expect(await refreshTeacherToken(deps, "teacher@sjtu.edu.cn")).toBe(true);

    // Confidential clients never rotate the refresh token, so the vault keeps
    // the original envelope...
    const stored = deps.tokens.tokens.get("teacher@sjtu.edu.cn");
    expect(stored?.encryptedAccessToken).toBe("new-access");
    expect(stored?.encryptedRefreshToken).toBe("refresh");
    // ...and the datasource receives the decrypted plaintext credentials.
    expect(deps.weknora.calls.find((call) => call.op === "putCredentials")?.args[2]).toEqual({
      access_token: "new-access",
      refresh_token: "plain-refresh",
    });
  });

  it("still stores the refreshed token when the teacher has no active courses", async () => {
    expect(await refreshTeacherToken(deps, "teacher@sjtu.edu.cn")).toBe(true);
    expect(deps.weknora.calls.filter((call) => call.op === "putCredentials")).toHaveLength(0);
    expect(deps.tokens.tokens.get("teacher@sjtu.edu.cn")?.encryptedAccessToken).toBe("new-access");
  });

  it("records a failed credential push without failing the refresh", async () => {
    deps.grants.grants = [
      makeActiveGrant({ courseId: 101, dsId: "ds1" }),
      makeActiveGrant({ courseId: 202, dsId: "ds2" }),
    ];
    deps.weknora.failNext("putCredentials", new Error("weknora down"));

    expect(await refreshTeacherToken(deps, "teacher@sjtu.edu.cn")).toBe(true);

    // The first push fails and is recorded; the other course still gets the
    // fresh credentials, and the token is stored in the vault regardless.
    const pushes = deps.weknora.calls.filter((call) => call.op === "putCredentials");
    expect(pushes).toHaveLength(1);
    expect(pushes[0]?.args[1]).toBe("ds2");
    expect(pushes[0]?.args[2]).toEqual({
      access_token: "new-access",
      refresh_token: "new-refresh",
    });
    expect(deps.grants.grants[0].status).toBe("active");
    expect(deps.grants.grants[0].lastSyncError).toContain("credential push failed: weknora down");
    expect(deps.grants.grants[1].lastSyncError).toBeNull();
    expect(deps.tokens.tokens.get("teacher@sjtu.edu.cn")?.encryptedAccessToken).toBe("new-access");
  });
});
