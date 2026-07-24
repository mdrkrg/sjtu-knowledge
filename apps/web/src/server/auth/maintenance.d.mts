import type Database from "better-sqlite3";

export const AUTH_MAINTENANCE_BATCH_SIZE: number;
export const AUTH_MAINTENANCE_MAX_BATCHES: number;
export const AUTH_MAINTENANCE_INTERVAL_MS: number;
export const AUTH_MAINTENANCE_BACKLOG_RETRY_MS: number;

export interface AuthMaintenanceResult {
  oauthDeleted: number;
  sessionDeleted: number;
  backlog: boolean;
}

export type AuthMaintenanceLogger = (
  level: "info" | "error",
  event: string,
  fields: Record<string, unknown>,
) => void;

export interface AuthMaintenanceTimer {
  unref?(): void;
}

export interface AuthMaintenanceSchedulerOptions {
  sqlite: Database.Database;
  log: AuthMaintenanceLogger;
  now?: () => Date;
  schedule?: (callback: () => void, delay: number) => AuthMaintenanceTimer;
  clear?: (timer: AuthMaintenanceTimer) => void;
}

export interface AuthMaintenanceScheduler {
  initial: AuthMaintenanceResult | undefined;
  stop(): void;
}

export function runAuthMaintenance(sqlite: Database.Database, now?: Date): AuthMaintenanceResult;
export function startAuthMaintenanceScheduler(
  options: AuthMaintenanceSchedulerOptions,
): AuthMaintenanceScheduler;
