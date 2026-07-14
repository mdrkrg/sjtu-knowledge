// @refresh reload
import "@unocss/reset/tailwind.css";
import "virtual:uno.css";
import "../styled-system/styles.css";
import "./styles/global.css";
import { MetaProvider } from "@solidjs/meta";
import { Router, type RouteSectionProps } from "@solidjs/router";
import { FileRoutes } from "@solidjs/start/router";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { Suspense } from "solid-js";
import { AppLayout } from "./components/AppLayout";

export default function App() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: 1, staleTime: 30_000 } },
  });
  return (
    <QueryClientProvider client={queryClient}>
      <MetaProvider>
        <Router
          root={(props: RouteSectionProps) => (
            <Suspense>
              <AppLayout {...props} />
            </Suspense>
          )}
        >
          <FileRoutes />
        </Router>
      </MetaProvider>
    </QueryClientProvider>
  );
}
