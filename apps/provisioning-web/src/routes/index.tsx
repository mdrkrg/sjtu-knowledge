import { Title } from "@solidjs/meta";
import { createSignal, Show } from "solid-js";

export default function Home() {
  const [message, setMessage] = createSignal<string>();
  return (
    <main>
      <Title>课程供给门户</Title>
      <nav>
        <h1>课程供给门户</h1>
        <a href="/api/auth/jaccount/start">使用 jAccount 登录</a>
      </nav>
      <section class="card">
        <h2>教师课程授权</h2>
        <p>登录后使用 Canvas OAuth 选择需要供给的课程。Portal 不会自动选择全部课程。</p>
        <button type="button" onClick={() => setMessage("请先使用 jAccount 登录")}>
          开始授权
        </button>
        <Show when={message()}>
          <p role="status">{message()}</p>
        </Show>
      </section>
    </main>
  );
}
