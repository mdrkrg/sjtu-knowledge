import path from "node:path";
import solid from "vite-plugin-solid";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [solid()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "@styled-system": path.resolve(__dirname, "styled-system"),
      "styled-system": path.resolve(__dirname, "styled-system"),
    },
  },
  test: {
    fileParallelism: false,
    testTimeout: 30_000,
    environment: "jsdom",
    include: ["src/**/*.db.test.{ts,tsx}"],
  },
});
