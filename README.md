# SJTU Knowledge Base

## Prerequisite

- **Node.js**: 26.10.0
- **pnpm**: 12.5.1
- **Docker Compose**: required for local PostgreSQL
- **just**: Optional. If unavailable, use the corresponding commands in `justfile`.

pnpm provisions the pinned Node runtime (`devEngines.runtime`, 26.10.0) and uses it for scripts.

Deployable applications live in `apps/*`: `provisioning-web` is the course provisioning Portal; `provisioning-daemon` runs course provisioning and roster synchronization. See each workspace's `AGENTS.md` for scope, layering, and conventions.

## Quick Start

### Local Portal without Canvas or WeKnora

Run `just dev-portal-fake`, then open http://127.0.0.1:4503. The sandbox combines the real
Portal, fake LTI/OAuth, manual daemon actions, and a 17-state gallery. PostgreSQL persists
across runs; each restart requires an explicit reset. See the
[Portal sandbox guide](e2e/dev/README.md#portal-沙箱).

### Provisioning with real upstream services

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

The Provisioning database defaults to `127.0.0.1:5434`. The daemon and Portal must share this database and vault key.

Run the complete single-host stack. `compose.yaml` requires `PROVISIONING_DB_PASSWORD` and it has no
default, so create a root `.env` first:

```sh
cp .env.example .env   # set PROVISIONING_DB_PASSWORD (required); adjust the rest as needed
cp apps/provisioning-web/.env.example apps/provisioning-web/.env   # configure before starting
docker compose up -d
```

The stack starts PostgreSQL, runs the provisioning migrations, then starts the Portal, daemon,
and retention worker. The Portal is exposed on port `3001` by default. The named volume retains
database state.

For native student course entry, set `LTI_HANDOFF_SHARED_SECRET` to the same value in the Portal
and WeKnora, and set `WEKNORA_BASE_URL` and `WEKNORA_FRONTEND_URL` in the Portal. If this
configuration is missing, student handoff returns 503. Teacher login remains available.

The provisioning verification jobs run against a job-scoped PostgreSQL service in GitLab.

```sh
docker compose -f compose.dev.yaml --profile test up -d provisioning-test-db
```

The Provisioning test database is available at `postgres://provisioning:provisioning@localhost:5435/provisioning_test`. Set the appropriate `TEST_DATABASE_URL`; test databases must not be shared with development.

## Git Hooks

```sh
just sync
pnpm hooks:install
```
