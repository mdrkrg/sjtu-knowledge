import { solidStart } from "@solidjs/start/config";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";
import { alias } from "./vite.alias.ts";

export default defineConfig({
  base: "/",
  plugins: [
    solidStart({
      middleware: "./src/middleware/index.ts",
    }),
    nitro(),
  ],
  resolve: { alias },
  nitro: { preset: "node_server" },
});
