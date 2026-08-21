import type { DaemonDeps } from "../deps.ts";

export interface RetentionPolicy {
  /** Keep left enrollment rows for this long before deleting them, in days. */
  leftEnrollmentRetentionDays: number;
  /** Keep roster sync log entries for this long before deleting them, in days. */
  rosterLogRetentionDays: number;
  /** Keep a teacher's token this long after their last course involvement, in days. */
  tokenRetentionDays: number;
  /** Keep dlq entries for this long after creation, in days. */
  dlqRetentionDays: number;
}

/**
 * Run one retention pass: delete left enrollments older than the enrollment
 * retention period (PII cleanup for students who left), roster sync log
 * entries older than the log retention period, dlq entries older than the
 * queue retention period, and tokens whose teacher has no live course
 * involvement and was last involved before the token retention period. The
 * deletions are idempotent, so a run that fails midway simply deletes the
 * remainder next time.
 */
export async function runRetentionCleanup(
  deps: DaemonDeps,
  policy: RetentionPolicy,
): Promise<void> {
  const daysToMs = (days: number): number => days * 24 * 60 * 60 * 1000;
  const leftCutoff = new Date(Date.now() - daysToMs(policy.leftEnrollmentRetentionDays));
  const rosterLogCutoff = new Date(Date.now() - daysToMs(policy.rosterLogRetentionDays));
  const contentSyncLogCutoff = rosterLogCutoff;
  const dlqCutoff = new Date(Date.now() - daysToMs(policy.dlqRetentionDays));
  const tokenCutoff = new Date(Date.now() - daysToMs(policy.tokenRetentionDays));
  await deps.enrollments.deleteLeftOlderThan(leftCutoff);
  await deps.rosterLog.deleteOlderThan(rosterLogCutoff);
  await deps.contentSyncLog.deleteOlderThan(contentSyncLogCutoff);
  await deps.dlq.deleteOlderThan(dlqCutoff);
  await deps.tokens.deleteInactiveOlderThan(tokenCutoff);
}
