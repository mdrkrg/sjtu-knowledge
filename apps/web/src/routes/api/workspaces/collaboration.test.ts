import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  principal: { userId: "user-1", sessionId: "session-1", tokenProvider: {} },
  requirePrincipal: vi.fn(),
  requireCsrf: vi.fn(),
  authErrorResponse: vi.fn(),
  loggerError: vi.fn(),
  deleteCardsForUser: vi.fn(),
  directory: vi.fn(),
  manager: {
    updateWorkspace: vi.fn(),
    deleteWorkspace: vi.fn(),
    createWorkspaceInviteLink: vi.fn(),
    leaveWorkspace: vi.fn(),
    listWorkspaceInvitations: vi.fn(),
    revokeWorkspaceInvitation: vi.fn(),
    updateWorkspaceMemberRole: vi.fn(),
    removeWorkspaceMember: vi.fn(),
    listMyWorkspaceInvitations: vi.fn(),
    countMyPendingWorkspaceInvitations: vi.fn(),
    declineWorkspaceInvitation: vi.fn(),
  },
}));

vi.mock("@/server/auth/principal", () => ({ requirePrincipal: fixture.requirePrincipal }));
vi.mock("@/server/auth/csrf", () => ({ requireCsrf: fixture.requireCsrf }));
vi.mock("@/server/auth/session", () => ({ authErrorResponse: fixture.authErrorResponse }));
vi.mock("@/server/weknora/client", () => ({
  getWorkspaceDirectoryForPrincipal: fixture.directory,
  getWorkspaceManagerForPrincipal: () => fixture.manager,
}));
vi.mock("@/server/cards/service", () => ({
  CardService: class {
    deleteForUser = fixture.deleteCardsForUser;
  },
}));
vi.mock("@/server/logging", () => ({
  logger: { error: fixture.loggerError },
  errorFields: (error: Error, code: string) => ({ error: { message: error.message, code } }),
}));

import { DELETE as deleteWorkspace, PUT as updateWorkspace } from "./[workspaceId]/index";
import { DELETE as revokeInvitation } from "./[workspaceId]/invitations/[invitationId]";
import { GET as listInvitations } from "./[workspaceId]/invitations/index";
import { POST as createInviteLink } from "./[workspaceId]/invite-links";
import { POST as leaveWorkspace } from "./[workspaceId]/leave";
import { DELETE as removeMember, PUT as updateMember } from "./[workspaceId]/members/[userId]";
import { POST as declineInvitation } from "./invitations/[invitationId]/decline";
import { GET as listMine } from "./invitations/index";

const request = (path: string, method = "GET", body?: unknown) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { Origin: "http://localhost", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  fixture.requirePrincipal.mockResolvedValue(fixture.principal);
  fixture.authErrorResponse.mockReturnValue(undefined);
});

