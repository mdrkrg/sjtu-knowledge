import { Title } from "@solidjs/meta";

export default function Home() {
  return (
    <main>
      <Title>课程供给门户</Title>
      <nav>
        <h1>课程供给门户</h1>
        <a href="/api/auth/canvas/start" target="_self">
          使用 Canvas 登录
        </a>
      </nav>
      <section class="card">
        <h2>教师课程中心</h2>
        <p>使用 Canvas 登录后逐门授权和管理课程。</p>
        <a href="/courses">进入教师课程中心</a>
      </section>
    </main>
  );
}
