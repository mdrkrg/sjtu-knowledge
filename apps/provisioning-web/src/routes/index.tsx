import { Title } from "@solidjs/meta";
import { A } from "@solidjs/router";
import { createSignal, onMount, Show } from "solid-js";
import { css } from "styled-system/css";
import { RichMessage } from "@/components/rich-message";
import { Alert } from "@/components/ui";
import { styles } from "@/styles/ui";

/**
 * The Canvas OAuth callback routes its failures here; rendering them keeps a
 * broken credential binding from silently looping through the Canvas
 * authorization page.
 */
const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  canvas_login_failed: "Canvas 凭证连接失败，请重新连接，若反复出现请联系管理员。",
  expired_callback: "连接已过期或已被使用，请重新连接。",
  invalid_callback: "连接请求不完整，请重新连接。",
  canvas_access_denied:
    "Canvas 授权被拒绝或取消。请重新连接，并在授权页点击<control>授权</control>。",
  canvas_authorization_error: "Canvas 返回了授权错误，请重新连接，若反复出现请联系管理员。",
  canvas_identity_mismatch:
    "当前登录的 Canvas 身份与之前不一致，凭证没有保存。请回到 Canvas 重新进入后再连接。",
  session_required: "会话已过期或无法识别，凭证没有保存。请回到 Canvas 重新进入后再连接。",
};

export default function Home() {
  const [oauthError, setOauthError] = createSignal<string>();
  onMount(() => {
    const error = new URLSearchParams(window.location.search).get("error");
    if (error) setOauthError(OAUTH_ERROR_MESSAGES[error] ?? "连接过程出现问题，请重新连接。");
  });
  return (
    <main class={css(styles.main)}>
      <Title>课程知识库管理中心</Title>
      <Show when={oauthError()}>
        <Alert tone="danger">
          <strong>Canvas 连接未完成</strong>
          <RichMessage message={oauthError() ?? ""} />
        </Alert>
      </Show>
      <nav class={css(styles.nav)}>
        <h1 class={css(styles.pageTitle)}>课程知识库管理中心</h1>
        <span>从 Canvas 侧边栏进入后，管理课程知识库。</span>
      </nav>
      <section class={css(styles.card)}>
        <h2 class={css(styles.sectionTitle)}>课程知识库管理</h2>
        <p>从 Canvas 进入后逐门授权和管理课程。</p>
        <A href="/courses">进入课程知识库管理</A>
      </section>
    </main>
  );
}
