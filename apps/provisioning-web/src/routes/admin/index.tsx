import { Title } from "@solidjs/meta";
import { A } from "@solidjs/router";
import { css } from "styled-system/css";
import { styles } from "@/styles/ui";

export default function Admin() {
  return (
    <main class={css(styles.main)}>
      <Title>课程知识库治理</Title>
      <nav class={css(styles.nav)}>
        <h1 class={css(styles.pageTitle)}>课程知识库治理</h1>
        <A href="/">返回门户</A>
      </nav>
      <section class={css(styles.card)}>
        <h2 class={css(styles.sectionTitle)}>课程空间治理</h2>
        <p>查看全部课程知识库的空间、同步状态、失败诊断和暂停控制。</p>
        <A href="/admin/courses">进入全部课程列表</A>
      </section>
    </main>
  );
}
