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
