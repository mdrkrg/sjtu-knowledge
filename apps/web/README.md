# @sjtu-knowledge/web

SolidStart SSR application with same-origin REST/SSE routes, Drizzle PostgreSQL persistence, Panda CSS, and UnoCSS.

```sh
pnpm --filter @sjtu-knowledge/web run dev
pnpm --filter @sjtu-knowledge/web run build
pnpm --filter @sjtu-knowledge/web run start
pnpm --filter @sjtu-knowledge/web run codegen       # Panda codegen
pnpm --filter @sjtu-knowledge/web run cssgen        # Panda CSS output
pnpm --filter @sjtu-knowledge/web run db:generate   # generate a Drizzle migration
pnpm --filter @sjtu-knowledge/web run db:migrate
pnpm --filter @sjtu-knowledge/web run typecheck
pnpm --filter @sjtu-knowledge/web run lint
pnpm --filter @sjtu-knowledge/web run test          # hermetic (default gate)
pnpm --filter @sjtu-knowledge/web run test:db
pnpm --filter @sjtu-knowledge/web run test:browser
pnpm --filter @sjtu-knowledge/web run test:stream-recovery
pnpm --filter @sjtu-knowledge/web run test:local    # db + browser + stream-recovery
pnpm --filter @sjtu-knowledge/web run test:coverage
```

UI routes are file based in `src/routes`; server-only database, document, session, retrieval, and LLM modules are in `src/server`. Copy `.env.example` to `.env` and set at least `DATABASE_URL`, `APP_PUBLIC_ORIGIN`, `APP_SESSION_ENCRYPTION_KEY`, and `WEKNORA_BASE_URL`; LTI handoff additionally uses `LTI_HANDOFF_SHARED_SECRET` and read-only `PROVISIONING_DATABASE_URL`. Never commit real secrets.

See `apps/web/AGENTS.md` for the full module layout, conventions, and test-tier rules.
