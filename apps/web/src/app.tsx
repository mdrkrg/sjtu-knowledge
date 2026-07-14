import "@unocss/reset/tailwind.css";
import "virtual:uno.css";
import "../styled-system/styles.css";
import "./styles/global.css";
import { MetaProvider } from "@solidjs/meta";
import { Route, Router, type RouteSectionProps } from "@solidjs/router";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { AppLayout } from "./components/AppLayout";
import { HomePage } from "./pages/HomePage";

export default function App() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: 1, staleTime: 30_000 } },
  });
  return (
    <QueryClientProvider client={queryClient}>
      <MetaProvider>
        <Router root={(props: RouteSectionProps) => <AppLayout {...props} />}>
          <Route path="/" component={HomePage} />
        </Router>
      </MetaProvider>
    </QueryClientProvider>
  );
}
