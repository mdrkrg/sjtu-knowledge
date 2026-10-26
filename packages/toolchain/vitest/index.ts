import { defineConfig } from "vitest/config";

export const browserVitestConfig = defineConfig({
  test: {
    environment: "jsdom",
    fileParallelism: false,
    retry: 0,
    testTimeout: process.env.CI ? 30_000 : 5_000,
  },
});

export const nodeVitestConfig = defineConfig({
  test: {
    environment: "node",
    retry: 0,
  },
});
