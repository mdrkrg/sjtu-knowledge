import { Pool } from "pg";
import { startAuthMaintenanceScheduler } from "./auth/maintenance.mjs";

const VALID_LOG_LEVELS = new Set(["debug", "info", "warn", "error", "fatal"]);

export function validateWebRuntimeEnvironment(environment = process.env) {
  const logLevel = environment.LOG_LEVEL ?? "info";
  if (!VALID_LOG_LEVELS.has(logLevel)) throw new Error(`Invalid LOG_LEVEL: ${logLevel}`);

  const publicOrigin = environment.APP_PUBLIC_ORIGIN;
  let parsedOrigin;
  try {
    parsedOrigin = publicOrigin ? new URL(publicOrigin) : undefined;
  } catch {
    parsedOrigin = undefined;
  }
  if (!publicOrigin || parsedOrigin?.origin !== publicOrigin)
    throw new Error("APP_PUBLIC_ORIGIN must be an exact URL origin");

  const encryptionKey = environment.APP_SESSION_ENCRYPTION_KEY;
  if (!encryptionKey || Buffer.from(encryptionKey, "base64").byteLength !== 32)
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
}) {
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
      authMaintenance?.stop();
      await pool.end();
    },
  };
}
