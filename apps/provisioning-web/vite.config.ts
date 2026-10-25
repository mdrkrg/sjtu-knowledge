import path from "node:path";
import { solidStart } from "@solidjs/start/config";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

export default defineConfig({
  base: "/",
  plugins: [
    solidStart({
      middleware: "./src/middleware/index.ts",
    }),
    nitro(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "styled-system": path.resolve(import.meta.dirname, "styled-system"),
    },
  },
  nitro: { preset: "node_server" },
});
