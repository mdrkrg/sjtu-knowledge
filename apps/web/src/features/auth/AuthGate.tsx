import type { JSX } from "solid-js";
import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { Button } from "@/components/ui";
import { oauthStartUrl } from "@/lib/http";
import { BookOpen, KeyRound, RefreshCw } from "@/lib/lucide";
import { pageSessionEnded, resetPageSession } from "@/lib/session-context";
import { isEmbeddedInIframe } from "@/shared/embed";
import {
  AuthRequestError,
  fetchAuthSession,
  fetchOAuthConfig,
  login,
  logout,
  type OAuthConfig,
} from "./api";
import "./auth.css";

type AuthState = "checking" | "signed-out" | "signed-in" | "session-error";

export interface AccountActions {
  logout(): Promise<void>;
  signingOut(): boolean;
  /** The last account action failed; shown next to the account control. */
  error(): string | null;
  /** A one-off notice from the entry URL; rendered inside the workspace. */
  notice(): string | null;
  dismissNotice(): void;
}

interface AuthGateProps {
  children(actions: AccountActions): JSX.Element;
}

/** The gate's single page shell: brand, title, then the state's own content. */
function AuthPanel(props: { title: string; children: JSX.Element }): JSX.Element {
  return (
    <main class="auth-page">
      <section class="auth-panel" aria-labelledby="auth-panel-title">
        <div class="auth-brand-mark" aria-hidden="true">
          <BookOpen size={20} />
        </div>
        <h1 id="auth-panel-title">{props.title}</h1>
        {props.children}
      </section>
    </main>
  );
}

function errorMessage(error: unknown, fallback: string): string {
  // Only the auth client's own errors carry copy written for this page; a
  // transport failure would otherwise surface the browser's English message.
  return error instanceof AuthRequestError && error.message ? error.message : fallback;
}

const oauthErrorMessages: Record<string, string> = {
  oauth_cancelled: "已取消统一认证登录。",
  oauth_invalid_state: "统一认证请求已失效，请重试。",
  oauth_expired: "统一认证请求已过期，请重试。",
  oauth_provider_unavailable: "统一认证服务暂时不可用，请稍后重试。",
  oauth_invalid_response: "统一认证服务响应异常，请重试。",
  oauth_login_failed: "统一认证登录失败，请重试或使用账号密码登录。",
};

const ltiErrorMessages: Record<string, string> = {
  lti_ticket_used: "进入链接已被使用，请从 Canvas 重新进入。",
  lti_invalid_ticket: "进入链接已过期，请从 Canvas 重新进入。",
  lti_course_unmapped: "课程尚未开通知识空间。",
  lti_membership_missing: "名单尚未同步，请稍后再试。",
  lti_no_workspace: "账号尚未关联知识空间，请联系管理员。",
  lti_provider_unavailable: "服务暂时不可用，请稍后重试。",
  lti_misconfigured: "服务配置异常，请联系管理员。",
};

