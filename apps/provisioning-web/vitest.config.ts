import solid from "vite-plugin-solid";
import { defineConfig } from "vitest/config";
import { alias } from "./vite.alias.ts";

export default defineConfig({
  plugins: [solid()],
  resolve: { alias },
  test: {
    environment: "jsdom",
    fileParallelism: false,
    testTimeout: process.env.CI ? 30_000 : 5_000,
  },
});
