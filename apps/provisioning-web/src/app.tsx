import { MetaProvider } from "@solidjs/meta";
import { Router } from "@solidjs/router";
import { FileRoutes } from "@solidjs/start/router";
import { Suspense } from "solid-js";
import { css } from "styled-system/css";
import { appPath, appRouterBase } from "@/lib/app-path";
import { styles } from "@/styles/ui";
import "./styles.css";

export default function App() {
  return (
    <MetaProvider>
      <Router
        actionBase={appPath("_server")}
        base={appRouterBase()}
        root={(props) => (
          <Suspense
            fallback={
              <main class={css(styles.main)}>
                <p class={css(styles.muted)} role="status">
                  正在加载页面，请稍候…
                </p>
              </main>
            }
          >
            {props.children}
          </Suspense>
        )}
      >
        <FileRoutes />
      </Router>
    </MetaProvider>
  );
}
