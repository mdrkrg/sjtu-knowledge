import { Menu } from "@ark-ui/solid";
import type { JSX } from "solid-js";
import { Show } from "solid-js";
import type { AccountActions } from "@/features/auth/AuthGate";
import { BookOpen, ChevronDown, LogOut } from "@/lib/lucide";
import type { AuthMethod, WorkspaceUser } from "@/shared/contracts";

interface WorkspaceShellProps {
  header: JSX.Element;
  workspaceSwitcher: JSX.Element;
  canvasActions?: JSX.Element;
  helpAction?: JSX.Element;

  library: JSX.Element;
  conversation: JSX.Element;
  rightPanel: JSX.Element;
  user: WorkspaceUser | null;
  authMethod: AuthMethod | null;
  accountActions: AccountActions;
}

export function WorkspaceShell(props: WorkspaceShellProps) {
  // A course launch mints the session and owns the account, so that session
  // gets a static identity: who you are, with no standalone session action.
  const isLti = () => props.authMethod === "lti";
  const avatar = (user: WorkspaceUser) => (
    <Show
      when={user.avatar}
      fallback={
        <span class="workspace-avatar" aria-hidden="true">
          {user.username.slice(0, 2).toUpperCase()}
        </span>
      }
    >
      <img class="workspace-avatar" src={user.avatar} alt="" />
    </Show>
  );
  return (
    <main class="workspace-page">
      <header class="workspace-topbar">
        <div class="workspace-brand">
          <span class="workspace-brand-mark" aria-hidden="true">
            <BookOpen size={18} />
          </span>
          <div>
            <h1>课程资料 AI 助手</h1>
          </div>
        </div>
        {props.workspaceSwitcher}
        <div class="workspace-topbar-actions">
          {props.helpAction}
          {props.canvasActions}

          <Show when={props.user}>
            {(user) => (
              <div class="workspace-account">
                <Show
                  when={!isLti()}
                  fallback={
                    <span class="workspace-account-static">
                      {avatar(user())}
                      <span class="workspace-account-name">{user().username}</span>
                    </span>
                  }
                >
                  <Menu.Root positioning={{ placement: "bottom-end", gutter: 8 }}>
                    <Menu.Trigger
                      class="workspace-account-trigger"
                      aria-label={`账户：${user().username}`}
                    >
                      {avatar(user())}
                      <span class="workspace-account-name">{user().username}</span>
                      <ChevronDown class="workspace-account-chevron" size={16} aria-hidden="true" />
                    </Menu.Trigger>
                    <Menu.Positioner class="workspace-account-positioner">
                      <Menu.Content class="workspace-account-menu">
                        <div class="workspace-account-identity">
                          <strong>{user().username}</strong>
                          <span>{user().email}</span>
                        </div>
                        <Menu.Separator class="workspace-account-separator" />
                        <Menu.Item
                          value="logout"
                          class="workspace-account-logout"
                          disabled={props.accountActions.signingOut()}
                          aria-busy={props.accountActions.signingOut()}
                          onSelect={() => void props.accountActions.logout()}
                        >
                          <LogOut size={16} aria-hidden="true" />
                          {props.accountActions.signingOut() ? "退出中" : "退出登录"}
                        </Menu.Item>
                      </Menu.Content>
                    </Menu.Positioner>
                  </Menu.Root>
                </Show>
                <Show when={props.accountActions.error()}>
                  {(message) => (
                    <p class="workspace-account-error" role="alert">
                      {message()}
                    </p>
                  )}
                </Show>
              </div>
            )}
          </Show>
        </div>
      </header>
      <div class="workspace-grid">
        {props.library}
        <section
          class="workspace-card workspace-conversation-pane min-w-0"
          data-workspace-panel="conversation"
        >
          {props.header}
          {props.conversation}
        </section>
        {props.rightPanel}
      </div>
      <Show when={props.accountActions.notice()}>
        {(message) => (
          <div class="workspace-notice" role="alert">
            <p>{message()}</p>
            <button
              class="workspace-notice-dismiss"
              type="button"
              aria-label="关闭提示"
              onClick={() => props.accountActions.dismissNotice()}
            >
              ×
            </button>
          </div>
        )}
      </Show>
    </main>
  );
}
