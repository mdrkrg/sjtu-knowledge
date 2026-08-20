# Independent Provisioning Portal

The browser-facing Provisioning Portal is a separate SSR application and process from the provisioning daemon, while both share the Provisioning PostgreSQL database and the existing daemon schema. Canvas OAuth establishes Portal sessions and teacher authorization in one flow: Canvas user ID identifies the authenticated Portal session, while the verified Canvas profile email identifies administrator allowlist membership and remains the daemon-compatible teacher and credential key. The Portal owns Canvas OAuth transactions, teacher course selection, consent records, administrator allowlist, and Portal audit events; the daemon remains the owner of provisioning execution, roster convergence, token refresh, and DLQ processing.

## Considered Options

- Run SSR inside the daemon: rejected because browser sessions, OAuth callbacks, public HTTP exposure, and background processing would share one failure and scaling boundary.
- Add the feature to `apps/web`: rejected because the Provisioning Application has a separate identity, credential, database, and operational boundary.
- Use a separate Portal database: rejected because the Portal must display and enqueue against the daemon's authoritative provisioning state without inventing a synchronization protocol.

## Consequences

The Portal and daemon require compatible migrations and shared database deployment coordination. The first Portal release supports only operations expressible without changing daemon behavior: teacher authorization and consent, original-primary reauthorization, DLQ retry scheduling, and administrator allowlist maintenance. It does not implement governance pause/resume/archive/delete, primary-teacher replacement, or DLQ abandonment.
