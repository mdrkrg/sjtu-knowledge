import { readFile } from "node:fs/promises";
import path from "node:path";
import { createServer as createViteServer } from "vite";
import config from "./portal-ui/vite.config.ts";

/** Vite only transforms authenticated HTTP assets served by the control server; HMR is disabled. */
export async function createPortalFrontend(options: { portalOrigin: string; root?: string }) {
  const root = options.root ?? path.join(import.meta.dirname, "portal-ui");
  const indexPath = path.join(root, "index.html");
  // Reject a missing entry before starting file watchers.
  await readFile(indexPath, "utf8");
  const vite = await createViteServer({
    ...config,
    configFile: false,
    root,
    cacheDir: path.join(import.meta.dirname, "../node_modules/.cache/portal-ui"),
    logLevel: "warn",
    server: {
      ...config.server,
      host: "127.0.0.1",
      middlewareMode: true,
      allowedHosts: ["127.0.0.1"],
      fs: { ...config.server?.fs, allow: [...(config.server?.fs?.allow ?? []), root] },
      hmr: false,
      ws: false,
    },
  });
  return {
    async page() {
      return (await readFile(indexPath, "utf8")).replaceAll(
        "__PORTAL_ORIGIN__",
        options.portalOrigin,
      );
    },
    middleware: vite.middlewares,
    async close() {
      await vite.waitForRequestsIdle();
      await vite.close();
    },
  };
}
