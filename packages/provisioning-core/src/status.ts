/**
 * Cross-boundary decisions the portal and the daemon must agree on. The
 * portal cannot import the repositories (they pull in drizzle / postgres), so
 * anything both sides need to decide by the same rule lives here.
 */

/**
 * Prefixes the daemon writes into dlq.error when it parks an entry
 * (documented in recovery-playbook.md, whose operators query these exact
 * strings). The portal classifies entries by the same markers, so both
 * sides must agree on them.
 */
export const DLQ_PARK_REASONS = {
  retryCapReached: "retry cap reached",
  unreplayable: "unreplayable",
} as const;

/** The park reason recorded on an entry, or null while it is still retrying. */
export type DlqParkReason = keyof typeof DLQ_PARK_REASONS | null;

export function dlqParkReason(error: string | null): DlqParkReason {
  if (error === null) return null;
  return (
    (Object.keys(DLQ_PARK_REASONS) as Exclude<DlqParkReason, null>[]).find((reason) =>
      error.startsWith(DLQ_PARK_REASONS[reason]),
    ) ?? null
  );
}

/**
 * Grant statuses a revocation demand cannot land on: a deletion is already
 * rolling forward, or the workspace is already gone. The repository refuses
 * the demand and the card hides the action by reading this same list, so the
 * two can no longer disagree about whether revoking is possible.
 */
export const REVOCATION_BLOCKED_STATUSES = ["deleting", "delete_error", "purged"] as const;

/**
 * Whether the blocked list contains a grant status. It takes a plain string so
 * the portal's card can ask about a view-model status without importing the
 * grant enums (and without a cast).
 */
export function isRevocationBlocked(status: string | null): boolean {
  return status !== null && (REVOCATION_BLOCKED_STATUSES as readonly string[]).includes(status);
}
