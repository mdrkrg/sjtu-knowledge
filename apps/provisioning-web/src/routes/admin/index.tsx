import { Title } from "@solidjs/meta";

export default function Admin() {
  return (
    <main>
      <Title>供给管理</Title>
      <nav>
        <h1>供给管理</h1>
        <a href="/authorize">授权课程</a>
        <a href="/">返回门户</a>
      </nav>
      <section class="card">
        <p>管理员状态查询将在登录后加载课程供给、名单同步和 DLQ 信息。</p>
        <p>学生信息仅显示汇总数量，不显示完整名单或凭证。</p>
      </section>
    </main>
  );
}
