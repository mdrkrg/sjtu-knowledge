import { resolveAppBase } from "@sjtu-knowledge/frontend-utils/app-path";
import { appAliases } from "@sjtu-knowledge/toolchain/vite";
import { solidStart } from "@solidjs/start/config";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

const base = resolveAppBase(process.env.APP_BASE_PATH);
const alias = appAliases(import.meta.dirname);

export default defineConfig({
  base,
  plugins: [
    solidStart({
      middleware: "./src/middleware/index.ts",
    }),
    nitro(),
  ],
  resolve: { alias },
  nitro: { baseURL: base, preset: "node_server" },
});
