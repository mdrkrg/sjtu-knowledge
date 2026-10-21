import type { Pool, PoolConfig } from "pg";
import type {
  AuthMaintenanceLogger,
  AuthMaintenanceScheduler,
  AuthMaintenanceSchedulerOptions,
} from "./auth/maintenance.mjs";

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

export function validateWebRuntimeEnvironment(environment?: NodeJS.ProcessEnv): WebRuntimeConfig;
export function startWebRuntime(options: WebRuntimeOptions): WebRuntime;
