import { Route, Router } from "@solidjs/router";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { ApiDemoPage } from "@/pages/ApiDemoPage";
import { HomePage } from "@/pages/HomePage";
import { NotFoundPage } from "@/pages/NotFoundPage";
import { AppLayout } from "./AppLayout";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Router root={AppLayout}>
        <Route path="/" component={HomePage} />
        <Route path="/api-demo" component={ApiDemoPage} />
        <Route path="*404" component={NotFoundPage} />
      </Router>
    </QueryClientProvider>
  );
}
