import path from "node:path";
import solid from "vite-plugin-solid";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [solid()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "styled-system": path.resolve(__dirname, "styled-system"),
    },
  },
  test: {
    environment: "jsdom",
    fileParallelism: false,
    testTimeout: process.env.CI ? 30_000 : 5_000,
  },
});
