import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@solidjs/start/config";

const directory = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  server: { preset: "node" },
  vite: {
    resolve: {
      alias: {
        "@": path.resolve(directory, "src"),
        "styled-system": path.resolve(directory, "styled-system"),
      },
    },
  },
});
