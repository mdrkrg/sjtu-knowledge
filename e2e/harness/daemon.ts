import path from "node:path";
import {
  cleanEnv,
  E2E_CANVAS_CLIENT_ID,
  E2E_CANVAS_CLIENT_SECRET,
  E2E_KB_EMBEDDING_MODEL_ID,
  E2E_KB_SUMMARY_MODEL_ID,
  E2E_VAULT_ENCRYPTION_KEY,
} from "./apps.ts";
import type { E2eConfig } from "./config";
import { runContainerOnce, startContainerRun } from "./container.ts";
import {
  ensurePortAvailable,
  type ProcessHandle,
  run,
  startProcess,
  stopProcess,
  waitForUrl,
} from "./exec.ts";

export { E2E_KB_EMBEDDING_MODEL_ID, E2E_KB_SUMMARY_MODEL_ID } from "./apps.ts";

export type DaemonRunOnceSubcommand = "provision-pending" | "roster-sweep" | "retention-cleanup";

function daemonDir(config: E2eConfig): string {
  return path.join(config.repoRoot, "apps", "provisioning-daemon");
}

/**
 * App env any daemon invocation needs, independent of the host environment.
 * ENV_FILE points at a nonexistent file so the daemon's dev .env is never
 * loaded; every value the daemon needs is explicit here. Source mode merges
 * this over process.env; image mode passes exactly this to the container.
 */
export function daemonAppEnv(
  config: Pick<
    E2eConfig,
    "provisioningDbUrl" | "canvasBaseUrl" | "weknoraBaseUrl" | "weknoraPlatformApiKey"
  >,
  overrides: NodeJS.ProcessEnv = {},
): NodeJS.ProcessEnv {
  return {
    ENV_FILE: "e2e-no-env-file",
    DATABASE_URL: config.provisioningDbUrl,
    CANVAS_BASE_URL: config.canvasBaseUrl,
    CANVAS_CLIENT_ID: E2E_CANVAS_CLIENT_ID,
    CANVAS_CLIENT_SECRET: E2E_CANVAS_CLIENT_SECRET,
    WEKNORA_BASE_URL: config.weknoraBaseUrl,
    WEKNORA_PLATFORM_API_KEY: config.weknoraPlatformApiKey,
    WEKNORA_KB_EMBEDDING_MODEL_ID: E2E_KB_EMBEDDING_MODEL_ID,
    WEKNORA_KB_SUMMARY_MODEL_ID: E2E_KB_SUMMARY_MODEL_ID,
    VAULT_ENCRYPTION_KEY: E2E_VAULT_ENCRYPTION_KEY,
    LOG_LEVEL: "warn",
    // Pin the retention windows to the daemon defaults: the child env inherits
    // the developer shell, and an ambient override would change what the
    // retention spec's 400d/5d rows mean.
    ENROLLMENT_LEFT_RETENTION_DAYS: "30",
    ROSTER_LOG_RETENTION_DAYS: "90",
    TOKEN_RETENTION_DAYS: "90",
    DLQ_RETENTION_DAYS: "365",
    ...overrides,
  };
}

export function buildDaemonEnv(
  config: E2eConfig,
  overrides: NodeJS.ProcessEnv = {},
): NodeJS.ProcessEnv {
  return cleanEnv({ ...process.env, ...daemonAppEnv(config, overrides) });
}

/** Run one daemon CLI subcommand to completion (run-once, no watch loop). */
export async function runDaemonOnce(
  config: E2eConfig,
  subcommand: DaemonRunOnceSubcommand,
): Promise<void> {
  if (config.appMode === "image") {
    await runContainerOnce(config, {
      image: config.daemonImage,
      args: ["node", "src/main.ts", subcommand],
      env: daemonAppEnv(config),
    });
    return;
  }
  await run(process.execPath, ["src/main.ts", subcommand], {
    cwd: daemonDir(config),
    env: buildDaemonEnv(config),
    timeoutMs: 180_000,
  });
}

export interface DaemonWatchOptions {
  /** Pending-grant poll interval, in ms. Defaults to 1s for fast convergence. */
  pollIntervalMs?: number;
  /** Dlq replay interval, in ms. Defaults to 1s for fast convergence. */
  dlqReplayIntervalMs?: number;
  /** Retry backoff base, in ms. Defaults to 2s. */
  dlqBaseBackoffMs?: number;
}

/**
 * Start the daemon watch loop as a long-lived process against the e2e
 * databases and fakes, with short intervals so tests converge quickly. The
 * caller must stop it with stopProcess in afterAll. The promise resolves only
 * once the health endpoint answers, so a boot failure (port in use, bad env)
 * surfaces here instead of as an unexplained 90s poll timeout.
 */
export async function startDaemonWatch(
  config: E2eConfig,
  options: DaemonWatchOptions = {},
): Promise<ProcessHandle> {
  await ensurePortAvailable(config.daemonHealthPort);
  const overrides: NodeJS.ProcessEnv = {
    PROVISION_POLL_INTERVAL_MS: String(options.pollIntervalMs ?? 1000),
    DLQ_REPLAY_INTERVAL_MS: String(options.dlqReplayIntervalMs ?? 1000),
    DLQ_BASE_BACKOFF_MS: String(options.dlqBaseBackoffMs ?? 2000),
    // Pinned so an ambient override cannot shrink the tick; the immediate
    // startup sweep is what the specs rely on, not the interval.
    ROSTER_SWEEP_INTERVAL_HOURS: "1",
    HEALTH_PORT: String(config.daemonHealthPort),
  };
  const handle =
    config.appMode === "image"
      ? await startContainerRun(config, {
          name: "daemon-watch",
          image: config.daemonImage,
          args: ["node", "src/main.ts", "watch"],
          env: daemonAppEnv(config, overrides),
          logDir: config.logDir,
        })
      : startProcess("daemon-watch", process.execPath, ["src/main.ts", "watch"], {
          cwd: daemonDir(config),
          env: buildDaemonEnv(config, overrides),
          logDir: config.logDir,
        });
  try {
    await waitForUrl(`http://127.0.0.1:${config.daemonHealthPort}/healthz`, 30_000, "daemon watch");
  } catch (error) {
    // Do not leak a half-started process group when readiness fails.
    await stopProcess(handle);
    throw error;
  }
  return handle;
}
