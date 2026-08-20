---
status: accepted
---

# Use hermetic tests as the merge gate

Merge requests are gated only by SDK and Web Hermetic Tests because process-external resources made the existing CI result dependent on unavailable or unstable environments. The gate rejects every socket connection, retry, skip, todo, conditional skip, and focused test; it reports Web hermetic coverage without a threshold while retaining the SDK thresholds.

PostgreSQL, browser, and stream-recovery behavior remain Local Environment Tests rather than CI or release gates. They are exposed as separate resource-specific commands plus a fail-fast aggregate command and are run at developer discretion; this deliberately accepts that a green pipeline does not prove those behaviors. Database tests own an ephemeral PostgreSQL container on a dynamic port, while browser tests use Playwright-managed Chromium.
