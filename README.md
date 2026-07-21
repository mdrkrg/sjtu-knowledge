# SJTU Knowledge Base

## Prerequisite

- **nodejs**: 26
- **pnpm**: 11
- **just**: Optional. If you doesn't have, see `jusfile` for commands

`apps/web` is the deployable SolidStart TypeScript application. It serves the SSR UI, REST/SSE API, Drizzle-managed SQLite session data, and OpenAI streaming chat. Future deployable applications belong under `apps/*`; no shared workspace package exists until a second consumer needs one.

## Git Hooks

```sh
just sync
pnpm hooks:install
```

To run quick fix with `biome`, run

```sh
just fix
```

## Quick Start

```sh
just migrate
# Optional: Create and update apps/web/.env
# Configure `DATABASE_PATH` (defaults to `./data/sjtu-knowledge.db`), `WEKNORA_BASE_URL`, `WEKNORA_EMAIL`, and `WEKNORA_PASSWORD`. Credentials are used only by the server-side SDK session; never commit a real password.
pnpm dev
```
