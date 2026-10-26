import { Pool, type PoolConfig } from "pg";
import { requireSessionEncryptionKey } from "./auth/crypto";
import {
  type AuthMaintenanceLogger,
  type AuthMaintenanceScheduler,
  type AuthMaintenanceSchedulerOptions,
  startAuthMaintenanceScheduler,
} from "./auth/maintenance.mjs";

const VALID_LOG_LEVELS = new Set(["debug", "info", "warn", "error", "fatal"]);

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

  const encryptionKey = requireSessionEncryptionKey(environment.APP_SESSION_ENCRYPTION_KEY);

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
