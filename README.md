# SJTU Knowledge Base

`apps/web` is the deployable SolidStart TypeScript application. It serves the SSR UI, REST/SSE API, Drizzle-managed SQLite session data, and OpenAI streaming chat. Future deployable applications belong under `apps/*`; no shared workspace package exists until a second consumer needs one.

## Commands

```sh
pnpm install
pnpm run hooks:install
pnpm dev
pnpm build
pnpm start
pnpm test
pnpm verify
pnpm --filter @sjtu-knowledge/web db:generate
pnpm --filter @sjtu-knowledge/web db:migrate
```

Configure `DATABASE_PATH` (defaults to `./data/sjtu-knowledge.db`), `OPENAI_API_KEY`, and `OPENAI_MODEL`. `OPENAI_BASE_URL` is optional.
