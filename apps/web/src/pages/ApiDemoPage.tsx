import { useQuery } from "@tanstack/solid-query";
import { Show } from "solid-js";
import { healthQueryOptions } from "@/features/health/queries";

export function ApiDemoPage() {
  const health = useQuery(() => healthQueryOptions());

  return (
    <section class="space-y-6">
      <div>
        <p class="text-sm font-medium uppercase tracking-[0.3em] text-blue-300">ky + Solid Query</p>
        <h1 class="mt-3 text-3xl font-semibold tracking-tight">接口状态</h1>
      </div>
      <div class="rounded-3xl border border-slate-800 bg-slate-900/70 p-6">
        <Show when={health.data} fallback={<p class="text-slate-300">加载中...</p>}>
          {(data) => (
            <dl class="grid gap-3">
              <div>
                <dt class="text-sm text-slate-400">状态</dt>
                <dd class="text-2xl font-semibold text-emerald-300">{data().status}</dd>
              </div>
              <div>
                <dt class="text-sm text-slate-400">服务</dt>
                <dd>{data().service}</dd>
              </div>
            </dl>
          )}
        </Show>
        <Show when={health.error}>
          {(error) => <p role="alert">请求失败：{String(error())}</p>}
        </Show>
      </div>
    </section>
  );
}