describe("workspace collaboration routes", () => {
  it("updates and deletes a workspace after validating its ID", async () => {
    const updated = await updateWorkspace({
      params: { workspaceId: "42" },
      request: request("/api/workspaces/42", "PUT", { name: " Course ", description: " Notes " }),
    });
    const deleted = await deleteWorkspace({
      params: { workspaceId: "42" },
      request: request("/api/workspaces/42", "DELETE"),
    });

    expect(updated.status).toBe(200);
    expect(deleted.status).toBe(200);
    expect(fixture.manager.updateWorkspace).toHaveBeenCalledWith(42, {
      name: "Course",
      description: "Notes",
    });
    expect(fixture.manager.deleteWorkspace).toHaveBeenCalledWith(42);
  });

  it("creates invite links and leaves a workspace", async () => {
    fixture.manager.createWorkspaceInviteLink.mockResolvedValue({ token: "invite-token" });
    const linked = await createInviteLink({
      params: { workspaceId: "42" },
      request: request("/api/workspaces/42/invite-links", "POST", {
        role: "viewer",
      }),
    });
    const left = await leaveWorkspace({
      params: { workspaceId: "42" },
      request: request("/api/workspaces/42/leave", "POST"),
    });

    expect(linked.status).toBe(201);
    expect(left.status).toBe(200);
    expect(fixture.manager.createWorkspaceInviteLink).toHaveBeenCalledWith(42, {
      role: "viewer",
    });
    expect(fixture.manager.leaveWorkspace).toHaveBeenCalledWith(42);
    expect(fixture.deleteCardsForUser).toHaveBeenCalledWith(42, fixture.principal.userId);
    expect(fixture.deleteCardsForUser).toHaveBeenCalledAfter(fixture.manager.leaveWorkspace);
  });

  it("lists and revokes workspace invitations", async () => {
    fixture.manager.listWorkspaceInvitations.mockResolvedValue({ items: [], total: 0 });
    const listed = await listInvitations({
      params: { workspaceId: "42" },
      request: request("/api/workspaces/42/invitations?page=2&page_size=10&include_terminal=true"),
    });
    const revoked = await revokeInvitation({
      params: { workspaceId: "42", invitationId: "7" },
      request: request("/api/workspaces/42/invitations/7", "DELETE"),
    });

    expect(listed.status).toBe(200);
    expect(revoked.status).toBe(204);
    expect(fixture.manager.listWorkspaceInvitations).toHaveBeenCalledWith(42, {
      page: 2,
      page_size: 10,
      include_terminal: true,
    });
    expect(fixture.manager.revokeWorkspaceInvitation).toHaveBeenCalledWith(42, 7);
  });

  it("updates and removes a non-empty member ID", async () => {
    const updated = await updateMember({
      params: { workspaceId: "42", userId: " user-2 " },
      request: request("/api/workspaces/42/members/user-2", "PUT", { role: "viewer" }),
    });
    const removed = await removeMember({
      params: { workspaceId: "42", userId: " user-2 " },
      request: request("/api/workspaces/42/members/user-2", "DELETE"),
    });

    expect(updated.status).toBe(200);
    expect(removed.status).toBe(204);
    expect(fixture.manager.updateWorkspaceMemberRole).toHaveBeenCalledWith(42, "user-2", "viewer");
    expect(fixture.manager.removeWorkspaceMember).toHaveBeenCalledWith(42, "user-2");
    expect(fixture.deleteCardsForUser).toHaveBeenCalledWith(42, "user-2");
    expect(fixture.deleteCardsForUser).toHaveBeenCalledAfter(fixture.manager.removeWorkspaceMember);
  });

  it("keeps successful membership responses when Card cleanup fails", async () => {
    fixture.deleteCardsForUser.mockImplementation(() => {
      throw new Error("disk unavailable");
    });

    const left = await leaveWorkspace({
      params: { workspaceId: "42" },
      request: request("/api/workspaces/42/leave", "POST"),
    });
    const removed = await removeMember({
      params: { workspaceId: "42", userId: "user-2" },
      request: request("/api/workspaces/42/members/user-2", "DELETE"),
    });

    expect(left.status).toBe(200);
    expect(removed.status).toBe(204);
    expect(fixture.loggerError).toHaveBeenCalledTimes(2);
    expect(fixture.loggerError).toHaveBeenCalledWith(
      "card.membership_cleanup_failed",
      expect.objectContaining({
        operation: "leave_workspace",
        workspace_id: "42",
        user_id: fixture.principal.userId,
      }),
    );
    expect(fixture.loggerError).toHaveBeenCalledWith(
      "card.membership_cleanup_failed",
      expect.objectContaining({
        operation: "remove_member",
        workspace_id: "42",
        user_id: "user-2",
      }),
    );
  });

  it("rejects an empty member ID before calling the provider", async () => {
    const response = await removeMember({
      params: { workspaceId: "42", userId: " " },
      request: request("/api/workspaces/42/members/%20", "DELETE"),
    });

    expect(response.status).toBe(400);
    expect(fixture.manager.removeWorkspaceMember).not.toHaveBeenCalled();
  });

  it("lists personal invitations with their pending count", async () => {
    fixture.manager.listMyWorkspaceInvitations.mockResolvedValue({ items: [{ id: 7 }] });
    fixture.manager.countMyPendingWorkspaceInvitations.mockResolvedValue(3);

    const response = await listMine({
      request: request("/api/workspaces/invitations?include_terminal=true"),
    });

    expect(response.status).toBe(200);
    expect(fixture.manager.listMyWorkspaceInvitations).toHaveBeenCalledWith(true);
    expect(fixture.manager.countMyPendingWorkspaceInvitations).toHaveBeenCalledOnce();
    await expect(response.json()).resolves.toEqual({
      success: true,
      data: { items: [{ id: 7 }], pendingCount: 3 },
    });
  });

  it("declines an invitation", async () => {
    const response = await declineInvitation({
      params: { invitationId: "7" },
      request: request("/api/workspaces/invitations/7/decline", "POST"),
    });

    expect(response.status).toBe(204);
    expect(fixture.manager.declineWorkspaceInvitation).toHaveBeenCalledWith(7);
  });

  it("returns authentication errors without invoking a mutation", async () => {
    fixture.requirePrincipal.mockRejectedValue(new Error("expired"));
    fixture.authErrorResponse.mockReturnValue(Response.json({ success: false }, { status: 401 }));

    const response = await leaveWorkspace({
      params: { workspaceId: "42" },
      request: request("/api/workspaces/42/leave", "POST"),
    });

    expect(response.status).toBe(401);
    expect(fixture.manager.leaveWorkspace).not.toHaveBeenCalled();
  });
});
