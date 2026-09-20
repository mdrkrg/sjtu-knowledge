# Unified Provisioning Course Views

The teacher-facing Portal uses `/courses` as one Teacher Course Center over the union of current Canvas teacher-visible courses and locally recorded authorization or provisioning state; `/authorize` redirects there. Authorization, Course Workspace availability, content synchronization, roster convergence, and pause state remain distinct facts in one course context. Administrators retain a separate global course view because their scope, diagnostics, and governance permissions differ from a teacher's consent and course visibility.

The Portal remains a database-backed control and read surface, not a daemon execution surface. Initial provisioning failures are recovered manually through existing daemon operations after administrator review; DLQ state is read-only in the Portal. The daemon may project WeKnora content-sync observations into PostgreSQL for display, but the Portal does not receive the WeKnora platform credential or gain DLQ execution capability.

## Considered Options

- Keep separate authorization and management pages: rejected because teachers cannot see existing authorization and operational state while choosing a course.
- Merge teacher and administrator courses into one role-conditioned page: rejected because Canvas visibility, consent ownership, global governance, and sensitive diagnostics have different authorization boundaries.
- Let teachers or Portal administrators retry initial provisioning: rejected because partially persisted external creation cannot currently guarantee duplicate-free replay without operator review.
- Let the Portal query WeKnora directly for content-sync state: rejected because it would expose the platform credential to another process and blur the existing execution boundary.

## Consequences

Provisioning Web needs a merged Canvas-and-local teacher read model and a daemon-owned content-sync projection. `/courses` becomes the only teacher workflow, authorization becomes a single-course confirmed action, and internal provisioning failures produce support-facing teacher status plus read-only administrator diagnostics. Existing Portal DLQ scheduling endpoints and controls are removed; daemon watch and CLI behavior remain unchanged.

Superseded in part by 0007 (`0007-daemon-owned-dlq-replay.md`).
