import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  principal: { userId: "user-1", sessionId: "session-1", tokenProvider: {} },
  requirePrincipal: vi.fn(),
  requireCsrf: vi.fn(),
  manager: {
    createWorkspace: vi.fn(),
    getWorkspaceDirectory: vi.fn(),
    listWorkspaceMembers: vi.fn(),
    inviteWorkspaceMember: vi.fn(),
    acceptWorkspaceInvitation: vi.fn(),
  },
}));

vi.mock("@/server/auth/principal", () => ({ requirePrincipal: fixture.requirePrincipal }));
vi.mock("@/server/auth/csrf", () => ({ requireCsrf: fixture.requireCsrf }));
vi.mock("@/server/auth/session", () => ({ authErrorResponse: () => undefined }));
vi.mock("@/server/weknora/client", () => ({
  getWorkspaceDirectoryForPrincipal: vi.fn(),
  getWorkspaceManagerForPrincipal: () => fixture.manager,
}));

import { POST as inviteMember } from "./[workspaceId]/invitations/index";
import { GET as listMembers } from "./[workspaceId]/members/index";
import { POST as createWorkspace } from "./index";
import { POST as acceptInvitation } from "./invitations/[invitationId]/accept";

const request = (path: string, method = "GET", body?: object): Request =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "Content-Type": "application/json", Origin: "http://localhost" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  fixture.requirePrincipal.mockResolvedValue(fixture.principal);
  fixture.manager.createWorkspace.mockResolvedValue(42);
  fixture.manager.getWorkspaceDirectory.mockResolvedValue({ workspaces: [] });
  fixture.manager.listWorkspaceMembers.mockResolvedValue({
    members: [],
    total: 0,
    page: 2,
    page_size: 10,
  });
  fixture.manager.inviteWorkspaceMember.mockResolvedValue({ id: 7 });
  fixture.manager.acceptWorkspaceInvitation.mockResolvedValue({ tenant_id: 42 });
});

describe("workspace management routes", () => {
  it("creates a workspace after CSRF and input validation", async () => {
    const response = await createWorkspace({
      request: request("/api/workspaces", "POST", { name: " Course ", description: " Notes " }),
    });

    expect(response.status).toBe(201);
    expect(fixture.requireCsrf).toHaveBeenCalledBefore(fixture.requirePrincipal);
    expect(fixture.manager.createWorkspace).toHaveBeenCalledWith({
      name: "Course",
      description: "Notes",
    });
    await expect(response.json()).resolves.toMatchObject({
      data: { workspaceId: "42", activeWorkspaceId: "42" },
    });
  });

  it("forwards member search and pagination to the manager", async () => {
    const response = await listMembers({
      params: { workspaceId: "42" },
      request: request("/api/workspaces/42/members?page=2&page_size=10&q=alice"),
    });

    expect(response.status).toBe(200);
    expect(fixture.manager.listWorkspaceMembers).toHaveBeenCalledWith(42, {
      page: 2,
      page_size: 10,
      q: "alice",
    });
  });

  it("rejects invalid pagination before touching the provider", async () => {
    const response = await listMembers({
      params: { workspaceId: "42" },
      request: request("/api/workspaces/42/members?page=0"),
    });

    expect(response.status).toBe(400);
    expect(fixture.manager.listWorkspaceMembers).not.toHaveBeenCalled();
  });

  it("validates invite roles and protects the mutation with CSRF", async () => {
    const response = await inviteMember({
      params: { workspaceId: "42" },
      request: request("/api/workspaces/42/invitations", "POST", {
        email: "student@example.com",
        role: "contributor",
      }),
    });

    expect(response.status).toBe(201);
    expect(fixture.requireCsrf).toHaveBeenCalledBefore(fixture.requirePrincipal);
    expect(fixture.manager.inviteWorkspaceMember).toHaveBeenCalledWith(42, {
      email: "student@example.com",
      role: "contributor",
    });
  });

  it("accepts an invitation and identifies the workspace to activate", async () => {
    const response = await acceptInvitation({
      params: { invitationId: "7" },
      request: request("/api/workspaces/invitations/7/accept", "POST"),
    });

    expect(response.status).toBe(200);
    expect(fixture.manager.acceptWorkspaceInvitation).toHaveBeenCalledWith(7);
    await expect(response.json()).resolves.toMatchObject({
      data: { workspaceId: "42", activeWorkspaceId: "42" },
    });
  });
});
