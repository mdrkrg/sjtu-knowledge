import path from "node:path";
import type { E2eConfig } from "./config";
import { ensurePortAvailable, type ProcessHandle, startProcess, waitForUrl } from "./exec";

/** Fixed local-only session encryption key (32 bytes, base64). */
const WEB_SESSION_ENCRYPTION_KEY = "3q2+7wKcQfVZtMb0LgXJp9Yf8r2N5uHk1sD6wTzAvBc=";

export type WebEnvOverrides = Record<string, string | undefined>;

function webAppDir(config: E2eConfig): string {
  return path.join(config.repoRoot, "apps", "web");
}

function buildWebEnv(
  config: E2eConfig,
  overrides: WebEnvOverrides,
  port: number,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_URL: config.webDbUrl,
    APP_PUBLIC_ORIGIN: `http://127.0.0.1:${port}`,
    APP_SESSION_ENCRYPTION_KEY: WEB_SESSION_ENCRYPTION_KEY,
    LTI_HANDOFF_SHARED_SECRET: config.ltiSharedSecret,
    PROVISIONING_DATABASE_URL: config.provisioningDbUrl,
    WEKNORA_BASE_URL: config.weknoraBaseUrl,
    ...overrides,
  };
  // An override of undefined removes the variable from the child env, but
  // apps/web/app.config.ts loads scripts/load-env.mjs, which refills any key
  // that is undefined from apps/web/.env. Use "" (both LTI flags are falsy
  // checks) to keep the entry closed on machines that have a local .env.
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete env[key];
  }
  return env;
}

/**
 * Start the real web app in dev mode against the e2e databases and fakes.
 * Overrides replace or remove individual variables (undefined removes, but see
 * the note in buildWebEnv about the .env backfill; prefer "" to disable).
 */
export async function startWeb(
  config: E2eConfig,
  overrides: WebEnvOverrides = {},
  port: number = config.webPort,
): Promise<ProcessHandle> {
  await ensurePortAvailable(port);
  const handle = startProcess(`web-${port}`, "pnpm", ["dev", "--port", String(port)], {
    cwd: webAppDir(config),
    env: buildWebEnv(config, overrides, port),
    logDir: config.logDir,
  });
  await waitForUrl(`http://127.0.0.1:${port}/`, 120_000, "web dev server");
  return handle;
}
