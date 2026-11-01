import { WeKnoraApiError, WeKnoraAuthError } from "@sjtu-knowledge/weknora-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  requireCsrf: vi.fn(),
  requirePrincipal: vi.fn(),
  login: vi.fn(),
  getWorkspaceDirectory: vi.fn(),
  establishAppSession: vi.fn(),
  revokeAppSessions: vi.fn(),
  authErrorResponse: vi.fn(),
  clearCookies: vi.fn(() => ["sjtu_session=; Max-Age=0", "sjtu_session=; Partitioned; Max-Age=0"]),
}));

vi.mock("@/server/auth/csrf", () => ({ requireCsrf: fixture.requireCsrf }));
vi.mock("@/server/auth/principal", () => ({ requirePrincipal: fixture.requirePrincipal }));
vi.mock("@/server/auth/session", () => ({
  authErrorResponse: fixture.authErrorResponse,
  clearAppSessionCookies: fixture.clearCookies,
  establishAppSession: fixture.establishAppSession,
  revokeAppSessions: fixture.revokeAppSessions,
}));
vi.mock("@/server/weknora/client", () => ({
  createRequestWeKnoraManager: () => ({ getWorkspaceDirectory: fixture.getWorkspaceDirectory }),
  loginWeKnora: fixture.login,
}));

import { apiError, authRouteError, authSessionResponse } from "./_shared";
import { POST as login } from "./login";
import { POST as logout } from "./logout";
import { GET as session } from "./session";

const request = (path: string, method = "GET", body?: unknown) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { Origin: "http://localhost", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const workspaceRecord = {
  id: "42",
  name: "Course",
  description: "",
  status: "active",
  role: "owner",
  business: "",
  storageQuota: 0,
  storageUsed: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  fixture.authErrorResponse.mockReturnValue(undefined);
  fixture.requirePrincipal.mockResolvedValue({
    sessionId: "session-1",
    userId: "user-1",
    authMethod: "password",
    expiresAt: "2026-08-01T00:00:00.000Z",
    absoluteExpiresAt: "2026-08-30T00:00:00.000Z",
    tokenProvider: {},
  });
  fixture.getWorkspaceDirectory.mockResolvedValue({
    user: { id: "user-1", username: "Alice", email: "a@example.com", avatar: "" },
    workspaces: [workspaceRecord],
  });
});

describe("password auth routes", () => {
  it("rejects malformed credentials before contacting WeKnora", async () => {
    const response = await login({ request: request("/api/auth/login", "POST", { email: "bad" }) });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "INVALID_REQUEST" } });
    expect(fixture.login).not.toHaveBeenCalled();
  });

  it("creates an application session from valid upstream credentials", async () => {
    const tokenProvider = {
      getAccessToken: vi.fn().mockResolvedValue("access"),
      getRefreshToken: vi.fn().mockResolvedValue("refresh"),
    };
    fixture.login.mockResolvedValue({ currentUser: { user: { id: "user-1" } }, tokenProvider });
    fixture.establishAppSession.mockResolvedValue({
      created: {
        token: "session-token",
        session: {
          id: "session-1",
          idleExpiresAt: "2026-08-01T00:00:00.000Z",
          absoluteExpiresAt: "2026-08-30T00:00:00.000Z",
        },
      },
      cookies: [...fixture.clearCookies(), "sjtu_session=session-token"],
    });

    const loginRequest = request("/api/auth/login", "POST", {
      email: " alice@example.com ",
      password: "secret",
    });
    const response = await login({ request: loginRequest });

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(fixture.requireCsrf).toHaveBeenCalledOnce();
    expect(fixture.login).toHaveBeenCalledWith("alice@example.com", "secret");
    expect(fixture.establishAppSession).toHaveBeenCalledWith(loginRequest, {
      userId: "user-1",
      accessToken: "access",
      refreshToken: "refresh",
      authMethod: "password",
    });
    expect(response.headers.getSetCookie()).toEqual([
      ...fixture.clearCookies(),
      "sjtu_session=session-token",
    ]);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: { user: { id: "user-1" }, session_id: "session-1" },
    });
  });

  it("maps missing upstream tokens to invalid credentials", async () => {
    fixture.login.mockResolvedValue({
      currentUser: { user: { id: "user-1" } },
      tokenProvider: {
        getAccessToken: vi.fn().mockResolvedValue("access"),
        getRefreshToken: vi.fn().mockResolvedValue(undefined),
      },
    });

    const response = await login({
      request: request("/api/auth/login", "POST", {
        email: "alice@example.com",
        password: "secret",
      }),
    });

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "INVALID_CREDENTIALS" },
    });
    expect(fixture.establishAppSession).not.toHaveBeenCalled();
  });

  it("returns the current authenticated directory", async () => {
    const response = await session({ request: request("/api/auth/session") });

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual(
      authSessionResponse({
        user: { id: "user-1", username: "Alice", email: "a@example.com", avatar: "" },
        workspaces: [workspaceRecord],
        expiresAt: "2026-08-01T00:00:00.000Z",
        absoluteExpiresAt: "2026-08-30T00:00:00.000Z",
        sessionId: "session-1",
      }),
    );
  });

  it("revokes the current session and clears both cookie jars", async () => {
    const req = request("/api/auth/logout", "POST");
    const response = await logout({ request: req });

    expect(response.status).toBe(204);
    expect(fixture.revokeAppSessions).toHaveBeenCalledWith(req);
    expect(response.headers.getSetCookie()).toEqual(fixture.clearCookies());
  });

  it("returns authentication failures from session and logout unchanged", async () => {
    const denied = Response.json({ success: false }, { status: 401 });
    fixture.authErrorResponse.mockReturnValue(denied);
    fixture.requirePrincipal.mockRejectedValue(new Error("expired"));
    fixture.requireCsrf.mockImplementation(() => {
      throw new Error("csrf");
    });

    expect((await session({ request: request("/api/auth/session") })).status).toBe(401);
    expect((await logout({ request: request("/api/auth/logout", "POST") })).status).toBe(401);
  });
});

describe("auth route response mapping", () => {
  it("creates retryable errors and optionally clears both session cookie jars", async () => {
    const response = apiError(502, "PROVIDER", "Unavailable", true, true);

    expect(response.status).toBe(502);
    expect(response.headers.getSetCookie()).toEqual(fixture.clearCookies());
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: { code: "PROVIDER", message: "Unavailable", retryable: true },
    });
  });

  it("maps provider authentication and API failures", async () => {
    const expired = authRouteError(new WeKnoraAuthError("expired"));
    const unauthorized = authRouteError(new WeKnoraApiError("bad", 401));
    const unavailable = authRouteError(new WeKnoraApiError("down", 503));

    expect(expired.status).toBe(401);
    expect(expired.headers.getSetCookie()).toEqual(fixture.clearCookies());
    await expect(unauthorized.json()).resolves.toMatchObject({
      error: { code: "INVALID_CREDENTIALS", retryable: false },
    });
    await expect(unavailable.json()).resolves.toMatchObject({
      error: { code: "AUTH_PROVIDER_ERROR", retryable: true },
    });
  });

  it("returns application session errors first and rethrows unknown failures", () => {
    const expected = new Response(null, { status: 403 });
    fixture.authErrorResponse.mockReturnValue(expected);
    expect(authRouteError(new Error("session"))).toBe(expected);

    fixture.authErrorResponse.mockReturnValue(undefined);
    expect(() => authRouteError(new Error("unknown"))).toThrow("unknown");
  });
});
