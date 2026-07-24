import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  principal: { userId: "user-1", sessionId: "app-session-1", tokenProvider: {} },
  requirePrincipal: vi.fn(),
  getWorkspaceService: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
}));

vi.mock("@/server/auth/principal", () => ({
  requirePrincipal: fixture.requirePrincipal,
  getPrincipalWorkspaceService: fixture.getWorkspaceService,
}));
vi.mock("@/server/sessions/service", () => ({
  SessionService: class {
    list = fixture.list;
    create = fixture.create;
  },
}));

import { AuthSessionError } from "@/server/auth/session";
import { GET, POST } from "./index";

const request = (url: string, method = "GET", body?: unknown, origin = "http://localhost") =>
  new Request(url, {
    method,
    headers: {
      Cookie: "sjtu_session=test-session-token",
      Origin: origin,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  process.env.APP_PUBLIC_ORIGIN = "http://localhost";
  fixture.requirePrincipal.mockResolvedValue(fixture.principal);
  fixture.getWorkspaceService.mockResolvedValue({});
});

describe("session collection route", () => {
  it("uses the app principal and membership service before listing and creating", async () => {
    const page = { items: [], next_cursor: null };
    const created = {
      id: "00000000-0000-4000-8000-000000000001",
      workspace_id: "10001",
      title: "First",
      workflow_id: "blank",
    };
    fixture.list.mockReturnValue(page);
    fixture.create.mockReturnValue(created);

    const list = await GET({
      request: request("http://localhost/api/sessions?workspace_id=10001"),
    });
    expect(list.status).toBe(200);
    await expect(list.json()).resolves.toEqual({ success: true, data: page });

    const create = await POST({
      request: request("http://localhost/api/sessions", "POST", {
        workspace_id: "10001",
        title: "First",
        workflow_id: "blank",
      }),
    });
    expect(create.status).toBe(201);
    await expect(create.json()).resolves.toEqual({ success: true, data: created });

    expect(fixture.requirePrincipal).toHaveBeenCalledTimes(2);
    expect(fixture.getWorkspaceService).toHaveBeenNthCalledWith(1, fixture.principal, 10001);
    expect(fixture.getWorkspaceService).toHaveBeenNthCalledWith(2, fixture.principal, 10001);
    expect(fixture.list).toHaveBeenCalledWith(10001, "user-1", 30, undefined);
    expect(fixture.create).toHaveBeenCalledWith(10001, "user-1", "First", "blank");
    expect(fixture.list).toHaveBeenCalledAfter(fixture.getWorkspaceService);
    expect(fixture.create).toHaveBeenCalledAfter(fixture.getWorkspaceService);
  });

  it("returns the current workspace-not-found error envelope", async () => {
    fixture.getWorkspaceService.mockRejectedValue(new Error("Workspace not found: 10001"));
    const response = await GET({
      request: request("http://localhost/api/sessions?workspace_id=10001"),
    });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: { code: "WORKSPACE_NOT_FOUND", message: "Workspace not found", retryable: false },
    });
    expect(fixture.list).not.toHaveBeenCalled();
  });

  it("requires authentication before validating a collection query", async () => {
    fixture.requirePrincipal.mockRejectedValue(new AuthSessionError("AUTH_REQUIRED"));
    const response = await GET({
      request: request("http://localhost/api/sessions?workspace_id=invalid"),
    });

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: { code: "AUTH_REQUIRED" },
    });
    expect(fixture.getWorkspaceService).not.toHaveBeenCalled();
    expect(fixture.list).not.toHaveBeenCalled();
  });

  it("requires an exact Origin before auth or body validation on create", async () => {
    const response = await POST({
      request: request(
        "http://localhost/api/sessions",
        "POST",
        { workspace_id: "invalid" },
        "http://evil.example",
      ),
    });

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: { code: "CSRF_REJECTED" },
    });
    expect(fixture.requirePrincipal).not.toHaveBeenCalled();
    expect(fixture.getWorkspaceService).not.toHaveBeenCalled();
    expect(fixture.create).not.toHaveBeenCalled();
  });
});
