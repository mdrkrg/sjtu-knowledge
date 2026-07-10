import { A } from "@solidjs/router";
import { Button } from "@/components/ui";

export function HomePage() {
  return (
    <section class="grid gap-8 py-16 md:grid-cols-[1.2fr_0.8fr] md:items-center">
      <div class="space-y-6">
        <p class="text-sm font-medium uppercase tracking-[0.3em] text-blue-300">Solid + Park UI</p>
        <h1 class="max-w-3xl text-4xl font-semibold tracking-tight md:text-6xl">
          SJTU Knowledge Base
        </h1>
        <p class="max-w-2xl text-lg leading-8 text-slate-300">
          使用 Solid Router 组织页面，使用 Park UI 源码组件沉淀设计系统，使用 UnoCSS
          快速完成布局与间距。
        </p>
        <A href="/api-demo">
          <Button>开始使用</Button>
        </A>
      </div>
      <div class="rounded-3xl border border-slate-800 bg-slate-900/70 p-6 shadow-2xl shadow-blue-950/30">
        <dl class="grid gap-4 text-sm">
          <div class="rounded-2xl bg-slate-950/80 p-4">
            <dt class="text-slate-400">Router</dt>
            <dd class="mt-1 font-medium">@solidjs/router</dd>
          </div>
          <div class="rounded-2xl bg-slate-950/80 p-4">
            <dt class="text-slate-400">Server state</dt>
            <dd class="mt-1 font-medium">ky + @tanstack/solid-query</dd>
          </div>
          <div class="rounded-2xl bg-slate-950/80 p-4">
            <dt class="text-slate-400">Workflow</dt>
            <dd class="mt-1 font-medium">Biome + Lefthook + prek</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
