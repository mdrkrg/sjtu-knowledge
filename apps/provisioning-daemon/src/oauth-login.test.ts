import { beforeEach, describe, expect, it } from "vitest";
import { buildAuthorizeUrl, runTerminalGrant } from "./oauth-login.ts";
import { makeDeps, type TestDeps } from "./test/fakes.ts";

let deps: TestDeps;

beforeEach(() => {
  deps = makeDeps();
});

describe("buildAuthorizeUrl", () => {
  it("builds the authorize url with the oob redirect and requested scopes", () => {
    const url = buildAuthorizeUrl("https://canvas.test", "client-id", "urn:ietf:wg:oauth:2.0:oob", [
      "url:GET|/api/v1/courses/:id",
      "url:GET|/api/v1/courses/:course_id/enrollments",
    ]);

    expect(url).toBe(
      "https://canvas.test/login/oauth2/auth" +
        "?client_id=client-id" +
        "&response_type=code" +
        "&redirect_uri=urn%3Aietf%3Awg%3Aoauth%3A2.0%3Aoob" +
        "&scope=url%3AGET%7C%2Fapi%2Fv1%2Fcourses%2F%3Aid+url%3AGET%7C%2Fapi%2Fv1%2Fcourses%2F%3Acourse_id%2Fenrollments",
    );
  });

  it("omits the scope parameter when no scopes are requested", () => {
    const url = buildAuthorizeUrl(
      "https://canvas.test",
      "client-id",
      "urn:ietf:wg:oauth:2.0:oob",
      [],
    );
    expect(url).not.toContain("scope");
  });
});

describe("runTerminalGrant", () => {
  it("exchanges the pasted code and records the grant with encrypted tokens", async () => {
    deps.canvas.exchangeResult = { accessToken: "access-secret", refreshToken: "refresh-secret" };
    const printed: string[] = [];
    await runTerminalGrant(deps, {
      baseUrl: "https://canvas.test",
      clientId: "client-id",
      redirectUri: "urn:ietf:wg:oauth:2.0:oob",
      scopes: ["url:GET|/api/v1/courses/:id"],
      courseId: 101,
      teacherEmail: "teacher@sjtu.edu.cn",
      readCode: async () => "auth-code",
      print: (message) => printed.push(message),
    });

    expect(deps.canvas.calls).toContainEqual({
      op: "exchangeCode",
      args: ["auth-code", "urn:ietf:wg:oauth:2.0:oob"],
    });
    expect(deps.grants.grants[0]).toMatchObject({
      courseId: 101,
      activeSyncTeacherEmail: "teacher@sjtu.edu.cn",
      status: "pending",
    });
    expect(deps.tokens.tokens.get("teacher@sjtu.edu.cn")?.encryptedAccessToken).toBe(
      "access-secret",
    );
    expect(printed.join("\n")).toContain("https://canvas.test/login/oauth2/auth");
    expect(printed.join("\n")).toContain(
      "Grant recorded for course 101 (teacher@sjtu.edu.cn): status pending, credentials encrypted.",
    );
  });

  it("rejects an empty code input", async () => {
    await expect(
      runTerminalGrant(deps, {
        baseUrl: "https://canvas.test",
        clientId: "client-id",
        redirectUri: "urn:ietf:wg:oauth:2.0:oob",
        scopes: [],
        courseId: 101,
        teacherEmail: "teacher@sjtu.edu.cn",
        readCode: async () => "  \n",
        print: () => {},
      }),
    ).rejects.toThrow("no authorization code was entered");
  });

  it("propagates a failed code exchange", async () => {
    deps.canvas.failNext("exchangeCode", new Error("code exchange rejected with 400"));
    await expect(
      runTerminalGrant(deps, {
        baseUrl: "https://canvas.test",
        clientId: "client-id",
        redirectUri: "urn:ietf:wg:oauth:2.0:oob",
        scopes: [],
        courseId: 101,
        teacherEmail: "teacher@sjtu.edu.cn",
        readCode: async () => "auth-code",
        print: () => {},
      }),
    ).rejects.toThrow("code exchange rejected with 400");
  });

  it("rejects an exchange without a refresh token", async () => {
    deps.canvas.exchangeResult = { accessToken: "access-secret" };
    await expect(
      runTerminalGrant(deps, {
        baseUrl: "https://canvas.test",
        clientId: "client-id",
        redirectUri: "urn:ietf:wg:oauth:2.0:oob",
        scopes: [],
        courseId: 101,
        teacherEmail: "teacher@sjtu.edu.cn",
        readCode: async () => "auth-code",
        print: () => {},
      }),
    ).rejects.toThrow("did not return a refresh token");
  });
});
