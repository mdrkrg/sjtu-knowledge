import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import process from "node:process";
import { defineConfig, devices } from "@playwright/test";

const port = 4273;

function chromeExecutable(): string {
  const configured = process.env.PLAYWRIGHT_CHROME_PATH;
  if (configured) return configured;

  const knownPath = "/run/current-system/sw/bin/google-chrome";
  if (existsSync(knownPath)) return knownPath;

  try {
    return execFileSync("which", ["google-chrome"], { encoding: "utf8" }).trim();
  } catch {
    throw new Error(
      "System Chrome was not found. Set PLAYWRIGHT_CHROME_PATH to a Chrome executable.",
    );
  }
}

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
      name: "system-chrome",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: { executablePath: chromeExecutable() },
      },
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
