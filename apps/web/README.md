# @sjtu-knowledge/web

SolidStart SSR application with same-origin REST/SSE routes, Drizzle SQLite persistence, Panda CSS, and UnoCSS.

```sh
pnpm --filter @sjtu-knowledge/web dev
pnpm --filter @sjtu-knowledge/web build
pnpm --filter @sjtu-knowledge/web start
pnpm --filter @sjtu-knowledge/web test
pnpm --filter @sjtu-knowledge/web db:migrate
```

UI routes are file based in `src/routes`; server-only database, document, session, retrieval, and LLM modules are in `src/server`. Set `DATABASE_PATH`, `WEKNORA_BASE_URL`, and `WEKNORA_API_KEY` in `.env`.
