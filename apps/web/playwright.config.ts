import { existsSync } from "node:fs";
import process from "node:process";
import { defineConfig, devices } from "@playwright/test";

const port = 4173;

const chromeUse = () => {
  const configured = process.env.PLAYWRIGHT_CHROME_PATH;
  if (configured)
    return { ...devices["Desktop Chrome"], launchOptions: { executablePath: configured } };
  for (const executablePath of ["/usr/bin/google-chrome", "/usr/bin/chromium"]) {
    if (existsSync(executablePath))
      return { ...devices["Desktop Chrome"], launchOptions: { executablePath } };
  }
  return { ...devices["Desktop Chrome"], channel: "chrome" as const };
};

export default defineConfig({
  testDir: "./tests/browser",
  testIgnore: "stream-recovery.spec.ts",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  outputDir: "./test-results/browser",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  workers: process.env.CI ? 1 : 4,
  reporter: process.env.CI ? [["html", { open: "never" }], ["list"]] : "list",
  projects: [
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"] },
    },
    {
      name: "chrome",
      use: chromeUse(),
    },
    {
      name: "edge",
      use: { ...devices["Desktop Edge"], channel: "msedge" },
    },
  ],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "retain-on-failure",
  },
  webServer: {
    command: `pnpm dev --port ${port}`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
