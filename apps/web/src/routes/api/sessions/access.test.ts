import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  detail: { id: "session", workspace_id: "10001" },
  principal: { userId: "user-1", sessionId: "app-session-1", tokenProvider: {} },
  requirePrincipal: vi.fn(),
  getWorkspaceService: vi.fn(),
  scope: vi.fn(),
  get: vi.fn(),
  rename: vi.fn(),
  remove: vi.fn(),
  fork: vi.fn(),
}));
vi.mock("@/server/auth/principal", () => ({
  requirePrincipal: fixture.requirePrincipal,
  getPrincipalWorkspaceService: fixture.getWorkspaceService,
}));
vi.mock("@/server/auth/session", () => ({ authErrorResponse: () => undefined }));
vi.mock("@/server/sessions/service", () => ({
  SessionNotFoundError: class extends Error {},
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
  process.env.APP_PUBLIC_ORIGIN = "http://localhost";
  fixture.requirePrincipal.mockResolvedValue(fixture.principal);
  fixture.getWorkspaceService.mockResolvedValue({});
  fixture.scope.mockReturnValue(fixture.detail);
  fixture.get.mockReturnValue(fixture.detail);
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
    expect((await fork({ params: { sessionId }, request: request("POST") })).status).toBe(201);
    expect(fixture.requirePrincipal).toHaveBeenCalledTimes(4);
    expect(fixture.getWorkspaceService).toHaveBeenCalledTimes(4);
    expect(fixture.getWorkspaceService).toHaveBeenCalledWith(fixture.principal, 10001);
    expect(fixture.get).toHaveBeenCalledAfter(fixture.getWorkspaceService);
    expect(fixture.rename).toHaveBeenCalledAfter(fixture.getWorkspaceService);
    expect(fixture.remove).toHaveBeenCalledAfter(fixture.getWorkspaceService);
    expect(fixture.fork).toHaveBeenCalledAfter(fixture.getWorkspaceService);
  });

  it("does not expose locally persisted data after membership loss", async () => {
    fixture.getWorkspaceService.mockRejectedValue(new Error("Workspace not found: 10001"));
    expect((await GET({ params: { sessionId }, request: request() })).status).toBe(404);
    expect(fixture.get).not.toHaveBeenCalled();
    expect(fixture.rename).not.toHaveBeenCalled();
  });
});
