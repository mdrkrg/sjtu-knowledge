import path from "node:path";
import { E2E_CANVAS_CLIENT_ID, E2E_CANVAS_CLIENT_SECRET, E2E_VAULT_ENCRYPTION_KEY } from "./apps";
import type { E2eConfig } from "./config";
import { run } from "./exec";

export type DaemonRunOnceSubcommand = "provision-pending" | "roster-sweep";

/**
 * Run one daemon CLI subcommand to completion (run-once, no watch loop).
 * ENV_FILE points at a nonexistent file so the daemon's dev .env is never
 * loaded; every value the daemon needs is explicit here.
 */
export async function runDaemonOnce(
  config: E2eConfig,
  subcommand: DaemonRunOnceSubcommand,
): Promise<void> {
  await run(process.execPath, ["src/main.ts", subcommand], {
    cwd: path.join(config.repoRoot, "apps", "provisioning-daemon"),
    env: {
      ...process.env,
      ENV_FILE: "e2e-no-env-file",
      DATABASE_URL: config.provisioningDbUrl,
      CANVAS_BASE_URL: config.canvasBaseUrl,
      CANVAS_CLIENT_ID: E2E_CANVAS_CLIENT_ID,
      CANVAS_CLIENT_SECRET: E2E_CANVAS_CLIENT_SECRET,
      WEKNORA_BASE_URL: config.weknoraBaseUrl,
      WEKNORA_PLATFORM_API_KEY: config.weknoraPlatformApiKey,
      VAULT_ENCRYPTION_KEY: E2E_VAULT_ENCRYPTION_KEY,
      LOG_LEVEL: "warn",
    },
    timeoutMs: 180_000,
  });
}
