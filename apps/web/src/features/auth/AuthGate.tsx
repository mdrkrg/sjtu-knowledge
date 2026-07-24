import { BookOpen, LogOut, RefreshCw } from "lucide-solid";
import type { JSX } from "solid-js";
import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { Button } from "@/components/ui";
import { AuthRequestError, fetchAuthSession, login, logout } from "./api";
import "./auth.css";

type AuthState = "checking" | "signed-out" | "signed-in" | "session-error";

interface AuthGateProps {
  children: JSX.Element;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function AuthGate(props: AuthGateProps) {
  const [state, setState] = createSignal<AuthState>("checking");
  const [email, setEmail] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [error, setError] = createSignal("");
  const [submitting, setSubmitting] = createSignal(false);
  const [signingOut, setSigningOut] = createSignal(false);
  let sessionAbort: AbortController | undefined;

  const checkSession = async () => {
    sessionAbort?.abort();
    sessionAbort = new AbortController();
    setState("checking");
    setError("");
    try {
      await fetchAuthSession(sessionAbort.signal);
      setState("signed-in");
    } catch (caught) {
      if (sessionAbort.signal.aborted) return;
      if (caught instanceof AuthRequestError && caught.status === 401) {
        setState("signed-out");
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
    if (submitting()) return;
    setSubmitting(true);
    setError("");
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

  const submitLogout = async () => {
    if (signingOut()) return;
    setSigningOut(true);
    setError("");
    try {
      await logout();
      setPassword("");
      setState("signed-out");
    } catch (caught) {
      setError(errorMessage(caught, "退出登录失败，请稍后重试。"));
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <Show
      when={state() === "signed-in"}
      fallback={
        <main class="auth-page">
          <section class="auth-panel" aria-labelledby="auth-title">
            <div class="auth-brand-mark" aria-hidden="true">
              <BookOpen size={20} />
            </div>
            <p class="auth-eyebrow">SJTU KNOWLEDGE BASE</p>
            <h1 id="auth-title">
              {state() === "checking" ? "正在验证登录状态" : "智能课程资料 AI 助手"}
            </h1>

            <Show when={state() === "checking"}>
              <div class="auth-loading" role="status" aria-live="polite">
                <span class="auth-loading-indicator" aria-hidden="true" />
                <p>正在安全地连接你的工作区…</p>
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
              <p class="auth-intro">使用你的课程资料平台账号继续。</p>
              <form class="auth-form" onSubmit={submitLogin} aria-busy={submitting()}>
                <label for="auth-email">邮箱</label>
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  autocomplete="email"
                  inputmode="email"
                  required
                  disabled={submitting()}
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
                  disabled={submitting()}
                  value={password()}
                  onInput={(event) => setPassword(event.currentTarget.value)}
                />
                <Show when={error()}>
                  {(message) => (
                    <p class="auth-error" role="alert">
                      {message()}
                    </p>
                  )}
                </Show>
                <Button
                  class="auth-submit"
                  type="submit"
                  colorPalette="blue"
                  loading={submitting()}
                  loadingText="正在登录"
                >
                  登录
                </Button>
              </form>
              <p class="auth-privacy">登录凭据仅发送到本站，浏览器不会保存访问令牌。</p>
            </Show>
          </section>
        </main>
      }
    >
      <div class="auth-workspace">
        {props.children}
        <div class="auth-session-actions">
          <Show when={error()}>{(message) => <p role="alert">{message()}</p>}</Show>
          <Button
            variant="outline"
            size="sm"
            loading={signingOut()}
            loadingText="退出中"
            onClick={() => void submitLogout()}
          >
            <LogOut size={16} />
            退出登录
          </Button>
        </div>
      </div>
    </Show>
  );
}
