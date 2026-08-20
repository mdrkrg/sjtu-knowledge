# Independent Provisioning Portal

The browser-facing Provisioning Portal is a separate SSR application and process from the provisioning daemon, while both share the Provisioning PostgreSQL database and the existing daemon schema. The Portal owns jAccount sessions, Canvas OAuth transactions, teacher course selection, consent records, administrator allowlist, and Portal audit events; the daemon remains the owner of provisioning execution, roster convergence, token refresh, and DLQ processing. This preserves the daemon's existing model and protocols while adding the missing browser entry point. Portal writes to shared daemon tables use conditional transactions and must not overwrite daemon-generated resource mappings or concurrent state changes.

## Considered Options

- Run SSR inside the daemon: rejected because browser sessions, OAuth callbacks, public HTTP exposure, and background processing would share one failure and scaling boundary.
- Add the feature to `apps/web`: rejected because the Provisioning Application has a separate identity, credential, database, and operational boundary.
- Use a separate Portal database: rejected because the Portal must display and enqueue against the daemon's authoritative provisioning state without inventing a synchronization protocol.

## Consequences

The Portal and daemon require compatible migrations and shared database deployment coordination. The first Portal release supports only operations expressible without changing daemon behavior: teacher authorization and consent, original-primary reauthorization, DLQ retry scheduling, and administrator allowlist maintenance. It does not implement governance pause/resume/archive/delete, primary-teacher replacement, or DLQ abandonment.
