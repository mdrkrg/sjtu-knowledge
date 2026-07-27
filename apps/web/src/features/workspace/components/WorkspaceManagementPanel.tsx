import { ChevronLeft, ChevronRight, Copy, Link, Mail, Plus, Trash2, UserMinus } from "lucide-solid";
import type { JSX } from "solid-js";
import { createEffect, createSignal, For, on, Show } from "solid-js";
import type {
  MyWorkspaceInvitations,
  WorkspaceInvitation,
  WorkspaceInvitationPage,
  WorkspaceMemberPage,
  WorkspaceRole,
} from "@/shared/contracts";
import { canGrantWorkspaceRole, grantableWorkspaceRoles } from "@/shared/workspacePermissions";
import * as backend from "../api";
import type { WorkspaceController } from "../workspaceControllerTypes";

const PAGE_SIZE = 10;
const ROLE_LABEL: Record<WorkspaceRole, string> = {
  owner: "所有者",
  admin: "管理员",
  contributor: "贡献者",
  viewer: "只读",
};

interface Props {
  controller: WorkspaceController;
  view: "manage" | "invitations";
}

function message(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function WorkspaceManagementPanel(props: Props) {
  const workspace = () => props.controller.activeWorkspace();
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [notice, setNotice] = createSignal<string | null>(null);
  const [workspaceName, setWorkspaceName] = createSignal("");
  const [workspaceDescription, setWorkspaceDescription] = createSignal("");
  const [members, setMembers] = createSignal<WorkspaceMemberPage | null>(null);
  const [memberPage, setMemberPage] = createSignal(1);
  const [memberQuery, setMemberQuery] = createSignal("");
  const [invitations, setInvitations] = createSignal<WorkspaceInvitationPage | null>(null);
  const [invitationPage, setInvitationPage] = createSignal(1);
  const [email, setEmail] = createSignal("");
  const [inviteRole, setInviteRole] = createSignal<WorkspaceRole>("viewer");
  const [inviteMessage, setInviteMessage] = createSignal("");
  const [createdLink, setCreatedLink] = createSignal("");
  const [myInvitations, setMyInvitations] = createSignal<MyWorkspaceInvitations | null>(null);
  let createdLinkInput: HTMLInputElement | undefined;

  const run = async (operation: () => Promise<void>, fallback: string) => {
    if (busy()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await operation();
    } catch (caught) {
      setError(message(caught, fallback));
    } finally {
      setBusy(false);
    }
  };
  const copyCreatedLink = async () => {
    setNotice(null);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable");
      await navigator.clipboard.writeText(createdLink());
      setNotice("邀请链接已复制。");
    } catch {
      createdLinkInput?.focus();
      createdLinkInput?.select();
      setNotice("无法自动复制，链接已选中，请使用系统复制命令。");
    }
  };
  const loadMembers = async () => {
    const current = workspace();
    if (!current || !["owner", "admin"].includes(current.role)) {
      setMembers(null);
      return;
    }
    setMembers(
      await backend.listWorkspaceMembers(current.id, {
        page: memberPage(),
        pageSize: PAGE_SIZE,
        q: memberQuery().trim() || undefined,
      }),
    );
  };
  const loadInvitations = async () => {
    const current = workspace();
    if (!current || !["owner", "admin"].includes(current.role)) {
      setInvitations(null);
      return;
    }
    setInvitations(await backend.listWorkspaceInvitations(current.id, invitationPage(), PAGE_SIZE));
  };
  const loadMyInvitations = async (): Promise<void> => {
    setMyInvitations(await backend.listMyWorkspaceInvitations());
  };

  createEffect(
    on(
      () => [props.view, workspace()?.id] as const,
      ([view, workspaceId]) => {
        const current = workspace();
        setWorkspaceName(current?.name ?? "");
        setWorkspaceDescription(current?.description ?? "");
        setMemberPage(1);
        setInvitationPage(1);
        setMembers(null);
        setInvitations(null);
        setCreatedLink("");
        setInviteRole("viewer");
        if (view === "manage" && workspaceId && ["owner", "admin"].includes(current?.role ?? ""))
          void run(
            async () => Promise.all([loadMembers(), loadInvitations()]).then(() => undefined),
            "加载管理数据失败。",
          );
        if (view === "invitations") void run(loadMyInvitations, "加载邀请收件箱失败。");
      },
    ),
  );
  createEffect(
    on(memberPage, () => {
      if (props.view === "manage" && members()) void run(loadMembers, "加载成员失败。");
    }),
  );
  createEffect(
    on(invitationPage, () => {
      if (props.view === "manage" && invitations()) void run(loadInvitations, "加载邀请失败。");
    }),
  );

  const workspaceSettings = () => (
    <section class="workspace-management-section">
      <h3>Workspace 设置</h3>
      <Show
        when={workspace()}
        fallback={<p class="workspace-empty">创建或接受邀请后即可管理 workspace。</p>}
      >
        {(current) => (
          <>
            <Show when={current().role === "owner"}>
              <label>
                名称
                <input
                  class="workspace-input"
                  value={workspaceName()}
                  onInput={(event) => setWorkspaceName(event.currentTarget.value)}
                />
              </label>
              <label>
                描述
                <textarea
                  class="workspace-input"
                  rows={3}
                  value={workspaceDescription()}
                  onInput={(event) => setWorkspaceDescription(event.currentTarget.value)}
                />
              </label>
              <button
                class="workspace-management-primary"
                type="button"
                disabled={busy() || !workspaceName().trim()}
                onClick={() =>
                  void run(async () => {
                    await backend.updateWorkspace(current().id, {
                      name: workspaceName(),
                      description: workspaceDescription(),
                    });
                    await props.controller.refreshWorkspaceDirectory(current().id);
                    setNotice("Workspace 已更新。");
                  }, "更新 workspace 失败。")
                }
              >
                保存设置
              </button>
            </Show>
            <div class="workspace-management-danger">
              <button
                type="button"
                disabled={busy()}
                onClick={() => {
                  if (!window.confirm(`确认退出 ${current().name}？`)) return;
                  void run(async () => {
                    await backend.leaveWorkspace(current().id);
                    await props.controller.refreshWorkspaceDirectory();
                  }, "退出 workspace 失败。");
                }}
              >
                退出 Workspace
              </button>
              <Show when={current().role === "owner"}>
                <button
                  type="button"
                  disabled={busy()}
                  onClick={() => {
                    if (!window.confirm(`永久删除 ${current().name}？此操作不可撤销。`)) return;
                    void run(async () => {
                      await backend.deleteWorkspace(current().id);
                      await props.controller.refreshWorkspaceDirectory();
                    }, "删除 workspace 失败。");
                  }}
                >
                  <Trash2 size={14} /> 删除 Workspace
                </button>
              </Show>
            </div>
          </>
        )}
      </Show>
    </section>
  );

  const memberManagement = () => (
    <Show
      when={workspace() && ["owner", "admin"].includes(workspace()?.role ?? "")}
      fallback={<p class="workspace-empty">只有所有者和管理员可以管理成员与邀请。</p>}
    >
      <section class="workspace-management-section">
        <h3>成员</h3>
        <form
          class="workspace-management-search"
          onSubmit={(event) => {
            event.preventDefault();
            setMemberPage(1);
            void run(loadMembers, "搜索成员失败。");
          }}
        >
          <input
            class="workspace-input"
            aria-label="搜索成员"
            placeholder="邮箱、用户名或用户 ID"
            value={memberQuery()}
            onInput={(event) => setMemberQuery(event.currentTarget.value)}
          />
          <button type="submit" disabled={busy()}>
            搜索
          </button>
        </form>
        <For each={members()?.members ?? []}>
          {(member) => (
            <article class="workspace-management-row">
              <div>
                <strong>{member.username || member.email}</strong>
                <small>{member.email}</small>
              </div>
              <div class="workspace-management-row-actions">
                <select
                  aria-label={`修改 ${member.username || member.email} 的角色`}
                  value={member.role}
                  disabled={busy() || !canGrantWorkspaceRole(workspace()?.role ?? "", member.role)}
                  onChange={(event) => {
                    const role = event.currentTarget.value as WorkspaceRole;
                    void run(async () => {
                      await backend.updateWorkspaceMemberRole(
                        workspace()?.id ?? "",
                        member.user_id,
                        role,
                      );
                      await loadMembers();
                    }, "修改角色失败。");
                  }}
                >
                  <For each={grantableWorkspaceRoles(workspace()?.role ?? "")}>
                    {(role) => <option value={role}>{ROLE_LABEL[role]}</option>}
                  </For>
                </select>
                <button
                  type="button"
                  aria-label={`移除 ${member.username || member.email}`}
                  disabled={busy() || !canGrantWorkspaceRole(workspace()?.role ?? "", member.role)}
                  onClick={() => {
                    if (!window.confirm(`移除 ${member.email}？`)) return;
                    void run(async () => {
                      await backend.removeWorkspaceMember(workspace()?.id ?? "", member.user_id);
                      await loadMembers();
                    }, "移除成员失败。");
                  }}
                >
                  <UserMinus size={14} />
                </button>
              </div>
            </article>
          )}
        </For>
        <Pagination
          page={memberPage()}
          total={members()?.total ?? 0}
          setPage={setMemberPage}
          disabled={busy()}
        />
      </section>
      <section class="workspace-management-section">
        <h3>邀请成员</h3>
        <label>
          邮箱
          <input
            class="workspace-input"
            type="email"
            value={email()}
            onInput={(event) => setEmail(event.currentTarget.value)}
          />
        </label>
        <RoleAndMessage
          role={inviteRole()}
          setRole={setInviteRole}
          message={inviteMessage()}
          setMessage={setInviteMessage}
          actor={workspace()?.role ?? ""}
        />
        <div class="workspace-management-actions">
          <button
            class="workspace-management-primary"
            type="button"
            disabled={busy() || !email().trim()}
            onClick={() =>
              void run(async () => {
                await backend.inviteWorkspaceMember(workspace()?.id ?? "", {
                  email: email(),
                  role: inviteRole(),
                  message: inviteMessage() || undefined,
                });
                setEmail("");
                await loadInvitations();
                setNotice("邀请已发送。");
              }, "发送邀请失败。")
            }
          >
            <Mail size={14} /> 发送邀请
          </button>
          <button
            type="button"
            disabled={busy()}
            onClick={() =>
              void run(async () => {
                const invitation = await backend.createWorkspaceInviteLink(workspace()?.id ?? "", {
                  role: inviteRole(),
                  message: inviteMessage() || undefined,
                });
                setCreatedLink(invitation.invite_url ?? "");
                await loadInvitations();
              }, "创建邀请链接失败。")
            }
          >
            <Link size={14} /> 创建链接
          </button>
        </div>
        <Show when={createdLink()}>
          <div class="workspace-management-link">
            <input
              ref={createdLinkInput}
              class="workspace-input"
              readonly
              value={createdLink()}
              aria-label="邀请链接"
            />
            <button type="button" aria-label="复制邀请链接" onClick={() => void copyCreatedLink()}>
              <Copy size={14} />
            </button>
          </div>
        </Show>
      </section>
      <section class="workspace-management-section">
        <h3>待处理邀请</h3>
        <For
          each={invitations()?.invitations ?? []}
          fallback={<p class="workspace-empty">没有待处理邀请。</p>}
        >
          {(invitation) => (
            <InvitationRow invitation={invitation}>
              <button
                type="button"
                disabled={
                  busy() ||
                  invitation.status !== "pending" ||
                  !canGrantWorkspaceRole(workspace()?.role ?? "", invitation.role)
                }
                onClick={() =>
                  void run(async () => {
                    await backend.revokeWorkspaceInvitation(workspace()?.id ?? "", invitation.id);
                    await loadInvitations();
                  }, "撤销邀请失败。")
                }
              >
                撤销
              </button>
            </InvitationRow>
          )}
        </For>
        <Pagination
          page={invitationPage()}
          total={invitations()?.total ?? 0}
          setPage={setInvitationPage}
          disabled={busy()}
        />
      </section>
    </Show>
  );

  return (
    <div class="workspace-management-panel">
      <Show when={error()}>
        {(value) => (
          <p role="alert" class="workspace-management-error">
            {value()}
          </p>
        )}
      </Show>
      <Show when={notice()}>
        {(value) => (
          <p role="status" class="workspace-management-notice">
            {value()}
          </p>
        )}
      </Show>
      <Show
        when={props.view === "manage"}
        fallback={
          <section class="workspace-management-section">
            <h3>我的邀请</h3>
            <p class="workspace-management-hint">
              {myInvitations()?.pendingCount ?? 0} 个待处理邀请
            </p>
            <For
              each={myInvitations()?.invitations ?? []}
              fallback={<p class="workspace-empty">当前没有邀请。</p>}
            >
              {(invitation) => (
                <InvitationRow invitation={invitation}>
                  <Show when={invitation.status === "pending"}>
                    <button
                      class="workspace-management-primary"
                      type="button"
                      disabled={busy()}
                      onClick={() =>
                        void run(async () => {
                          const result = await backend.acceptWorkspaceInvitation(invitation.id);
                          await props.controller.refreshWorkspaceDirectory(result.workspaceId);
                          await loadMyInvitations();
                        }, "接受邀请失败。")
                      }
                    >
                      接受
                    </button>
                    <button
                      type="button"
                      disabled={busy()}
                      onClick={() =>
                        void run(async () => {
                          await backend.declineWorkspaceInvitation(invitation.id);
                          await loadMyInvitations();
                        }, "拒绝邀请失败。")
                      }
                    >
                      拒绝
                    </button>
                  </Show>
                </InvitationRow>
              )}
            </For>
          </section>
        }
      >
        {workspaceSettings()}
        {memberManagement()}
      </Show>
    </div>
  );
}

