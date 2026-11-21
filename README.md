# SJTU Knowledge Base

## Prerequisite

- **Node.js**: 26.10.0
- **pnpm**: 12.5.1
- **Docker Compose**: required for local PostgreSQL
- **just**: Optional. If unavailable, use the corresponding commands in `justfile`.

pnpm provisions the pinned Node runtime (`devEngines.runtime`, 26.10.0) and uses it for scripts.

Deployable applications live in `apps/*`: `web` serves the SSR UI, REST/SSE API, PostgreSQL-backed session data, and OpenAI streaming chat; `provisioning-web` is the course provisioning Portal; `provisioning-daemon` runs course provisioning and roster synchronization. See each workspace's `AGENTS.md` for scope, layering, and conventions.

## Quick Start

### Local Web without upstream services

Run `just dev-web-fake`. See [local fake mode](apps/web/README.md#local-fake-mode)
for accounts, prerequisites, and data-retention limits.

### Local Portal without Canvas or WeKnora

Run `just dev-portal-fake`, then open http://127.0.0.1:4503. The sandbox combines the real
Portal, fake LTI/OAuth, manual daemon actions, and a 17-state gallery. PostgreSQL persists
across runs; each restart requires an explicit reset. See the
[Portal sandbox guide](e2e/dev/README.md#portal-沙箱).

### Web with real upstream services

Start the Web development database:

```sh
docker compose -f compose.dev.yaml up -d web-db
cp apps/web/.env.example apps/web/.env
pnpm --filter @sjtu-knowledge/web run db:migrate
pnpm --filter @sjtu-knowledge/web run dev
```

The Web defaults use PostgreSQL user `postgres`, password `postgres`, database `sjtu_knowledge`, and `127.0.0.1:5432`. Override `DATABASE_URL` in `apps/web/.env` when needed. Generate `APP_SESSION_ENCRYPTION_KEY` with `openssl rand -base64 32`.

Start the shared Provisioning development database and both Provisioning processes:

```sh
docker compose -f compose.dev.yaml up -d provisioning-db
cp apps/provisioning-daemon/.env.example apps/provisioning-daemon/.env
cp apps/provisioning-web/.env.example apps/provisioning-web/.env
# Set both DATABASE_URL values to:
# postgres://provisioning:provisioning@localhost:5434/provisioning
# Use the same VAULT_ENCRYPTION_KEY in both files.
pnpm --filter @sjtu-knowledge/provisioning-core run build
DATABASE_URL=postgres://provisioning:provisioning@localhost:5434/provisioning pnpm --filter @sjtu-knowledge/provisioning-core run db:migrate
pnpm --filter @sjtu-knowledge/provisioning-daemon run dev
# In a second terminal:
pnpm --filter @sjtu-knowledge/provisioning-web run dev
```

The Provisioning database defaults to `127.0.0.1:5434`, avoiding the Web database on port 5432. The daemon and Portal must share this database and vault key.

Run the complete single-host stack. `compose.yaml` requires `PROVISIONING_DB_PASSWORD` and it has no
default, so create a root `.env` first:

```sh
cp .env.example .env   # set PROVISIONING_DB_PASSWORD (required); adjust the rest as needed
cp apps/provisioning-web/.env.example apps/provisioning-web/.env   # configure before starting
docker compose up -d
```

The complete stack starts both PostgreSQL 18 Alpine services, runs the Web and Provisioning
one-shot migrations, then starts Web, Provisioning Portal, and Provisioning daemon after their
respective migrations succeed. The Portal is exposed on port `3001` by default. Named volumes
retain database state.

For native student course entry, set `LTI_HANDOFF_SHARED_SECRET` to the same value in the Portal
and WeKnora, and set `WEKNORA_BASE_URL` and `WEKNORA_FRONTEND_URL` in the Portal. If this
configuration is missing, student handoff returns 503. Teacher login remains available.

The merge gate runs Hermetic Tests plus Database Tests. Hermetic Tests reject process-external
connections, including loopback connections:

```sh
pnpm --filter @sjtu-knowledge/web run test:hermetic
```

Local Environment Tests are opt-in. Database tests create, migrate, and remove an isolated
PostgreSQL container on a dynamic port. Browser tests use Playwright-managed Chromium:

```sh
pnpm --filter @sjtu-knowledge/web run test:db
pnpm --filter @sjtu-knowledge/web run test:browser
pnpm --filter @sjtu-knowledge/web run test:stream-recovery
pnpm --filter @sjtu-knowledge/web run test:local
```

GitLab runs the same Database Tests as a blocking step inside the Web verification job against a
job-scoped PostgreSQL service. `test:db:ci` is reserved for CI and consumes `TEST_DATABASE_URL`;
local development should use `test:db` so the test database lifecycle remains isolated and automatic.

```sh
docker compose -f compose.dev.yaml --profile test up -d web-test-db provisioning-test-db
```

The Web test database is available at `postgres://postgres:postgres@localhost:5433/sjtu_knowledge_test`. The Provisioning test database is available at `postgres://provisioning:provisioning@localhost:5435/provisioning_test`. Set the appropriate `TEST_DATABASE_URL`; test databases must not be shared with development.

## Git Hooks

```sh
just sync
pnpm hooks:install
```
