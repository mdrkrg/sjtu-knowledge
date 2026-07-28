import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => {
  const SessionNotFoundError = class SessionNotFoundError extends Error {};
  const AuthSessionError = class AuthSessionError extends Error {};
  return {
    detail: { id: "session", workspace_id: "10001" },
    principal: { userId: "user-1", sessionId: "app-session-1", tokenProvider: {} },
    requirePrincipal: vi.fn(),
    getWorkspaceService: vi.fn(),
    scope: vi.fn(),
    get: vi.fn(),
    rename: vi.fn(),
    remove: vi.fn(),
    fork: vi.fn(),
    SessionNotFoundError,
    AuthSessionError,
  };
});
vi.mock("@/server/auth/principal", () => ({
  requirePrincipal: fixture.requirePrincipal,
  getPrincipalWorkspaceService: fixture.getWorkspaceService,
}));
vi.mock("@/server/auth/session", () => ({
  AuthSessionError: fixture.AuthSessionError,
  authErrorResponse: (error: unknown) =>
    error instanceof fixture.AuthSessionError
      ? Response.json(
          {
            success: false,
            error: {
              code: error.message === "CSRF_REJECTED" ? "CSRF_REJECTED" : "AUTH_REQUIRED",
              message: error.message,
              retryable: false,
            },
          },
          { status: error.message === "CSRF_REJECTED" ? 403 : 401 },
        )
      : undefined,
}));
vi.mock("@/server/sessions/service", () => ({
  SessionNotFoundError: fixture.SessionNotFoundError,
  SessionService: class {
    scope = fixture.scope;
    get = fixture.get;
    rename = fixture.rename;
    delete = fixture.remove;
    fork = fixture.fork;
  },
}));

import { DELETE, GET, PATCH } from "./[sessionId]";
import { POST as fork } from "./[sessionId]/fork";

const sessionId = "00000000-0000-4000-8000-000000000001";
const messageId = "00000000-0000-4000-8000-000000000002";
const request = (method = "GET", body?: unknown): Request =>
  new Request(`http://localhost/api/sessions/${sessionId}`, {
    method,
    headers: {
      Cookie: "app_session=session-cookie",
      Origin: "http://localhost",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
afterEach(() => {
  vi.clearAllMocks();
  delete process.env.APP_PUBLIC_ORIGIN;
});

describe("session ID routes", () => {
  beforeEach(() => {
    process.env.APP_PUBLIC_ORIGIN = "http://localhost";
    fixture.requirePrincipal.mockResolvedValue(fixture.principal);
    fixture.getWorkspaceService.mockResolvedValue({});
    fixture.scope.mockReturnValue(fixture.detail);
    fixture.get.mockReturnValue(fixture.detail);
  });
  it("authorizes before returning or mutating a session", async () => {
    fixture.rename.mockReturnValue({ id: sessionId, title: "Renamed" });
    fixture.fork.mockReturnValue(fixture.detail);
    expect((await GET({ params: { sessionId }, request: request() })).status).toBe(200);
    expect(
      (
        await PATCH({
          params: { sessionId },
          request: request("PATCH", { title: "Renamed" }),
        })
      ).status,
    ).toBe(200);
    expect((await DELETE({ params: { sessionId }, request: request("DELETE") })).status).toBe(204);
    expect(
      (
        await fork({
          params: { sessionId },
          request: request("POST", { message_id: messageId }),
        })
      ).status,
    ).toBe(201);
    expect(fixture.requirePrincipal).toHaveBeenCalledTimes(4);
    expect(fixture.getWorkspaceService).toHaveBeenCalledTimes(4);
    expect(fixture.getWorkspaceService).toHaveBeenCalledWith(fixture.principal, 10001);
    expect(fixture.get).toHaveBeenCalledAfter(fixture.getWorkspaceService);
    expect(fixture.rename).toHaveBeenCalledAfter(fixture.getWorkspaceService);
    expect(fixture.remove).toHaveBeenCalledAfter(fixture.getWorkspaceService);
    expect(fixture.fork).toHaveBeenCalledAfter(fixture.getWorkspaceService);
    expect(fixture.fork).toHaveBeenCalledWith(sessionId, fixture.principal.userId, messageId);
  });

  it("does not expose locally persisted data after membership loss", async () => {
    fixture.getWorkspaceService.mockRejectedValue(new Error("Workspace not found: 10001"));
    expect((await GET({ params: { sessionId }, request: request() })).status).toBe(404);
    expect(fixture.get).not.toHaveBeenCalled();
    expect(fixture.rename).not.toHaveBeenCalled();
  });

  it("returns authentication failures without reading session data", async () => {
    fixture.requirePrincipal.mockRejectedValueOnce(
      new fixture.AuthSessionError("Authentication required"),
    );
    const response = await fork({
      params: { sessionId },
      request: request("POST", { message_id: messageId }),
    });
    expect(response.status).toBe(401);
    expect(fixture.scope).not.toHaveBeenCalled();
  });

  it("conceals missing sessions and lost workspace membership", async () => {
    fixture.scope.mockImplementationOnce(() => {
      throw new fixture.SessionNotFoundError();
    });
    const missing = await fork({
      params: { sessionId },
      request: request("POST", { message_id: messageId }),
    });
    expect(missing.status).toBe(404);
    await expect(missing.json()).resolves.toMatchObject({
      error: { code: "SESSION_NOT_FOUND" },
    });

    fixture.scope.mockReturnValueOnce(fixture.detail);
    fixture.getWorkspaceService.mockRejectedValueOnce(new Error("Workspace not found: 10001"));
    const lostMembership = await fork({
      params: { sessionId },
      request: request("POST", { message_id: messageId }),
    });
    expect(lostMembership.status).toBe(404);
    await expect(lostMembership.json()).resolves.toMatchObject({
      error: { code: "SESSION_NOT_FOUND" },
    });
    expect(fixture.fork).not.toHaveBeenCalled();
  });

  it("maps invalid fork identifiers through the shared validation response", async () => {
    const response = await fork({
      params: { sessionId: "invalid" },
      request: request("POST", { message_id: messageId }),
    });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "INVALID_REQUEST", message: "Invalid UUID" },
    });
  });
  it.each([
    [undefined, "Invalid JSON body"],
    [{}, undefined],
    [{ message_id: "invalid" }, "Invalid UUID"],
    [{ message_id: messageId, workspace_id: "10001" }, undefined],
  ])("requires only a valid fork message identifier", async (body, message) => {
    const response = await fork({ params: { sessionId }, request: request("POST", body) });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "INVALID_REQUEST", ...(message ? { message } : {}) },
    });
    expect(fixture.fork).not.toHaveBeenCalled();
  });

  it("requires CSRF before reading the source session", async () => {
    process.env.APP_PUBLIC_ORIGIN = "https://app.example";
    const response = await fork({
      params: { sessionId },
      request: request("POST", { message_id: messageId }),
    });
    expect(response.status).toBe(403);
    expect(fixture.scope).not.toHaveBeenCalled();
  });
});
