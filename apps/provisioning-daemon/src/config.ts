export type LogLevel = "debug" | "info" | "warn" | "error";
export type DaemonStorage = "postgres" | "memory";

export interface DaemonConfig {
  storage: DaemonStorage;
  databaseUrl: string;
  logLevel: LogLevel;
  canvasBaseUrl: string;
  canvasClientId: string;
  canvasClientSecret: string;
  /** Admin access token used only by the bootstrap-canvas fixture tool. */
  canvasAdminToken: string;
  /** Teacher tokens consumed by the grant subcommand (dev stand-in for the portal). */
  grantAccessToken: string;
  grantRefreshToken: string;
  weknoraBaseUrl: string;
  weknoraPlatformApiKey: string;
  vaultEncryptionKey: string;
  provisionPollIntervalMs: number;
  rosterSweepIntervalHours: number;
  dlqBaseBackoffMs: number;
  dlqMaxRetries: number;
}

const DEFAULTS = {
  logLevel: "info",
  provisionPollIntervalMs: 30_000,
  rosterSweepIntervalHours: 6,
  dlqBaseBackoffMs: 300_000,
  dlqMaxRetries: 10,
} as const;

const LOG_LEVELS = new Set<string>(["debug", "info", "warn", "error"]);

/** Thrown when the environment is missing or malformed configuration. */
export class ConfigError extends Error {}

function requireVar(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (value === undefined || value === "") {
    throw new ConfigError(`missing required environment variable: ${name}`);
  }
  return value;
}

function positiveInt(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new ConfigError(`${name} must be a positive integer, got ${raw}`);
  }
  return value;
}

/**
 * Load the daemon configuration from environment variables. Required values
 * are the Canvas OAuth and WeKnora platform credentials; DATABASE_URL is
 * only required for postgres storage, and every interval has a documented
 * default.
 */
export function loadConfig(env: NodeJS.ProcessEnv): DaemonConfig {
  const vaultEncryptionKey = env.VAULT_ENCRYPTION_KEY ?? env.OPS_SESSION_ENCRYPTION_KEY;
  if (vaultEncryptionKey === undefined || vaultEncryptionKey === "") {
    throw new ConfigError("VAULT_ENCRYPTION_KEY or OPS_SESSION_ENCRYPTION_KEY is required");
  }
  const logLevel = env.LOG_LEVEL ?? DEFAULTS.logLevel;
  if (!LOG_LEVELS.has(logLevel)) {
    throw new ConfigError(`LOG_LEVEL must be one of debug, info, warn, error, got ${logLevel}`);
  }
  const storage = (env.STORAGE ?? "postgres") as DaemonStorage;
  if (storage !== "postgres" && storage !== "memory") {
    throw new ConfigError(`STORAGE must be one of postgres, memory, got ${storage}`);
  }
  return {
    storage,
    databaseUrl:
      storage === "postgres" ? requireVar(env, "DATABASE_URL") : (env.DATABASE_URL ?? ""),
    logLevel: logLevel as LogLevel,
    canvasBaseUrl: requireVar(env, "CANVAS_BASE_URL"),
    canvasClientId: requireVar(env, "CANVAS_CLIENT_ID"),
    canvasClientSecret: requireVar(env, "CANVAS_CLIENT_SECRET"),
    canvasAdminToken: env.CANVAS_ADMIN_TOKEN ?? "",
    grantAccessToken: env.CANVAS_ACCESS_TOKEN ?? "",
    grantRefreshToken: env.CANVAS_REFRESH_TOKEN ?? "",
    weknoraBaseUrl: requireVar(env, "WEKNORA_BASE_URL"),
    weknoraPlatformApiKey: requireVar(env, "WEKNORA_PLATFORM_API_KEY"),
    vaultEncryptionKey,
    provisionPollIntervalMs: positiveInt(
      env,
      "PROVISION_POLL_INTERVAL_MS",
      DEFAULTS.provisionPollIntervalMs,
    ),
    rosterSweepIntervalHours: positiveInt(
      env,
      "ROSTER_SWEEP_INTERVAL_HOURS",
      DEFAULTS.rosterSweepIntervalHours,
    ),
    dlqBaseBackoffMs: positiveInt(env, "DLQ_BASE_BACKOFF_MS", DEFAULTS.dlqBaseBackoffMs),
    dlqMaxRetries: positiveInt(env, "DLQ_MAX_RETRIES", DEFAULTS.dlqMaxRetries),
  };
}
