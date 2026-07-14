# @sjtu-knowledge/web

SolidStart SSR application with same-origin REST/SSE routes, Drizzle SQLite persistence, Panda CSS, and UnoCSS.

```sh
pnpm --filter @sjtu-knowledge/web dev
pnpm --filter @sjtu-knowledge/web build
pnpm --filter @sjtu-knowledge/web start
pnpm --filter @sjtu-knowledge/web test
pnpm --filter @sjtu-knowledge/web db:migrate
```

UI routes are file based in `src/routes`; server-only database, document, session, retrieval, and LLM modules are in `src/server`. Set `DATABASE_PATH`, `OPENAI_API_KEY`, `OPENAI_MODEL`, and optionally `OPENAI_BASE_URL` in `.env`.
