import { MetaProvider } from "@solidjs/meta";
import { Router } from "@solidjs/router";
import { FileRoutes } from "@solidjs/start/router";
import { Suspense } from "solid-js";
import "../styled-system/styles.css";
import "./styles.css";

export default function App() {
  return (
    <MetaProvider>
      <Router
        root={(props) => (
          <Suspense
            fallback={
              <main>
                <p class="loading-state" role="status">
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
