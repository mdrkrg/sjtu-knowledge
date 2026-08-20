# Verification

The verification context defines what a passing result proves and which execution environments participate in that proof.

## Language

**Merge Gate**:
The Hermetic Test and Database Test sets that every merge request must pass. A green Merge Gate proves both sets passed, but does not prove Browser Test or Stream Recovery Test behavior.
_Avoid_: CI passed, all tests passed

**Hermetic Test**:
A test whose resources live entirely inside its process and that cannot establish process-external connections, including loopback connections.
_Avoid_: Unit test, no-dependency test

**Local Environment Test**:
A non-gating test that uses a developer-controlled process-external resource and is run at the developer's discretion.
_Avoid_: Integration test, CI test

**Database Test**:
A gating test that verifies behavior against an isolated PostgreSQL instance supplied by the execution environment.

**Browser Test**:
A Local Environment Test that verifies browser-visible behavior with controlled application responses.

**Stream Recovery Test**:
A Local Environment Test that verifies recovery across browser, application, persistence, and streamed-provider interactions.
