import type { DaemonDeps } from "../deps.ts";

export interface RetentionPolicy {
  /** Keep left enrollment rows for this long before deleting them, in days. */
  leftEnrollmentRetentionDays: number;
  /** Keep roster sync log entries for this long before deleting them, in days. */
  rosterLogRetentionDays: number;
}

/**
 * Run one retention pass: delete left enrollments older than the enrollment
 * retention period (PII cleanup for students who left) and roster sync log
 * entries older than the log retention period. The deletions are idempotent,
 * so a run that fails midway simply deletes the remainder next time.
 */
export async function runRetentionCleanup(
  deps: DaemonDeps,
  policy: RetentionPolicy,
): Promise<void> {
  const leftCutoff = new Date(
    Date.now() - policy.leftEnrollmentRetentionDays * 24 * 60 * 60 * 1000,
  );
  const logCutoff = new Date(Date.now() - policy.rosterLogRetentionDays * 24 * 60 * 60 * 1000);
  await deps.enrollments.deleteLeftOlderThan(leftCutoff);
  await deps.rosterLog.deleteOlderThan(logCutoff);
}
