import "./scripts/load-env.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@solidjs/start/config";
import UnoCSS from "unocss/vite";

const directory = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  middleware: "src/middleware/index.ts",
  server: { preset: "node" },
  vite: {
    build: {
      target: "safari15",
    },
    esbuild: {
      target: "safari15",
    },
    plugins: [UnoCSS()],
    resolve: {
      alias: {
        "@": path.resolve(directory, "src"),
        "@styled-system": path.resolve(directory, "styled-system"),
        "styled-system": path.resolve(directory, "styled-system"),
      },
    },
    test: { environment: "jsdom" },
  },
});
