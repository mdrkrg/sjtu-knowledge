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

/** How many rows one retention pass deleted, per table. */
export interface RetentionCounts {
  leftEnrollments: number;
  rosterLog: number;
  contentSyncLog: number;
  dlq: number;
  tokens: number;
}

/**
 * Run one retention pass: delete left enrollments older than the enrollment
 * retention period (PII cleanup for students who left), roster sync log
 * entries older than the log retention period, content sync log entries older
 * than the log retention period, dlq entries older than the queue retention
 * period, and tokens whose teacher has no live course involvement and was
 * last involved before the token retention period. The deletions are
 * idempotent, so a run that fails midway simply deletes the remainder next
 * time. Returns how many rows each deletion removed so callers can log the
 * counts as an audit trail.
 */
export async function runRetentionCleanup(
  deps: DaemonDeps,
  policy: RetentionPolicy,
): Promise<RetentionCounts> {
  const daysToMs = (days: number): number => days * 24 * 60 * 60 * 1000;
  const leftCutoff = new Date(Date.now() - daysToMs(policy.leftEnrollmentRetentionDays));
  const rosterLogCutoff = new Date(Date.now() - daysToMs(policy.rosterLogRetentionDays));
  const contentSyncLogCutoff = rosterLogCutoff;
  const dlqCutoff = new Date(Date.now() - daysToMs(policy.dlqRetentionDays));
  const tokenCutoff = new Date(Date.now() - daysToMs(policy.tokenRetentionDays));
  const leftEnrollments = await deps.enrollments.deleteLeftOlderThan(leftCutoff);
  const rosterLog = await deps.rosterLog.deleteOlderThan(rosterLogCutoff);
  const contentSyncLog = await deps.contentSyncLog.deleteOlderThan(contentSyncLogCutoff);
  const dlq = await deps.dlq.deleteOlderThan(dlqCutoff);
  const tokens = await deps.tokens.deleteInactiveOlderThan(tokenCutoff);
  return { leftEnrollments, rosterLog, contentSyncLog, dlq, tokens };
}
