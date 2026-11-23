import { defineConfig } from "@playwright/test";
import { portalUrl, resolveConfig } from "./harness/config";

const config = resolveConfig();

export default defineConfig({
  testDir: "./specs",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  outputDir: "./test-results/specs",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [["html", { open: "never" }], ["list"]] : "list",
  globalSetup: "./global-setup.ts",
  globalTeardown: "./global-teardown.ts",
  use: {
    baseURL: portalUrl(config),
    trace: "retain-on-failure",
  },
});
