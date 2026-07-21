import { BookOpen, RefreshCw } from "lucide-solid";
import type { JSX } from "solid-js";
import { Show } from "solid-js";
import { Button } from "@/components/ui";
import type { WorkspaceUser } from "@/shared/contracts";

interface WorkspaceShellProps {
  header: JSX.Element;
  library: JSX.Element;
  conversation: JSX.Element;
  rightPanel: JSX.Element;
  syncStatus: "idle" | "syncing";
  syncLabel: string;
  onSync(): void;
  user: WorkspaceUser | null;
  canCreateWorkspace: boolean;
}

export function WorkspaceShell(props: WorkspaceShellProps) {
  return (
    <main class="workspace-page">
      <header class="workspace-topbar">
        <div class="workspace-brand">
          <span class="workspace-brand-mark" aria-hidden="true">
            <BookOpen size={18} />
          </span>
          <div>
            <h1>智能课程资料 AI 助手</h1>
          </div>
        </div>
        <div class="workspace-topbar-actions">
          <Show when={props.user}>
            {(user) => (
              <div class="workspace-account-summary">
                <Show
                  when={user().avatar}
                  fallback={
                    <span class="workspace-avatar">
                      {user().username.slice(0, 2).toUpperCase()}
                    </span>
                  }
                >
                  <img class="workspace-avatar" src={user().avatar} alt="" />
                </Show>
                <span>
                  {user().username}
                  <small>{user().email}</small>
                </span>
                <Show when={user().isSystemAdmin}>
                  <span class="workspace-status">系统管理员</span>
                </Show>
                <Show when={user().canAccessAllWorkspaces}>
                  <span class="workspace-status">可访问全部工作区</span>
                </Show>
                <Show when={props.canCreateWorkspace}>
                  <span class="workspace-status">可创建工作区</span>
                </Show>
              </div>
            )}
          </Show>
          <span class="workspace-connection-status">{props.syncLabel}</span>
          <Button
            variant="outline"
            size="sm"
            loading={props.syncStatus === "syncing"}
            onClick={props.onSync}
          >
            <RefreshCw size={16} />
            <span class="workspace-sync-label">同步 Canvas</span>
          </Button>
        </div>
      </header>
      <div class="workspace-grid">
        {props.library}
        <section class="workspace-card workspace-conversation-pane min-w-0">
          {props.header}
          {props.conversation}
        </section>
        {props.rightPanel}
      </div>
    </main>
  );
}
