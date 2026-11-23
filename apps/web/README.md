# @sjtu-knowledge/web

> Status: Deprecated. The students' web entrance is now replaced by native WeKnora UI.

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

Knowledge base creation requires `WEKNORA_KB_EMBEDDING_MODEL_ID` and `WEKNORA_KB_SUMMARY_MODEL_ID`. Ensure both models exist, have the correct types, and are accessible to target workspaces. Missing or blank IDs block creation. Existing knowledge bases are unchanged.

The build defaults to the root path. To mount it below an origin, set the build-time-only
`APP_BASE_PATH` (for example, `APP_BASE_PATH=/web/ pnpm run build`). For the container image, pass
`--build-arg APP_BASE_PATH=/web/`. Keep `APP_PUBLIC_ORIGIN` as a pure origin without `/web`.
`just test-e2e` always rebuilds and smoke-tests the Web and Portal production outputs below `/web/`
and `/provisioning/`; set `LTI_E2E_SUBPATH=1` to run the full LTI suite below those paths as well.

## Local fake mode

Run the Web app against deterministic fake upstreams, with no real WeKnora, model, Canvas, or
`.env` setup. Requires Docker or Podman Compose; run from the repository root:

```sh
just dev-web-fake
# Or: pnpm install && pnpm --filter @sjtu-knowledge/e2e run dev:web
```

Open **http://127.0.0.1:4400** and sign in as `teacher@dev.invalid` (owner) or
`student@dev.invalid` (read-only) with password **`fake-password`**. The fake upstreams run
alongside: WeKnora on `4401`, an OpenAI-compatible echo on `4402/v1`, and a dedicated PostgreSQL
at `127.0.0.1:5436/sjtu_knowledge_dev_fake`.

Only the upstreams are fake: authentication, CSRF, SSE, and persistence run the real code paths.
The server binds `127.0.0.1` only, refuses `NODE_ENV=production`, and overrides upstream settings
without touching `.env`.

Supported: Markdown/TXT uploads (5 MiB), streaming chat, titles, and citation highlighting.
Retrieval and echo return deterministic fixtures, so they exercise plumbing, not answer quality.
Not supported: PDF/Office/image parsing, OAuth/LTI/Canvas sync, and workspace/invitation mutations.

Conversations and cards persist across restarts, but uploads and fake edits reset, so old upload
references may fail. Sign in again after restarting. Ctrl+C stops the app and fakes but leaves
PostgreSQL and its volume running; the command never drops databases.

Overrides:

| Variable | Controls | Default |
| --- | --- | --- |
| `WEB_FAKE_PORT_BASE` | First of three consecutive HTTP ports | `4400` |
| `WEB_FAKE_DB_PORT` | PostgreSQL port | `5436` |
| `WEB_FAKE_COMPOSE_COMMAND` | Compose provider | Docker, then Podman |

Keep the database port stable between runs and do not share it concurrently; a port conflict fails
instead of shifting. The Web log path is printed at startup, and each fake exposes
`GET /__test/requests`, which records upstream requests including login bodies.

Config isolation is smoke-tested by `pnpm --filter @sjtu-knowledge/e2e run test:fakes`
([CASES](../../e2e/CASES.md)). See `apps/web/AGENTS.md` for the full module layout, conventions,
and test-tier rules.
