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
        <h2>教师课程授权</h2>
        <p>使用 Canvas 登录后选择需要供给的课程。Portal 不会自动选择全部课程。</p>
        <a href="/api/auth/canvas/start" target="_self">
          开始授权
        </a>
        <p>
          <a href="/courses">管理已授权课程</a>
        </p>
      </section>
    </main>
  );
}