export function AuthGate(props: AuthGateProps) {
  // No session exists yet, so the frame is the only signal available: a
  // signed-out session inside Canvas can only come back through Canvas.
  const embedded = isEmbeddedInIframe();
  const [state, setState] = createSignal<AuthState>("checking");
  const [email, setEmail] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [error, setError] = createSignal("");
  const [entryBlock, setEntryBlock] = createSignal("");
  const [entryNotice, setEntryNotice] = createSignal("");
  const [submitting, setSubmitting] = createSignal(false);
  const [oauthSubmitting, setOAuthSubmitting] = createSignal(false);
  const [signingOut, setSigningOut] = createSignal(false);
  const [oauthConfig, setOAuthConfig] = createSignal<OAuthConfig>();
  let sessionAbort: AbortController | undefined;

  const checkSession = async () => {
    sessionAbort?.abort();
    sessionAbort = new AbortController();
    setState("checking");
    const location = new URL(window.location.href);
    const callbackError = location.searchParams.get("oauth_error");
    const ltiError = location.searchParams.get("lti_error");
    // A failed course entry names a context the session does not hold, so the
    // workspace must not appear before the reader acknowledges the mismatch.
    const ltiMessage = ltiError
      ? (ltiErrorMessages[ltiError] ?? "进入失败，请从 Canvas 重新进入。")
      : "";
    // The OAuth entry point is unreachable inside a frame, so its callback
    // copy would only describe a flow the reader cannot have taken. It claims
    // no context either, so it stays a notice over the current workspace.
    const oauthMessage =
      !embedded && callbackError
        ? (oauthErrorMessages[callbackError] ?? "统一认证登录失败，请重试。")
        : "";
    if (callbackError || ltiError) {
      location.searchParams.delete("oauth_error");
      location.searchParams.delete("lti_error");
      window.history.replaceState(window.history.state, "", location.href);
    }
    setEntryBlock(ltiMessage);
    setEntryNotice(oauthMessage);
    try {
      await fetchAuthSession(sessionAbort.signal);
      setState("signed-in");
    } catch (caught) {
      if (sessionAbort.signal.aborted) return;
      if (caught instanceof AuthRequestError && caught.status === 401) {
        setState("signed-out");
        void fetchOAuthConfig(sessionAbort.signal)
          .then((config) => setOAuthConfig(config.enabled ? config : undefined))
          .catch(() => setOAuthConfig(undefined));
        return;
      }
      setError(errorMessage(caught, "无法检查登录状态，请稍后重试。"));
      setState("session-error");
    }
  };

  onMount(() => void checkSession());
  onCleanup(() => sessionAbort?.abort());

  const submitLogin: JSX.EventHandlerUnion<HTMLFormElement, SubmitEvent> = async (event) => {
    event.preventDefault();
    if (submitting() || oauthSubmitting()) return;
    setSubmitting(true);
    setError("");
    setEntryBlock("");
    setEntryNotice("");
    try {
      await login(email(), password());
      setPassword("");
      setState("signed-in");
    } catch (caught) {
      setError(errorMessage(caught, "登录失败，请稍后重试。"));
    } finally {
      setSubmitting(false);
    }
  };

  const errorAlert = () => (
    <Show when={error() || entryBlock() || entryNotice()}>
      {(message) => (
        <p class="auth-error" role="alert">
          {message()}
        </p>
      )}
    </Show>
  );

  const submitLogout = async () => {
    if (signingOut()) return;
    setSigningOut(true);
    setError("");
    setEntryBlock("");
    setEntryNotice("");
    try {
      await logout();
      resetPageSession();
      setPassword("");
      setState("signed-out");
    } catch (caught) {
      setError(errorMessage(caught, "退出登录失败，请稍后重试。"));
    } finally {
      setSigningOut(false);
    }
  };

  // A page whose session is gone cannot rebind in place, so it must not keep
  // serving requests: the reload panel replaces every gate state, including a
  // failed re-check.
  const endedPanel = () => (
    <AuthPanel title="页面已过期">
      <p class="auth-error" role="alert">
        登录状态已失效或已变化，请重新载入后继续使用。
      </p>
      <Button class="auth-submit" variant="outline" onClick={() => window.location.reload()}>
        重新载入
      </Button>
    </AuthPanel>
  );

  return (
    <Show when={!pageSessionEnded()} fallback={endedPanel()}>
      <Show
        when={state() === "signed-in"}
        fallback={
          <AuthPanel title={state() === "checking" ? "正在验证登录状态" : "课程资料 AI 助手"}>
            <Show when={state() === "checking"}>
              <div class="auth-loading" role="status" aria-live="polite">
                <span class="auth-loading-indicator" aria-hidden="true" />
                <p>正在连接你的知识空间…</p>
              </div>
            </Show>

            <Show when={state() === "session-error"}>
              <div class="auth-state-message">
                <p role="alert">{error()}</p>
                <Button variant="outline" onClick={() => void checkSession()}>
                  <RefreshCw size={16} />
                  重新连接
                </Button>
              </div>
            </Show>

            <Show when={state() === "signed-out"}>
              <Show
                when={!embedded}
                fallback={
                  <div class="auth-state-message">
                    <p class="auth-intro">本页面在 Canvas 课程中打开，请从 Canvas 课程重新进入。</p>
                    {errorAlert()}
                  </div>
                }
              >
                <p class="auth-intro">使用你的课程资料平台账号继续。</p>
                <form
                  class="auth-form"
                  onSubmit={submitLogin}
                  aria-busy={submitting() || oauthSubmitting()}
                >
                  <label for="auth-email">邮箱</label>
                  <input
                    id="auth-email"
                    name="email"
                    type="email"
                    autocomplete="email"
                    inputmode="email"
                    required
                    disabled={submitting() || oauthSubmitting()}
                    value={email()}
                    onInput={(event) => setEmail(event.currentTarget.value)}
                  />
                  <label for="auth-password">密码</label>
                  <input
                    id="auth-password"
                    name="password"
                    type="password"
                    autocomplete="current-password"
                    required
                    disabled={submitting() || oauthSubmitting()}
                    value={password()}
                    onInput={(event) => setPassword(event.currentTarget.value)}
                  />
                  {errorAlert()}
                  <Button
                    class="auth-submit"
                    type="submit"
                    colorPalette="blue"
                    loading={submitting()}
                    disabled={oauthSubmitting()}
                    loadingText="正在登录"
                  >
                    登录
                  </Button>
                </form>
                <Show when={oauthConfig()}>
                  {(config) => (
                    <>
                      <div class="auth-divider" aria-hidden="true">
                        <span>或</span>
                      </div>
                      <form
                        class="auth-oauth-form"
                        method="post"
                        action={oauthStartUrl()}
                        aria-busy={oauthSubmitting()}
                        onSubmit={() => {
                          setOAuthSubmitting(true);
                          setError("");
                        }}
                      >
                        <Button
                          class="auth-oauth-submit"
                          type="submit"
                          variant="outline"
                          disabled={submitting()}
                          loading={oauthSubmitting()}
                          loadingText="正在跳转"
                        >
                          <KeyRound size={16} />
                          使用 {config().providerDisplayName || "统一认证"} 登录
                        </Button>
                      </form>
                    </>
                  )}
                </Show>
              </Show>
            </Show>
          </AuthPanel>
        }
      >
        <Show
          when={!entryBlock()}
          fallback={
            <AuthPanel title="进入失败">
              <p class="auth-error" role="alert">
                {entryBlock()}
              </p>
              <Button class="auth-submit" variant="outline" onClick={() => setEntryBlock("")}>
                继续使用当前知识空间
              </Button>
            </AuthPanel>
          }
        >
          <div class="auth-workspace">
            {props.children({
              logout: submitLogout,
              signingOut,
              error: () => error() || null,
              notice: () => entryNotice() || null,
              dismissNotice: () => setEntryNotice(""),
            })}
          </div>
        </Show>
      </Show>
    </Show>
  );
}
