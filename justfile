sync:
    pnpm install
    @mkdir apps/web/data

build: sync
    pnpm build

dev: build
    pnpm dev

test:
    pnpm test

verify:
    pnpm verify

fix:
    pnpm biome format --write
    pnpm biome check --write

migrate: sync
    pnpm --filter @sjtu-knowledge/web db:generate
    cd apps/web && pnpm --filter @sjtu-knowledge/web db:migrate
