# SJTU Knowledge Base

## Prerequisite

- **Node.js**: 26.5.0
- **pnpm**: 11.17.0
- **Docker Compose**: required for local PostgreSQL
- **just**: Optional. If unavailable, use the corresponding commands in `justfile`.

`apps/web` is the deployable SolidStart TypeScript application. It serves the SSR UI, REST/SSE API, PostgreSQL-backed session data, and OpenAI streaming chat.

## Quick Start

Start the development database:

```sh
docker compose -f compose.dev.yaml up -d postgres
cp apps/web/.env.example apps/web/.env
pnpm --filter @sjtu-knowledge/web run db:migrate
pnpm --filter @sjtu-knowledge/web run dev
```

The development defaults use PostgreSQL user `postgres`, password `postgres`, and database `sjtu_knowledge`. Override `DATABASE_URL` in `apps/web/.env` when needed. Generate `APP_SESSION_ENCRYPTION_KEY` with `openssl rand -base64 32`.

Run the complete single-host stack:

```sh
docker compose up -d
```

The complete stack starts PostgreSQL, runs the one-shot migration service, and starts Web only after migrations succeed. PostgreSQL is reachable only inside the Compose network and persists in the `postgres-data` named volume.

The merge gate runs only Hermetic Tests. These tests reject process-external connections,
including loopback connections:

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

GitLab runs the same Database Tests as a blocking job against a job-scoped PostgreSQL service.
`test:db:ci` is reserved for CI and consumes `TEST_DATABASE_URL`; local development should use
`test:db` so the test database lifecycle remains isolated and automatic.

## Git Hooks

```sh
just sync
pnpm hooks:install
```
