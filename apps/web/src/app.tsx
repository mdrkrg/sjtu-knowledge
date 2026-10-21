// @refresh reload
import "./styles/uno-reset.css";
import "virtual:uno.css";
import "../styled-system/styles.css";
import "./styles/global.css";
import { MetaProvider } from "@solidjs/meta";
import { Router, type RouteSectionProps } from "@solidjs/router";
import { FileRoutes } from "@solidjs/start/router";
import { onCleanup, onMount, Suspense } from "solid-js";
import { AppLayout } from "./components/AppLayout";
import { appPath, appRouterBase } from "./lib/app-path";

function VisibleViewport() {
  onMount(() => {
    const viewport = window.visualViewport;
    const update = () => {
      document.documentElement.style.setProperty(
        "--visible-viewport-height",
        `${viewport?.height ?? window.innerHeight}px`,
      );
    };
    update();
    window.addEventListener("resize", update);
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    onCleanup(() => {
      window.removeEventListener("resize", update);
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
      document.documentElement.style.removeProperty("--visible-viewport-height");
    });
  });
  return null;
}

export default function App() {
  return (
    <>
      <VisibleViewport />
      <MetaProvider>
        <Router
          actionBase={appPath("_server")}
          base={appRouterBase()}
          root={(props: RouteSectionProps) => (
            <Suspense>
              <AppLayout {...props} />
            </Suspense>
          )}
        >
          <FileRoutes />
        </Router>
      </MetaProvider>
    </>
  );
}
