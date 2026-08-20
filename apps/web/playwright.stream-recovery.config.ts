import { defineConfig, devices } from "@playwright/test";

const port = 4273;

export default defineConfig({
  testDir: "./tests/browser",
  testMatch: "stream-recovery.spec.ts",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  outputDir: "./test-results/stream-recovery",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  workers: 1,
  reporter: "list",
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node tests/browser/stream-recovery-harness.mjs",
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
