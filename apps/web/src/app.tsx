// @refresh reload
import "@unocss/reset/tailwind.css";
import "virtual:uno.css";
import "../styled-system/styles.css";
import "./styles/global.css";
import { MetaProvider } from "@solidjs/meta";
import { Router, type RouteSectionProps } from "@solidjs/router";
import { FileRoutes } from "@solidjs/start/router";
import { Suspense } from "solid-js";
import { AppLayout } from "./components/AppLayout";

export default function App() {
  return (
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
  );
}
