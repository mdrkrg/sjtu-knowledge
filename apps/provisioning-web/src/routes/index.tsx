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
  canvas_login_failed:
    "Canvas 凭证连接失败：令牌交换或资料读取未成功。请重新发起连接；若反复出现，请联系管理员。",
  expired_callback: "授权会话已过期或已被使用，请从课程中心重新发起 Canvas 凭证连接。",
  invalid_callback: "Canvas 回调参数不完整，请从课程中心重新发起 Canvas 凭证连接。",
  canvas_access_denied:
    "Canvas 授权被拒绝或取消。请重新发起 Canvas 凭证连接，并在授权页点击<control>授权</control>。",
  canvas_authorization_error:
    "Canvas 返回了授权错误，请重新发起 Canvas 凭证连接；若反复出现，请联系管理员。",
  canvas_identity_mismatch:
    "Canvas 身份与当前门户会话不一致，凭证未保存。请回到 Canvas 重新进入课程供给门户后再连接。",
  session_required:
    "门户会话不可用（已过期或无法识别），Canvas 凭证未保存。请回到 Canvas 重新进入课程供给门户后再连接。",
};

export default function Home() {
  const [oauthError, setOauthError] = createSignal<string>();
  onMount(() => {
    const error = new URLSearchParams(window.location.search).get("error");
    if (error)
      setOauthError(
        OAUTH_ERROR_MESSAGES[error] ?? "连接过程出现问题，请从课程中心重新发起 Canvas 凭证连接。",
      );
  });
  return (
    <main class={css(styles.main)}>
      <Title>课程供给门户</Title>
      <Show when={oauthError()}>
        <Alert tone="danger">
          <strong>登录未完成</strong>
          <RichMessage message={oauthError() ?? ""} />
        </Alert>
      </Show>
      <nav class={css(styles.nav)}>
        <h1 class={css(styles.pageTitle)}>课程供给门户</h1>
        <span>请从 Canvas 侧边栏进入课程供给门户。</span>
      </nav>
      <section class={css(styles.card)}>
        <h2 class={css(styles.sectionTitle)}>教师课程中心</h2>
        <p>从 Canvas 进入后逐门授权和管理课程。</p>
        <A href="/courses">进入教师课程中心</A>
      </section>
    </main>
  );
}
