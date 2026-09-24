# Agent Guide

## Project layout

- pnpm workspace (`pnpm@12.5.1`); Node.js `>=26.7.0 <27`.
- Deployable applications live in `apps/*`. The current application is `apps/web` (`@sjtu-knowledge/web`).
- `apps/web` is a SolidStart TypeScript SSR application.
  - `src/routes`: file-based UI routes and same-origin API routes.
  - `src/server`: server-only database, document, session, retrieval, and LLM modules.
  - `src/components`, `src/features`, `src/pages`, `src/shared`: UI and shared application code.
  - `drizzle`: generated and committed database migrations.
  - `styled-system`: generated Panda CSS output; change Panda configuration/source styles, then regenerate instead of hand-editing generated output.
- `e2e` (`@sjtu-knowledge/e2e`) is the Playwright LTI end-to-end workspace: `specs/` (full rig), `specs-smoke/` (fake contract), `harness/` (rig, fakes, seeding), `fakes/` (fake WeKnora and Canvas).
- Do not introduce a shared workspace package until at least a second application consumes it.

## Code conventions

- Write TypeScript/TSX as ESM (`"type": "module"`).
- Follow the existing SolidStart file-based routing and server/client module boundaries. Keep database and other server-only logic under `src/server`.
- Reuse the project's existing patterns and dependencies; do not add abstractions or packages without a concrete need.
- Keep changes scoped. Do not modify generated build output (`.output`, `.vinxi`) or local database files under `data`.
- Never commit secrets. Copy `apps/web/.env.example` to `apps/web/.env` for local configuration; required values are `DATABASE_URL`, `APP_PUBLIC_ORIGIN`, `APP_SESSION_ENCRYPTION_KEY`, and `WEKNORA_BASE_URL`. LTI handoff additionally uses `LTI_HANDOFF_SHARED_SECRET` and `PROVISIONING_DATABASE_URL` (grants read-only); unset `LTI_HANDOFF_SHARED_SECRET` disables the LTI entry path.

## Formatting and linting

Biome is the source of truth for formatting and linting:

- 2-space indentation.
- 100-character line width.
- Double quotes, semicolons, and trailing commas in JavaScript/TypeScript.
- Biome recommended rules apply.
- Unused imports and unused variables are errors.
- `console` usage is a warning; avoid it unless intentional.
- Organize imports with Biome rather than manually maintaining ordering.

Run focused quality checks from the repository root:

```sh
just fix
pnpm typecheck
just check
```

```sh
just fix
```

Will run `biome` `write` and `format` with `--write` for quick fix

## Required verification

- Run the narrowest relevant test for behavioral changes.
- Run `pnpm typecheck` after TypeScript changes.
- While iterating, run `just check`: only workspaces changed against `origin/main` and their dependents, without coverage or production builds.
- Before considering a substantial change complete, run `just verify`: the full gate for every workspace.
- Run `just test-e2e` when LTI entry, handoff, roster sweep, or provisioning change; it is opt-in and not part of `just verify`.
- After a feature added, run `just fix` for lint

## E2E tests

```sh
just e2e-browsers                                 # once: install chromium
pnpm --filter @sjtu-knowledge/e2e run test:fakes  # fake contract only, no compose needed
just test-e2e                                     # full rig: test Postgres + fakes + real web dev server
just test-e2e-images                              # image mode subset, see e2e/CASES.md
```

- `just test-e2e` brings up the `test` compose profile itself; it prefers `docker compose`, falls back to `podman compose`, and accepts `LTI_E2E_COMPOSE_COMMAND` for another provider.
- Ports derive from `LTI_E2E_PORT_BASE` (default `4300`: web 4300, portal 4301, fake WeKnora 4302, fake Canvas 4303, daemon health 4304); raise it when local ports are occupied, otherwise the rig aborts with a port-in-use error.
- Each run drops and recreates the `sjtu_knowledge_e2e` and `provisioning_e2e` databases, then migrates them. Case inventory: `e2e/CASES.md`.
