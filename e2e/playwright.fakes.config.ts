import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./specs-smoke",
  outputDir: "./test-results/fakes",
  timeout: 60_000,
  workers: 1,
  reporter: "list",
});
