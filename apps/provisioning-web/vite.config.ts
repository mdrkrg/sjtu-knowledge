import { resolveAppBase } from "@sjtu-knowledge/frontend-utils/app-path";
import { solidStart } from "@solidjs/start/config";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";
import { alias } from "./vite.alias.ts";

const base = resolveAppBase(process.env.APP_BASE_PATH);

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
