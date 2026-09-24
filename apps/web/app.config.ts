import "./scripts/load-env.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@solidjs/start/config";
import legacy from "@vitejs/plugin-legacy";
import UnoCSS from "unocss/vite";

const directory = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  middleware: "src/middleware/index.ts",
  server: { preset: "node" },
  vite: {
    plugins: [UnoCSS(), legacy()],
    optimizeDeps: {
      include: ["katex", "mermaid"],
    },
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
