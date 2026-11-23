import { defineConfig } from "@playwright/test";
import { portalUrl, resolveConfig } from "./harness/config";

process.env.LTI_E2E_APP_MODE = "image";
const config = resolveConfig();

/**
 * Image-mode subset. The packaged production images bake `NODE_ENV=production`
 * (Vite define), so they force `__Host-`/Secure cookies and HTTPS-only Canvas
 * upstreams; the rig runs plain http on loopback and cannot exercise browser
 * sessions or the portal OAuth flow against them.
 *
 * This config therefore runs only the headless handoff and retention checks
 * that do not exercise a browser session.
 */
export default defineConfig({
  testDir: "./specs",
  testMatch: ["lti-handoff.spec.ts", "retention-cleanup.spec.ts"],
  timeout: 90_000,
  expect: { timeout: 15_000 },
  outputDir: "./test-results/images",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  globalSetup: "./global-setup.ts",
  globalTeardown: "./global-teardown.ts",
  use: {
    baseURL: portalUrl(config),
    trace: "retain-on-failure",
  },
});
