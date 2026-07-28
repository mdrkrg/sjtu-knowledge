import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  listWorkspaceMembers: vi.fn(),
  listWorkspaceInvitations: vi.fn(),
  listMyWorkspaceInvitations: vi.fn(),
  updateWorkspace: vi.fn(),
  leaveWorkspace: vi.fn(),
  deleteWorkspace: vi.fn(),
  updateWorkspaceMemberRole: vi.fn(),
  removeWorkspaceMember: vi.fn(),
  inviteWorkspaceMember: vi.fn(),
  createWorkspaceInviteLink: vi.fn(),
  revokeWorkspaceInvitation: vi.fn(),
  acceptWorkspaceInvitation: vi.fn(),
  declineWorkspaceInvitation: vi.fn(),
  createWorkspace: vi.fn(),
}));
vi.mock("../api", () => api);

import { controller, workspace } from "./testHelpers";
import { CreateWorkspacePanel, WorkspaceManagementPanel } from "./WorkspaceManagementPanel";

const invitation = {
  id: 7,
  tenant_id: 1,
  tenant_name: "Linear Algebra",
  invitee_user_id: "invitee-1",
  invitee_email: "student@example.com",
  role: "viewer" as const,
  status: "pending" as const,
  expires_at: "2026-08-01T00:00:00.000Z",
  created_at: "2026-07-01T00:00:00.000Z",
};

beforeEach(() => {
  api.listWorkspaceMembers.mockResolvedValue({
    members: [
      {
        user_id: "user-2",
        email: "alice@example.com",
        username: "Alice",
        role: "viewer",
        status: "active",
        joined_at: "2026-01-01T00:00:00.000Z",
      },
    ],
    total: 1,
    page: 1,
    page_size: 10,
  });
  api.listWorkspaceInvitations.mockResolvedValue({ invitations: [invitation], total: 1 });
  api.listMyWorkspaceInvitations.mockResolvedValue({
    invitations: [invitation],
    total: 1,
    pendingCount: 1,
  });
  api.updateWorkspace.mockResolvedValue(undefined);
  api.leaveWorkspace.mockResolvedValue(undefined);
  api.deleteWorkspace.mockResolvedValue(undefined);
  api.updateWorkspaceMemberRole.mockResolvedValue(undefined);
  api.removeWorkspaceMember.mockResolvedValue(undefined);
  api.inviteWorkspaceMember.mockResolvedValue(invitation);
  api.createWorkspaceInviteLink.mockResolvedValue({
    ...invitation,
    id: 8,
    invite_url: "https://example.test/invite/8",
  });
  api.revokeWorkspaceInvitation.mockResolvedValue(undefined);
  api.acceptWorkspaceInvitation.mockResolvedValue({
    workspaceId: "workspace-2",
    activeWorkspaceId: "workspace-2",
  });
  api.declineWorkspaceInvitation.mockResolvedValue(undefined);
  api.createWorkspace.mockResolvedValue({
    workspaceId: "workspace-new",
    activeWorkspaceId: "workspace-new",
  });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn(async () => undefined) },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("WorkspaceManagementPanel", () => {
  it("loads owner management data and saves workspace and member changes", async () => {
    const refreshWorkspaceDirectory = vi.fn(async () => true);
    render(() => (
      <WorkspaceManagementPanel
        controller={controller(workspace(), { refreshWorkspaceDirectory })}
        view="manage"
      />
    ));

    expect(await screen.findByText("Alice")).toBeTruthy();
    expect(screen.getByText("alice@example.com")).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "保存设置" })).toHaveProperty("disabled", false),
    );
    expect(api.listWorkspaceMembers).toHaveBeenCalledWith("workspace-1", {
      page: 1,
      pageSize: 10,
      q: undefined,
    });

    fireEvent.input(screen.getByLabelText("名称"), { target: { value: "Updated course" } });
    fireEvent.input(screen.getByLabelText("描述"), { target: { value: "New description" } });
    fireEvent.click(screen.getByRole("button", { name: "保存设置" }));
    await waitFor(() =>
      expect(api.updateWorkspace).toHaveBeenCalledWith("workspace-1", {
        name: "Updated course",
        description: "New description",
      }),
    );
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "Workspace 已更新。");
    expect(refreshWorkspaceDirectory).toHaveBeenCalledWith("workspace-1");

    fireEvent.input(screen.getByRole("textbox", { name: "搜索成员" }), {
      target: { value: "alice" },
    });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    await waitFor(() =>
      expect(api.listWorkspaceMembers).toHaveBeenLastCalledWith("workspace-1", {
        page: 1,
        pageSize: 10,
        q: "alice",
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "搜索" })).toHaveProperty("disabled", false),
    );

    fireEvent.change(screen.getByRole("combobox", { name: "修改 Alice 的角色" }), {
      target: { value: "contributor" },
    });
    await waitFor(() =>
      expect(api.updateWorkspaceMemberRole).toHaveBeenCalledWith(
        "workspace-1",
        "user-2",
        "contributor",
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "移除 Alice" })).toHaveProperty("disabled", false),
    );
    fireEvent.click(screen.getByRole("button", { name: "移除 Alice" }));
    await waitFor(() =>
      expect(api.removeWorkspaceMember).toHaveBeenCalledWith("workspace-1", "user-2"),
    );
  });

  it("sends invitations, creates and copies links, and revokes pending invites", async () => {
    render(() => <WorkspaceManagementPanel controller={controller(workspace())} view="manage" />);
    await screen.findByText("Alice");
    fireEvent.input(screen.getByLabelText("邮箱"), { target: { value: "new@example.com" } });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /发送邀请/ })).toHaveProperty("disabled", false),
    );

    fireEvent.change(screen.getByLabelText("角色"), { target: { value: "contributor" } });
    fireEvent.input(screen.getByLabelText("留言"), { target: { value: "Join the class" } });
    fireEvent.click(screen.getByRole("button", { name: /发送邀请/ }));
    await waitFor(() =>
      expect(api.inviteWorkspaceMember).toHaveBeenCalledWith("workspace-1", {
        email: "new@example.com",
        role: "contributor",
        message: "Join the class",
      }),
    );
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "邀请已发送。");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /创建链接/ })).toHaveProperty("disabled", false),
    );

    fireEvent.click(screen.getByRole("button", { name: /创建链接/ }));
    const link = await screen.findByRole("textbox", { name: "邀请链接" });
    expect(link).toHaveProperty("value", "https://example.test/invite/8");
    fireEvent.click(screen.getByRole("button", { name: "复制邀请链接" }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("https://example.test/invite/8");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "撤销" })).toHaveProperty("disabled", false),
    );

    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    await waitFor(() =>
      expect(api.revokeWorkspaceInvitation).toHaveBeenCalledWith("workspace-1", 7),
    );
  });

  it("selects the invitation link when the Clipboard API fails", async () => {
    const writeText = vi.fn(async () => Promise.reject(new Error("denied")));
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    render(() => <WorkspaceManagementPanel controller={controller(workspace())} view="manage" />);
    await screen.findByText("Alice");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /创建链接/ })).toHaveProperty("disabled", false),
    );

    fireEvent.click(screen.getByRole("button", { name: /创建链接/ }));
    const link = (await screen.findByRole("textbox", { name: "邀请链接" })) as HTMLInputElement;
    fireEvent.click(screen.getByRole("button", { name: "复制邀请链接" }));

    expect(await screen.findByRole("status")).toHaveProperty(
      "textContent",
      "无法自动复制，链接已选中，请使用系统复制命令。",
    );
    expect(document.activeElement).toBe(link);
    expect(link.selectionStart).toBe(0);
    expect(link.selectionEnd).toBe(link.value.length);
  });

  it("accepts and declines invitations from the invitation inbox", async () => {
    const refreshWorkspaceDirectory = vi.fn(async () => true);
    const view = render(() => (
      <WorkspaceManagementPanel
        controller={controller(workspace(), { refreshWorkspaceDirectory })}
        view="invitations"
      />
    ));
    expect(await screen.findByText("1 个待处理邀请")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "接受" }));
    await waitFor(() => expect(api.acceptWorkspaceInvitation).toHaveBeenCalledWith(7));
    expect(refreshWorkspaceDirectory).toHaveBeenCalledWith("workspace-2");
    view.unmount();

    render(() => (
      <WorkspaceManagementPanel controller={controller(workspace())} view="invitations" />
    ));
    await screen.findByText("1 个待处理邀请");
    fireEvent.click(screen.getByRole("button", { name: "拒绝" }));
    await waitFor(() => expect(api.declineWorkspaceInvitation).toHaveBeenCalledWith(7));
  });

  it("disables deleting the active workspace and explains how to proceed", async () => {
    render(() => <WorkspaceManagementPanel controller={controller(workspace())} view="manage" />);
    await screen.findByText("Alice");

    const deleteButton = screen.getByRole("button", { name: "删除 Workspace" });
    expect(deleteButton).toHaveProperty("disabled", true);
    expect(screen.getByText("请先切换到其他 Workspace，再删除此 Workspace。")).toBeTruthy();
    fireEvent.click(deleteButton);
    expect(api.deleteWorkspace).not.toHaveBeenCalled();
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it("shows permission guidance rather than member commands to viewers", () => {
    render(() => (
      <WorkspaceManagementPanel
        controller={controller(workspace({ role: "viewer" }))}
        view="manage"
      />
    ));
    expect(screen.getByText("只有所有者和管理员可以管理成员与邀请。")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /发送邀请/ })).toBeNull();
  });
});

