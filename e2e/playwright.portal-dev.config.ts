import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./specs-dev-portal",
  outputDir: "./test-results/portal-dev",
  timeout: 300_000,
  workers: 1,
  reporter: "list",
  use: { browserName: "chromium", trace: "retain-on-failure", actionTimeout: 30_000 },
});
