import path from "node:path";
import type { E2eConfig } from "./config";
import { type ProcessHandle, startProcess, waitForUrl } from "./exec";

/** Fixed local-only session encryption key (32 bytes, base64). */
const WEB_SESSION_ENCRYPTION_KEY = "3q2+7wKcQfVZtMb0LgXJp9Yf8r2N5uHk1sD6wTzAvBc=";

export type WebEnvOverrides = Record<string, string | undefined>;

function webAppDir(config: E2eConfig): string {
  return path.join(config.repoRoot, "apps", "web");
}

/**
 * Start the real web app in dev mode against the e2e databases and fakes.
 * Overrides replace or remove individual variables (undefined removes).
 */
export async function startWeb(
  config: E2eConfig,
  overrides: WebEnvOverrides = {},
  port: number = config.webPort,
): Promise<ProcessHandle> {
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
  const handle = startProcess(`web-${port}`, "pnpm", ["dev", "--port", String(port)], {
    cwd: webAppDir(config),
    env,
    logDir: config.logDir,
  });
  await waitForUrl(`http://127.0.0.1:${port}/`, 120_000, "web dev server");
  return handle;
}
