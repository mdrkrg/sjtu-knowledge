import type { RouteSectionProps } from "@solidjs/router";
import { A, useLocation } from "@solidjs/router";

export function AppLayout(props: RouteSectionProps) {
  const location = useLocation();

  const home = () => location.pathname === "/";

  return (
    <>
      {home() ? (
        props.children
      ) : (
        <div class="min-h-screen bg-slate-950 text-slate-50">
          <header class="border-b border-slate-800 bg-slate-950/80 backdrop-blur">
            <div class="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
              <A class="font-semibold tracking-tight" href="/">
                SJTU Knowledge Base
              </A>
              <nav class="flex gap-4 text-sm text-slate-300">
                <A activeClass="text-blue-300" class="hover:text-white" end href="/">
                  首页
                </A>
                <A activeClass="text-blue-300" class="hover:text-white" href="/api-demo">
                  接口状态
                </A>
              </nav>
            </div>
          </header>
          <main class="mx-auto max-w-6xl px-6 py-10">{props.children}</main>
        </div>
      )}
    </>
  );
}
