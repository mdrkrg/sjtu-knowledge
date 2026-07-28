import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  authMe: vi.fn(),
  switchWorkspace: vi.fn(),
  withWorkspace: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  removeWorkspace: vi.fn(),
  leave: vi.fn(),
  getWorkspace: vi.fn(),
  listMembers: vi.fn(),
  updateMemberRole: vi.fn(),
  removeMember: vi.fn(),
  listInvitations: vi.fn(),
  inviteMember: vi.fn(),
  revokeInvitation: vi.fn(),
  createInviteLink: vi.fn(),
  listMyInvitations: vi.fn(),
  countMyPendingInvitations: vi.fn(),
  acceptInvitation: vi.fn(),
  declineInvitation: vi.fn(),
}));

vi.mock("@sjtu-knowledge/weknora-sdk", async (importOriginal) => {
  const original = await importOriginal<typeof import("@sjtu-knowledge/weknora-sdk")>();
  const workspaces = {
    create: fixture.create,
    update: fixture.update,
    delete: fixture.removeWorkspace,
    leave: fixture.leave,
    get: fixture.getWorkspace,
    listMembers: fixture.listMembers,
    updateMemberRole: fixture.updateMemberRole,
    removeMember: fixture.removeMember,
    listInvitations: fixture.listInvitations,
    inviteMember: fixture.inviteMember,
    revokeInvitation: fixture.revokeInvitation,
    createInviteLink: fixture.createInviteLink,
    listMyInvitations: fixture.listMyInvitations,
    countMyPendingInvitations: fixture.countMyPendingInvitations,
    acceptInvitation: fixture.acceptInvitation,
    declineInvitation: fixture.declineInvitation,
  };
  const client = {
    auth: { me: fixture.authMe },
    workspaces,
    withWorkspace: fixture.withWorkspace,
    knowledgeBases: {},
    knowledge: {},
    search: {},
  };
  class WeKnoraSession {
    client = client;
    switchWorkspace = fixture.switchWorkspace;
  }
  return { ...original, WeKnoraSession };
});

import { RequestWeKnoraManager } from "./client";
import { ActiveWorkspaceDeleteForbiddenError, WorkspaceAuthorizationError } from "./errors";

const principal = { userId: "user-1", sessionId: "session-1", tokenProvider: {} as never };
const membership = (tenantId: number, role: string) => ({
  tenant_id: tenantId,
  tenant_name: `Workspace ${tenantId}`,
  role,
});
const current = (memberships = [membership(42, "owner"), membership(7, "viewer")]) => ({
  user: {
    id: "user-1",
    username: "alice",
    email: "alice@example.com",
    avatar: "",
    can_access_all_tenants: false,
    is_system_admin: false,
  },
  tenant: {
    id: 42,
    name: "Course",
    description: "Notes",
    status: "active",
    business: "teaching",
    storage_quota: 100,
    storage_used: 5,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z",
  },
  memberships,
  tenant_required: false,
  capabilities: { can_create_tenant: true },
});

beforeEach(() => {
  vi.clearAllMocks();
  process.env.WEKNORA_BASE_URL = "https://weknora.test";
  fixture.authMe.mockResolvedValue(current());
  fixture.withWorkspace.mockReturnValue({
    auth: { me: fixture.authMe },
    workspaces: {
      update: fixture.update,
      delete: fixture.removeWorkspace,
      leave: fixture.leave,
      get: fixture.getWorkspace,
      listMembers: fixture.listMembers,
      updateMemberRole: fixture.updateMemberRole,
      removeMember: fixture.removeMember,
      listInvitations: fixture.listInvitations,
      inviteMember: fixture.inviteMember,
      revokeInvitation: fixture.revokeInvitation,
      createInviteLink: fixture.createInviteLink,
    },
    knowledgeBases: {},
    knowledge: {},
    search: {},
  });
  fixture.switchWorkspace.mockResolvedValue({
    auth: { me: fixture.authMe },
    knowledgeBases: {},
    knowledge: {},
    search: {},
  });
  fixture.getWorkspace.mockImplementation(() => Promise.resolve(current().tenant));
});

