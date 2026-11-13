import { parseCanvasOauthScopes } from "@sjtu-knowledge/provisioning-core";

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
  weknoraKbEmbeddingModelId: string;
  weknoraKbSummaryModelId: string;
  vaultEncryptionKey: string;
  provisionPollIntervalMs: number;
  rosterSweepIntervalHours: number;
  /** How often the watch loop replays due dlq entries. */
  dlqReplayIntervalMs: number;
  dlqBaseBackoffMs: number;
  dlqMaxRetries: number;
  /** Attempts before a management converge operation is marked exhausted. */
  managementMaxAttempts: number;
  /** First retry delay for a management converge operation. */
  managementBaseBackoffMs: number;
  /** Upper bound for management converge backoff. */
  managementMaxBackoffMs: number;
  /** How long a left enrollment row is kept before deletion, in days. */
  leftEnrollmentRetentionDays: number;
  /** How long roster sync log entries are kept before deletion, in days. */
  rosterLogRetentionDays: number;
  /** How long a teacher's token outlives their last course involvement, in days. */
  tokenRetentionDays: number;
  /** How long dlq entries are kept before deletion, in days. */
  dlqRetentionDays: number;
  /** How often `retention-cleanup --loop` runs a pass, in seconds. */
  retentionCleanupIntervalSeconds: number;
  /** Port for the health endpoint served by watch and the retention loop. */
  healthPort: number;
}

const DEFAULTS = {
  logLevel: "info",
  provisionPollIntervalMs: 30_000,
  rosterSweepIntervalHours: 6,
  dlqReplayIntervalMs: 300_000,
  dlqBaseBackoffMs: 300_000,
  dlqMaxRetries: 10,
  managementMaxAttempts: 8,
  managementBaseBackoffMs: 30_000,
  managementMaxBackoffMs: 1_800_000,
  leftEnrollmentRetentionDays: 30,
  rosterLogRetentionDays: 90,
  tokenRetentionDays: 90,
  dlqRetentionDays: 365,
  retentionCleanupIntervalSeconds: 86_400,
  healthPort: 8080,
  canvasOauthRedirectUri: "urn:ietf:wg:oauth:2.0:oob",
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
    canvasOauthScopes: parseCanvasOauthScopes(env.CANVAS_OAUTH_SCOPES),
    weknoraBaseUrl: requireVar(env, "WEKNORA_BASE_URL"),
    weknoraPlatformApiKey: requireVar(env, "WEKNORA_PLATFORM_API_KEY"),
    // Only creating a KB requires these; failures belong to the course's DLQ.
    weknoraKbEmbeddingModelId: env.WEKNORA_KB_EMBEDDING_MODEL_ID?.trim() ?? "",
    weknoraKbSummaryModelId: env.WEKNORA_KB_SUMMARY_MODEL_ID?.trim() ?? "",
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
    dlqReplayIntervalMs: positiveInt(env, "DLQ_REPLAY_INTERVAL_MS", DEFAULTS.dlqReplayIntervalMs),
    dlqBaseBackoffMs: positiveInt(env, "DLQ_BASE_BACKOFF_MS", DEFAULTS.dlqBaseBackoffMs),
    dlqMaxRetries: positiveInt(env, "DLQ_MAX_RETRIES", DEFAULTS.dlqMaxRetries),
    managementMaxAttempts: positiveInt(
      env,
      "MANAGEMENT_MAX_ATTEMPTS",
      DEFAULTS.managementMaxAttempts,
    ),
    managementBaseBackoffMs: positiveInt(
      env,
      "MANAGEMENT_BASE_BACKOFF_MS",
      DEFAULTS.managementBaseBackoffMs,
    ),
    managementMaxBackoffMs: positiveInt(
      env,
      "MANAGEMENT_MAX_BACKOFF_MS",
      DEFAULTS.managementMaxBackoffMs,
    ),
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
    retentionCleanupIntervalSeconds: positiveInt(
      env,
      "RETENTION_CLEANUP_INTERVAL_SECONDS",
      DEFAULTS.retentionCleanupIntervalSeconds,
    ),
    healthPort: positiveInt(env, "HEALTH_PORT", DEFAULTS.healthPort),
  };
}