function RoleAndMessage(props: {
  role: WorkspaceRole;
  setRole(role: WorkspaceRole): void;
  message: string;
  setMessage(message: string): void;
  actor: string;
}) {
  return (
    <>
      <label>
        角色
        <select
          class="workspace-input"
          value={props.role}
          onChange={(event) => props.setRole(event.currentTarget.value as WorkspaceRole)}
        >
          <For each={grantableWorkspaceRoles(props.actor)}>
            {(role) => <option value={role}>{ROLE_LABEL[role]}</option>}
          </For>
        </select>
      </label>
      <label>
        留言
        <textarea
          class="workspace-input"
          rows={2}
          value={props.message}
          onInput={(event) => props.setMessage(event.currentTarget.value)}
        />
      </label>
    </>
  );
}

function InvitationRow(props: { invitation: WorkspaceInvitation; children: JSX.Element }) {
  return (
    <article class="workspace-management-row">
      <div>
        <strong>
          {props.invitation.tenant_name || props.invitation.invitee_email || "邀请链接"}
        </strong>
        <small>
          {ROLE_LABEL[props.invitation.role]} · {props.invitation.status} · 到期于{" "}
          {new Date(props.invitation.expires_at).toLocaleDateString()}
        </small>
      </div>
      <div class="workspace-management-row-actions">{props.children}</div>
    </article>
  );
}

