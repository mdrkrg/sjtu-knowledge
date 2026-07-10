import { A } from "@solidjs/router";

export function NotFoundPage() {
  return (
    <section class="space-y-4 py-16">
      <p class="text-sm font-medium uppercase tracking-[0.3em] text-blue-300">404</p>
      <h1 class="text-4xl font-semibold tracking-tight">页面不存在</h1>
      <p class="text-slate-300">当前路由没有匹配的页面。</p>
      <A class="text-blue-300 hover:text-blue-200" href="/">
        返回首页
      </A>
    </section>
  );
}
