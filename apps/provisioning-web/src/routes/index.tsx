import { Title } from "@solidjs/meta";
import { createSignal, onMount, Show } from "solid-js";
import { isEmbeddedInIframe } from "@/shared/embed";

export default function Home() {
  const [embedded, setEmbedded] = createSignal(false);
  onMount(() => setEmbedded(isEmbeddedInIframe()));
  return (
    <main>
      <Title>课程供给门户</Title>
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
