export type LogLevel = "debug" | "info" | "warn" | "error";
export type DaemonStorage = "postgres" | "memory";

export interface DaemonConfig {
  storage: DaemonStorage;
  databaseUrl: string;
  logLevel: LogLevel;
  /** Pretty-print log lines for terminal use instead of JSON. */
  logPretty: boolean;
  canvasBaseUrl: string;
  canvasClientId: string;
  canvasClientSecret: string;
  /** Admin access token used only by the bootstrap-canvas fixture tool. */
  canvasAdminToken: string;
  /** OAuth redirect URI for the terminal grant flow; OOB needs no registration. */
  canvasOauthRedirectUri: string;
  /** Scopes requested by the terminal grant link; empty means key defaults. */
  canvasOauthScopes: string[];
  weknoraBaseUrl: string;
  weknoraPlatformApiKey: string;
  vaultEncryptionKey: string;
  provisionPollIntervalMs: number;
  rosterSweepIntervalHours: number;
  dlqBaseBackoffMs: number;
  dlqMaxRetries: number;
  /** How long a left enrollment row is kept before deletion, in days. */
  leftEnrollmentRetentionDays: number;
  /** How long roster sync log entries are kept before deletion, in days. */
  rosterLogRetentionDays: number;
  /** How long a teacher's token outlives their last course involvement, in days. */
  tokenRetentionDays: number;
  /** How long dlq entries are kept before deletion, in days. */
  dlqRetentionDays: number;
  /** Port for the watch liveness endpoint. */
  healthPort: number;
  /** WeKnora LTI registration row id for binding pushes; null disables pushes. */
  ltiRegistrationId: number | null;
}

const DEFAULTS = {
  logLevel: "info",
  provisionPollIntervalMs: 30_000,
  rosterSweepIntervalHours: 6,
  dlqBaseBackoffMs: 300_000,
  dlqMaxRetries: 10,
  leftEnrollmentRetentionDays: 30,
  rosterLogRetentionDays: 90,
  tokenRetentionDays: 90,
  dlqRetentionDays: 365,
  healthPort: 8080,
  canvasOauthRedirectUri: "urn:ietf:wg:oauth:2.0:oob",
  canvasOauthScopes: [
    "url:GET|/api/v1/courses/:id",
    "url:GET|/api/v1/courses/:course_id/enrollments",
  ],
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

/** Split a comma-separated env list, dropping empty entries. */
function listFrom(env: NodeJS.ProcessEnv, name: string, fallback: readonly string[]): string[] {
  const raw = env[name];
  if (raw === undefined || raw === "") return [...fallback];
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
}

/** True for the usual yes-style flag values, false otherwise. */
function flagFrom(env: NodeJS.ProcessEnv, name: string): boolean {
  const value = env[name];
  return value === "1" || value === "true" || value === "yes";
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
    logPretty: flagFrom(env, "LOG_PRETTY"),
    canvasBaseUrl: requireVar(env, "CANVAS_BASE_URL"),
    canvasClientId: requireVar(env, "CANVAS_CLIENT_ID"),
    canvasClientSecret: requireVar(env, "CANVAS_CLIENT_SECRET"),
    canvasAdminToken: env.CANVAS_ADMIN_TOKEN ?? "",
    canvasOauthRedirectUri: env.CANVAS_OAUTH_REDIRECT_URI ?? DEFAULTS.canvasOauthRedirectUri,
    canvasOauthScopes: listFrom(env, "CANVAS_OAUTH_SCOPES", DEFAULTS.canvasOauthScopes),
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
    leftEnrollmentRetentionDays: positiveInt(
      env,
      "ENROLLMENT_LEFT_RETENTION_DAYS",
      DEFAULTS.leftEnrollmentRetentionDays,
    ),
    rosterLogRetentionDays: positiveInt(
      env,
      "ROSTER_LOG_RETENTION_DAYS",
      DEFAULTS.rosterLogRetentionDays,
    ),
    tokenRetentionDays: positiveInt(env, "TOKEN_RETENTION_DAYS", DEFAULTS.tokenRetentionDays),
    dlqRetentionDays: positiveInt(env, "DLQ_RETENTION_DAYS", DEFAULTS.dlqRetentionDays),
    healthPort: positiveInt(env, "HEALTH_PORT", DEFAULTS.healthPort),
    ltiRegistrationId: optionalPositiveInt(env, "LTI_REGISTRATION_ID"),
  };
}

/** Parse an optional positive integer env var; unset or empty yields null. */
function optionalPositiveInt(env: NodeJS.ProcessEnv, name: string): number | null {
  const raw = env[name];
  if (raw === undefined || raw === "") return null;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new ConfigError(`${name} must be a positive integer, got ${raw}`);
  }
  return value;
}
