import { Title } from "@solidjs/meta";
import { createSignal, onMount, Show } from "solid-js";
import { Alert } from "@/components/ui";
import { isEmbeddedInIframe } from "@/shared/embed";

/**
 * The Canvas OAuth callback routes its failures here; rendering them keeps a
 * broken login from silently looping through the Canvas authorization page.
 */
const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  canvas_login_failed:
    "Canvas 登录失败：令牌交换或资料读取未成功。请重新登录；若反复出现，请联系管理员。",
  expired_callback: "授权会话已过期或已被使用，请重新发起登录。",
  invalid_callback: "Canvas 回调参数不完整，请从门户重新发起登录。",
  canvas_access_denied: "Canvas 授权被拒绝或取消。请重新发起登录，并在授权页点击「授权」。",
  canvas_authorization_error: "Canvas 返回了授权错误，请重新发起登录；若反复出现，请联系管理员。",
};

export default function Home() {
  const [embedded, setEmbedded] = createSignal(false);
  const [oauthError, setOauthError] = createSignal<string>();
  onMount(() => {
    const error = new URLSearchParams(window.location.search).get("error");
    if (error) setOauthError(OAUTH_ERROR_MESSAGES[error] ?? "登录过程出现问题，请重新登录。");
    setEmbedded(isEmbeddedInIframe());
  });
  return (
    <main>
      <Title>课程供给门户</Title>
      <Show when={oauthError()}>
        <Alert tone="danger">
          <strong>登录未完成</strong>
          <span>{oauthError()}</span>
        </Alert>
      </Show>
      <nav>
        <h1>课程供给门户</h1>
        <Show
          when={!embedded()}
          fallback={<span class="nav-hint">请从 Canvas 侧边栏进入课程供给门户。</span>}
        >
          <a href="/api/auth/canvas/start" target="_self">
            使用 Canvas 登录
          </a>
        </Show>
      </nav>
      <section class="card">
        <h2>教师课程中心</h2>
        <p>使用 Canvas 登录后逐门授权和管理课程。</p>
        <a href="/courses">进入教师课程中心</a>
      </section>
    </main>
  );
}