function Pagination(props: {
  page: number;
  total: number;
  setPage(page: number): void;
  disabled: boolean;
}) {
  const pages = () => Math.max(1, Math.ceil(props.total / PAGE_SIZE));
  return (
    <Show when={props.total > PAGE_SIZE}>
      <div class="workspace-management-pagination">
        <button
          type="button"
          aria-label="上一页"
          disabled={props.disabled || props.page <= 1}
          onClick={() => props.setPage(props.page - 1)}
        >
          <ChevronLeft size={14} />
        </button>
        <span>
          {props.page} / {pages()}
        </span>
        <button
          type="button"
          aria-label="下一页"
          disabled={props.disabled || props.page >= pages()}
          onClick={() => props.setPage(props.page + 1)}
        >
          <ChevronRight size={14} />
        </button>
      </div>
    </Show>
  );
}

export function CreateWorkspacePanel(props: { controller: WorkspaceController }) {
  const [name, setName] = createSignal("");
  const [description, setDescription] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  return (
    <section class="workspace-management-section">
      <h3>创建 Workspace</h3>
      <label>
        新 Workspace 名称
        <input
          class="workspace-input"
          value={name()}
          onInput={(event) => setName(event.currentTarget.value)}
        />
      </label>
      <label>
        新 Workspace 描述
        <textarea
          class="workspace-input"
          rows={2}
          value={description()}
          onInput={(event) => setDescription(event.currentTarget.value)}
        />
      </label>
      <button
        class="workspace-management-primary"
        type="button"
        disabled={busy() || !name().trim()}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const result = await backend.createWorkspace({
              name: name(),
              description: description() || undefined,
            });
            await props.controller.refreshWorkspaceDirectory(result.workspaceId);
            setName("");
            setDescription("");
          } catch (caught) {
            setError(message(caught, "创建 workspace 失败。"));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Plus size={14} /> 创建并进入
      </button>
      <Show when={error()}>
        {(value) => (
          <p role="alert" class="workspace-management-error">
            {value()}
          </p>
        )}
      </Show>
    </section>
  );
}
