import { Title } from "@solidjs/meta";

export default function Admin() {
  return (
    <main>
      <Title>供给管理</Title>
      <nav>
        <h1>供给管理</h1>
        <a href="/">返回门户</a>
      </nav>
      <section class="card">
        <h2>课程供给治理</h2>
        <p>查看全部本地 Course Workspace、同步状态、失败诊断和暂停控制。</p>
        <a href="/admin/courses">进入管理员课程中心</a>
      </section>
    </main>
  );
}
