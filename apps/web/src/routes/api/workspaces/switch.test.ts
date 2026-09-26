import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  principal: { userId: "user-1", sessionId: "session-1", tokenProvider: {}, authMethod: "lti" },
  requirePrincipal: vi.fn(),
  requireCsrf: vi.fn(),
  getWorkspaceService: vi.fn(),
  getWorkspaceDirectory: vi.fn(),
}));
vi.mock("@/server/auth/principal", () => ({ requirePrincipal: fixture.requirePrincipal }));
vi.mock("@/server/auth/csrf", () => ({ requireCsrf: fixture.requireCsrf }));
vi.mock("@/server/auth/session", () => ({ authErrorResponse: () => undefined }));
vi.mock("@/server/weknora/client", () => ({
  getWorkspaceServiceForPrincipal: fixture.getWorkspaceService,
  getWorkspaceDirectoryForPrincipal: fixture.getWorkspaceDirectory,
}));

import { GET } from "./index";
import { POST } from "./switch";

function request(workspace_id: unknown): Request {
  return new Request("http://localhost/api/workspaces/switch", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost" },
    body: JSON.stringify({ workspace_id }),
  });
}

const member = {
  tenant: {
    id: 10001,
    name: "Alpha",
    description: "",
    status: "active",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  },
  memberships: [{ tenant_id: 10001, role: "owner" }],
};

beforeEach(() => {
  vi.clearAllMocks();
  fixture.requirePrincipal.mockResolvedValue(fixture.principal);
});

describe("GET /api/workspaces", () => {
  it("derives the directory from the app principal and tags the session auth method", async () => {
    const directory = { user: { id: "user-1" }, activeWorkspaceId: null, workspaces: [] };
    fixture.getWorkspaceDirectory.mockResolvedValue(directory);
    const response = await GET({ request: new Request("http://localhost/api/workspaces") });
    expect(fixture.getWorkspaceDirectory).toHaveBeenCalledWith(fixture.principal);
    await expect(response.json()).resolves.toEqual({
      success: true,
      data: { ...directory, authMethod: "lti" },
    });
  });
});

describe("POST /api/workspaces/switch", () => {
  it("returns metadata for an authorized numeric workspace", async () => {
    fixture.getWorkspaceService.mockResolvedValue({ authMe: async () => member });
    const response = await POST({ request: request(10001) });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: { id: "10001", role: "owner" },
    });
    expect(fixture.requireCsrf).toHaveBeenCalledBefore(fixture.requirePrincipal);
    expect(fixture.getWorkspaceService).toHaveBeenCalledWith(fixture.principal, 10001);
  });

  it.each([
    "1",
    0,
    Number.MAX_SAFE_INTEGER + 1,
  ])("rejects invalid workspace ID %j before service acquisition", async (workspace_id) => {
    expect((await POST({ request: request(workspace_id) })).status).toBe(400);
    expect(fixture.getWorkspaceService).not.toHaveBeenCalled();
  });

  it("returns not found for membership or scoped tenant mismatch", async () => {
    fixture.getWorkspaceService.mockResolvedValue({
      authMe: async () => ({ ...member, memberships: [] }),
    });
    await expect((await POST({ request: request(10001) })).json()).resolves.toMatchObject({
      success: false,
      error: { code: "WORKSPACE_NOT_FOUND" },
    });
    fixture.getWorkspaceService.mockResolvedValue({
      authMe: async () => ({ ...member, tenant: { ...member.tenant, id: 10002 } }),
    });
    expect((await POST({ request: request(10001) })).status).toBe(404);
  });
});
