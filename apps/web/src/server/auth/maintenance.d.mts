import type { DatabaseConnection } from "../db/client";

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
  database: Pick<DatabaseConnection, "pool">;
  log: AuthMaintenanceLogger;
  now?: () => Date;
  schedule?: (callback: () => void, delay: number) => AuthMaintenanceTimer;
  clear?: (timer: AuthMaintenanceTimer) => void;
}

export interface AuthMaintenanceScheduler {
  initial: Promise<AuthMaintenanceResult | undefined>;
  stop(): void;
}

export function runAuthMaintenance(
  database: Pick<DatabaseConnection, "pool">,
  now?: Date,
): Promise<AuthMaintenanceResult>;
export function startAuthMaintenanceScheduler(
  options: AuthMaintenanceSchedulerOptions,
): AuthMaintenanceScheduler;
