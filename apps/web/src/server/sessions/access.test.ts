import { describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  detail: {
    id: "00000000-0000-4000-8000-000000000001",
    workspace_id: "10001",
    title: "Session",
    workflow_id: "blank" as const,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    message_count: 0,
    messages: [],
  },
  get: vi.fn(),
  principal: { userId: "user-1", sessionId: "app-session-1", tokenProvider: {} },
  requirePrincipal: vi.fn(),
  workspace: vi.fn(),
}));

vi.mock("./service", () => ({
  SessionService: class {
    get = fixture.get;
  },
}));
vi.mock("../auth/principal", () => ({
  requirePrincipal: fixture.requirePrincipal,
  getPrincipalWorkspaceService: fixture.workspace,
}));

import { authorizeSession } from "./access";

const request = new Request("http://localhost/api/sessions/session", {
  headers: { Cookie: "app_session=session-cookie" },
});

describe("authorizeSession", () => {
  it("authorizes the session's external numeric workspace before returning it", async () => {
    fixture.get.mockReturnValue(fixture.detail);
    fixture.requirePrincipal.mockResolvedValue(fixture.principal);
    fixture.workspace.mockResolvedValue({});

    await expect(authorizeSession(request, fixture.detail.id)).resolves.toBe(fixture.detail);
    expect(fixture.requirePrincipal).toHaveBeenCalledWith(request);
    expect(fixture.get).toHaveBeenCalledWith(fixture.detail.id, fixture.principal.userId);
    expect(fixture.workspace).toHaveBeenCalledWith(fixture.principal, 10001);
  });

  it("rejects local session data after workspace membership is lost", async () => {
    fixture.get.mockReturnValue(fixture.detail);
    fixture.requirePrincipal.mockResolvedValue(fixture.principal);
    fixture.workspace.mockRejectedValue(new Error("Workspace not found: 10001"));

    await expect(authorizeSession(request, fixture.detail.id)).rejects.toThrow(
      "Workspace not found: 10001",
    );
  });
});
