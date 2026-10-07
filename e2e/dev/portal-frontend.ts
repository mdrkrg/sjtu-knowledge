import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import path from "node:path";
import type { Duplex } from "node:stream";
import { createServer as createViteServer } from "vite";
import config from "./portal-ui/vite.config.ts";

/** Vite has no listening port: HTTP and authenticated HMR use the control server. */
export async function createPortalFrontend(options: {
  origin: string;
  portalOrigin: string;
  root?: string;
}) {
  const root = options.root ?? path.join(import.meta.dirname, "portal-ui");
  const indexPath = path.join(root, "index.html");
  // Reject a missing entry before starting any watchers or WebSockets.
  await readFile(indexPath, "utf8");
  const relay = createServer();
  const port = Number(new URL(options.origin).port);
  const vite = await createViteServer({
    ...config,
    configFile: false,
    root,
    resolve: {
      ...config.resolve,
      alias: { "@portal-ui": root, "styled-system": path.join(root, "styled-system") },
    },
    cacheDir: path.join(import.meta.dirname, "../node_modules/.cache/portal-ui"),
    logLevel: "warn",
    server: {
      ...config.server,
      host: "127.0.0.1",
      port,
      middlewareMode: true,
      allowedHosts: ["127.0.0.1"],
      fs: { ...config.server?.fs, allow: [...(config.server?.fs?.allow ?? []), root] },
      hmr: { server: relay, host: "127.0.0.1", clientPort: port, path: "/__portal_ui_hmr" },
    },
  });
  return {
    async page() {
      const html = (await readFile(indexPath, "utf8")).replaceAll(
        "__PORTAL_ORIGIN__",
        options.portalOrigin,
      );
      return vite.transformIndexHtml("/", html);
    },
    middleware: vite.middlewares,
    upgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
      // The outer HTTP server checks Host, Origin, session and path before forwarding.
      relay.emit("upgrade", request, socket, head);
    },
    async close() {
      // Vite 6 can leave speculative transforms awaiting a canceled cold dep crawl.
      // Drain the finite initial import graph before closing its optimizer/watchers.
      await vite.waitForRequestsIdle();
      await vite.close();
    },
  };
}
