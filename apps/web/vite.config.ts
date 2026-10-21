import "./scripts/load-env.mjs";
import { solidStart } from "@solidjs/start/config";
import legacy from "@vitejs/plugin-legacy";
import { nitro } from "nitro/vite";
import UnoCSS from "unocss/vite";
import { defineConfig, type Plugin } from "vite";
import { alias } from "./vite.alias";

const base = resolveBase(process.env.APP_BASE_PATH);
const clientLegacy = legacy().map(
  (plugin): Plugin => ({
    ...plugin,
    applyToEnvironment: (environment) => environment.name === "client",
  }),
);

function resolveBase(value: string | undefined): string {
  const configured = value?.trim() || "/";
  if (!configured.startsWith("/") || configured.startsWith("//") || /[?#\\]/u.test(configured)) {
    throw new Error("APP_BASE_PATH must be an absolute URL path");
  }
  const pathname = configured.replace(/\/+$/u, "") || "/";
  return pathname === "/" ? "/" : `${pathname}/`;
}

export default defineConfig({
  base,
  plugins: [
    solidStart({
      devOverlay: false,
      middleware: "./src/middleware/index.ts",
    }),
    UnoCSS(),
    clientLegacy,
    nitro(),
  ],
  optimizeDeps: {
    include: ["katex", "mermaid"],
  },
  resolve: { alias },
  nitro: {
    baseURL: base,
    preset: "node_server",
    plugins: ["./src/server/nitro-runtime.ts"],
  },
});
