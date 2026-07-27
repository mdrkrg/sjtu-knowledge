# SJTU Knowledge Base

## Prerequisite

- **Node.js**: 26.5.0
- **pnpm**: 11.17.0
- **just**: Optional. If unavailable, use the corresponding commands in `justfile`.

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
