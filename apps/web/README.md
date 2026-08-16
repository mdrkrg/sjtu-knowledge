# @sjtu-knowledge/web

SolidStart SSR application with same-origin REST/SSE routes, Drizzle PostgreSQL persistence, Panda CSS, and UnoCSS.

```sh
pnpm --filter @sjtu-knowledge/web dev
pnpm --filter @sjtu-knowledge/web build
pnpm --filter @sjtu-knowledge/web start
pnpm --filter @sjtu-knowledge/web test
pnpm --filter @sjtu-knowledge/web db:migrate
```

UI routes are file based in `src/routes`; server-only database, document, session, retrieval, and LLM modules are in `src/server`. Set `DATABASE_URL`, `WEKNORA_BASE_URL`, `WEKNORA_EMAIL`, and `WEKNORA_PASSWORD` in `.env`. These credentials are used only for server-side SDK session login; never commit a real password.
