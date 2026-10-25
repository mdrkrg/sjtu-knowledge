import { Pool, type PoolConfig } from "pg";
import {
  type AuthMaintenanceLogger,
  type AuthMaintenanceScheduler,
  type AuthMaintenanceSchedulerOptions,
  startAuthMaintenanceScheduler,
} from "./auth/maintenance.mjs";

const VALID_LOG_LEVELS = new Set(["debug", "info", "warn", "error", "fatal"]);
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

// Mirrors the canonical base64 check in auth/crypto.ts so a malformed key fails
// at startup instead of on the first encrypted session token.
const isEncryptionKey = (encoded: string | undefined): encoded is string => {
  if (!encoded || !BASE64_PATTERN.test(encoded)) return false;
  const key = Buffer.from(encoded, "base64");
  return (
    key.byteLength === 32 &&
    encoded.replace(/=+$/, "") === key.toString("base64").replace(/=+$/, "")
  );
};

export interface WebRuntimeConfig {
  databaseUrl: string;
  encryptionKey: string;
  logLevel: string;
  publicOrigin: string;
}

export interface WebRuntimeOptions {
  environment?: NodeJS.ProcessEnv;
  log: AuthMaintenanceLogger;
  createPool?: (config: PoolConfig) => Pool;
  startScheduler?: (options: AuthMaintenanceSchedulerOptions) => AuthMaintenanceScheduler;
}

export interface WebRuntime {
  authMaintenance: AuthMaintenanceScheduler;
  config: WebRuntimeConfig;
  pool: Pool;
  stop(): Promise<void>;
}

export function validateWebRuntimeEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
): WebRuntimeConfig {
  const logLevel = environment.LOG_LEVEL ?? "info";
  if (!VALID_LOG_LEVELS.has(logLevel)) throw new Error(`Invalid LOG_LEVEL: ${logLevel}`);

  const publicOrigin = environment.APP_PUBLIC_ORIGIN;
  if (!publicOrigin || URL.parse(publicOrigin)?.origin !== publicOrigin)
    throw new Error("APP_PUBLIC_ORIGIN must be an exact URL origin");

  const encryptionKey = environment.APP_SESSION_ENCRYPTION_KEY;
  if (!isEncryptionKey(encryptionKey))
    throw new Error("APP_SESSION_ENCRYPTION_KEY must be a 32-byte base64 value");

  const databaseUrl = environment.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required");

  return { databaseUrl, encryptionKey, logLevel, publicOrigin };
}

export function startWebRuntime({
  environment = process.env,
  log,
  createPool = (config) => new Pool(config),
  startScheduler = startAuthMaintenanceScheduler,
}: WebRuntimeOptions): WebRuntime {
  const config = validateWebRuntimeEnvironment(environment);
  const pool = createPool({ connectionString: config.databaseUrl });
  const authMaintenance = startScheduler({ database: { pool }, log });
  let stopped = false;

  return {
    authMaintenance,
    config,
    pool,
    async stop() {
      if (stopped) return;
      stopped = true;
      authMaintenance.stop();
      await pool.end();
    },
  };
}
