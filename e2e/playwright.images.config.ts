import { defineConfig } from "@playwright/test";
import { resolveConfig, webUrl } from "./harness/config";

const config = resolveConfig();

/**
 * Image-mode subset. The packaged production images bake `NODE_ENV=production`
 * (Vite define), so they force `__Host-`/Secure cookies and HTTPS-only Canvas
 * upstreams; the rig runs plain http on loopback and cannot exercise browser
 * sessions or the portal OAuth flow against them.
 *
 * This config therefore runs only the specs that hold over http: LTI gating,
 * the handoff error semantics, and retention cleanup. Session-dependent handoff
 * cases carry the `@session` tag and every portal/OAuth spec stays in the
 * source-mode suite (playwright.config.ts).
 */
export default defineConfig({
  testDir: "./specs",
  testMatch: ["lti-gating.spec.ts", "lti-handoff.spec.ts", "retention-cleanup.spec.ts"],
  grepInvert: /@session/,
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
    baseURL: webUrl(config),
    trace: "retain-on-failure",
  },
});
