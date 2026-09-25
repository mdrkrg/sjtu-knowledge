---
status: accepted
---

# Use controlled tests as the merge gate

Merge requests are gated by SDK and Web Hermetic Tests plus Database Tests against an isolated PostgreSQL service. Hermetic Tests reject every socket connection, retry, skip, todo, conditional skip, and focused test; they report Web hermetic coverage without a threshold while retaining the SDK thresholds. Database Tests run as a blocking step in the Web verification job so PostgreSQL migrations, constraints, and transaction behavior are verified without weakening hermetic isolation.

GitLab supplies a job-scoped PostgreSQL 18 service, while the local `test:db` command owns an ephemeral container on a dynamic port. Browser and stream-recovery behavior remain non-gating Local Environment Tests exposed through resource-specific commands plus a fail-fast aggregate command; a green pipeline deliberately does not prove those behaviors.