describe("CreateWorkspacePanel", () => {
  it("creates and enters a named workspace", async () => {
    const refreshWorkspaceDirectory = vi.fn(async () => true);
    render(() => (
      <CreateWorkspacePanel controller={controller(undefined, { refreshWorkspaceDirectory })} />
    ));
    const create = screen.getByRole("button", { name: /创建并进入/ });
    expect(create).toHaveProperty("disabled", true);
    fireEvent.input(screen.getByLabelText("新 Workspace 名称"), {
      target: { value: "New workspace" },
    });
    fireEvent.input(screen.getByLabelText("新 Workspace 描述"), {
      target: { value: "A shared space" },
    });
    fireEvent.click(create);
    await waitFor(() =>
      expect(api.createWorkspace).toHaveBeenCalledWith({
        name: "New workspace",
        description: "A shared space",
      }),
    );
    await waitFor(() => expect(refreshWorkspaceDirectory).toHaveBeenCalledWith("workspace-new"));
    await waitFor(() =>
      expect(screen.getByLabelText("新 Workspace 名称")).toHaveProperty("value", ""),
    );
  });

  it("surfaces workspace creation failures", async () => {
    api.createWorkspace.mockRejectedValueOnce(new Error("Name already exists"));
    render(() => <CreateWorkspacePanel controller={controller()} />);
    fireEvent.input(screen.getByLabelText("新 Workspace 名称"), {
      target: { value: "Duplicate" },
    });
    fireEvent.click(screen.getByRole("button", { name: /创建并进入/ }));
    expect((await screen.findByRole("alert")).textContent).toBe("Name already exists");
  });
});