describe("request-scoped workspace manager", () => {
  it("rejects an authenticated identity mismatch", async () => {
    fixture.authMe.mockResolvedValue({ ...current(), user: { ...current().user, id: "other" } });
    await expect(new RequestWeKnoraManager(principal).getCurrentUser()).rejects.toThrow(
      "Authenticated user mismatch",
    );
  });

  it("authorizes and scopes a workspace service", async () => {
    const manager = new RequestWeKnoraManager(principal);
    const service = await manager.getWorkspaceService(42);
    expect(service.workspaceId).toBe(42);
    expect(fixture.switchWorkspace).toHaveBeenCalledWith(42);
  });

  it("rejects absent and inconsistent workspace memberships", async () => {
    fixture.authMe.mockResolvedValueOnce(current([membership(7, "viewer")]));
    await expect(new RequestWeKnoraManager(principal).getWorkspaceService(42)).rejects.toThrow(
      "Workspace not found: 42",
    );

    fixture.authMe
      .mockResolvedValueOnce(current())
      .mockResolvedValueOnce({ ...current(), tenant: { ...current().tenant, id: 7 } });
    await expect(new RequestWeKnoraManager(principal).getWorkspaceService(42)).rejects.toThrow(
      "Workspace not found: 42",
    );
  });

  it("rejects deleting the active workspace before calling the provider", async () => {
    const manager = new RequestWeKnoraManager(principal);

    await expect(manager.deleteWorkspace(42)).rejects.toBeInstanceOf(
      ActiveWorkspaceDeleteForbiddenError,
    );
    expect(fixture.withWorkspace).not.toHaveBeenCalled();
    expect(fixture.removeWorkspace).not.toHaveBeenCalled();
    expect(fixture.switchWorkspace).not.toHaveBeenCalled();
  });

  it("creates, updates, and deletes a non-active owner workspace without switching", async () => {
    fixture.create.mockResolvedValue({ id: 99 });
    const manager = new RequestWeKnoraManager(principal);

    await expect(manager.createWorkspace({ name: "New" })).resolves.toBe(99);
    await manager.updateWorkspace(42, { name: "Renamed" });
    fixture.authMe.mockResolvedValue({ ...current(), tenant: { ...current().tenant, id: 7 } });
    await manager.deleteWorkspace(42);

    expect(fixture.create).toHaveBeenCalledWith({ name: "New" });
    expect(fixture.update).toHaveBeenCalledWith({ name: "Renamed" });
    expect(fixture.withWorkspace).toHaveBeenLastCalledWith(42);
    expect(fixture.removeWorkspace).toHaveBeenCalledOnce();
    expect(fixture.switchWorkspace).toHaveBeenCalledTimes(1);
    expect(fixture.switchWorkspace).toHaveBeenCalledWith(99);
  });

  it("enforces workspace creation and owner-only mutations", async () => {
    fixture.authMe.mockResolvedValue({
      ...current([membership(42, "viewer")]),
      capabilities: { can_create_tenant: false },
    });
    const manager = new RequestWeKnoraManager(principal);

    await expect(manager.createWorkspace({ name: "New" })).rejects.toBeInstanceOf(
      WorkspaceAuthorizationError,
    );
    await expect(manager.updateWorkspace(42, { name: "No" })).rejects.toBeInstanceOf(
      WorkspaceAuthorizationError,
    );
  });

  it("lists, updates, and removes members using actor role constraints", async () => {
    fixture.listMembers
      .mockResolvedValueOnce({ members: [], total: 101, page: 1, page_size: 100 })
      .mockResolvedValueOnce({
        members: [{ user_id: "user-2", role: "viewer" }],
        total: 101,
        page: 2,
        page_size: 100,
      });
    const manager = new RequestWeKnoraManager(principal);

    await manager.listWorkspaceMembers(42, { page: 1, page_size: 20 });
    await manager.updateWorkspaceMemberRole(42, "user-2", "contributor");
    fixture.listMembers.mockResolvedValueOnce({
      members: [{ user_id: "user-2", role: "viewer" }],
      total: 1,
      page: 1,
      page_size: 100,
    });
    await manager.removeWorkspaceMember(42, "user-2");

    expect(fixture.updateMemberRole).toHaveBeenCalledWith("user-2", "contributor");
    expect(fixture.removeMember).toHaveBeenCalledWith("user-2");
  });

  it("fails when a member cannot be found", async () => {
    fixture.listMembers.mockResolvedValue({ members: [], total: 0, page: 1, page_size: 100 });
    await expect(
      new RequestWeKnoraManager(principal).removeWorkspaceMember(42, "missing"),
    ).rejects.toThrow("Workspace member not found: missing");
  });

  it("leaves a workspace and activates a fallback membership", async () => {
    await new RequestWeKnoraManager(principal).leaveWorkspace(42);
    expect(fixture.leave).toHaveBeenCalledOnce();
    expect(fixture.switchWorkspace).toHaveBeenCalledWith(7);
  });

  it("manages workspace invitations and enforces grantable roles", async () => {
    fixture.listInvitations.mockResolvedValue({
      invitations: [{ id: 9, role: "viewer" }],
      total: 1,
      page: 1,
      page_size: 100,
    });
    fixture.inviteMember.mockResolvedValue({ id: 10 });
    fixture.createInviteLink.mockResolvedValue({ id: 11 });
    const manager = new RequestWeKnoraManager(principal);

    await manager.listWorkspaceInvitations(42, { page: 1, page_size: 20 });
    await manager.inviteWorkspaceMember(42, { email: "a@example.com", role: "viewer" });
    await manager.revokeWorkspaceInvitation(42, 9);
    await manager.createWorkspaceInviteLink(42, { role: "viewer" });

    expect(fixture.revokeInvitation).toHaveBeenCalledWith(9);
    expect(fixture.createInviteLink).toHaveBeenCalledWith({ role: "viewer" });
  });

  it("fails when an invitation cannot be found", async () => {
    fixture.listInvitations.mockResolvedValue({
      invitations: [],
      total: 0,
      page: 1,
      page_size: 100,
    });
    await expect(
      new RequestWeKnoraManager(principal).revokeWorkspaceInvitation(42, 99),
    ).rejects.toThrow("Workspace invitation not found: 99");
  });

  it("lists, counts, accepts, and declines personal invitations", async () => {
    fixture.listMyInvitations.mockResolvedValue({ invitations: [] });
    fixture.countMyPendingInvitations.mockResolvedValue(2);
    fixture.acceptInvitation.mockResolvedValue({ tenant_id: 42 });
    const manager = new RequestWeKnoraManager(principal);

    await manager.listMyWorkspaceInvitations(true);
    await expect(manager.countMyPendingWorkspaceInvitations()).resolves.toBe(2);
    await manager.acceptWorkspaceInvitation(7);
    await manager.declineWorkspaceInvitation(8);

    expect(fixture.listMyInvitations).toHaveBeenCalledWith({ include_terminal: true });
    expect(fixture.switchWorkspace).toHaveBeenCalledWith(42);
    expect(fixture.declineInvitation).toHaveBeenCalledWith(8);
  });

  it("hydrates a workspace directory and chooses a valid active workspace", async () => {
    fixture.getWorkspace.mockImplementation(async () => current().tenant);
    const directory = await new RequestWeKnoraManager(principal).getWorkspaceDirectory();

    expect(directory).toMatchObject({
      activeWorkspaceId: "42",
      user: { id: "user-1", username: "alice" },
      tenantRequired: false,
      canCreateWorkspace: true,
    });
    expect(directory.workspaces).toHaveLength(2);
  });
});
