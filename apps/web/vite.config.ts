import "./scripts/load-env.mjs";
import { resolveAppBase } from "@sjtu-knowledge/frontend-utils/app-path";
import { appAliases } from "@sjtu-knowledge/toolchain/vite";
import { solidStart } from "@solidjs/start/config";
import legacy from "@vitejs/plugin-legacy";
import { nitro } from "nitro/vite";
import UnoCSS from "unocss/vite";
import { defineConfig, type Plugin } from "vite";

const base = resolveAppBase(process.env.APP_BASE_PATH);
const alias = appAliases(import.meta.dirname, { atStyledSystem: true });
const clientLegacy = legacy().map(
  (plugin): Plugin => ({
    ...plugin,
    applyToEnvironment: (environment) => environment.name === "client",
  }),
);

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
