# Agent Guide

## Project layout

- pnpm workspace (`pnpm@11.17.0`); Node.js `>=26.5.0 <27`.
- Deployable applications live in `apps/*`. The current application is `apps/web` (`@sjtu-knowledge/web`).
- `apps/web` is a SolidStart TypeScript SSR application.
  - `src/routes`: file-based UI routes and same-origin API routes.
  - `src/server`: server-only database, document, session, retrieval, and LLM modules.
  - `src/components`, `src/features`, `src/pages`, `src/shared`: UI and shared application code.
  - `drizzle`: generated and committed database migrations.
  - `styled-system`: generated Panda CSS output; change Panda configuration/source styles, then regenerate instead of hand-editing generated output.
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
pnpm test
```

```sh
just fix
```

Will run `biome` `write` and `format` with `--write` for quick fix

## Required verification

- Run the narrowest relevant test for behavioral changes.
- Run `pnpm typecheck` after TypeScript changes.
- Before considering a substantial change complete, run: `just verify`, which runs Panda code generation, Biome checks, TypeScript checking, Vitest, and a production build.

- After a feature added, run `just fix` for lint
