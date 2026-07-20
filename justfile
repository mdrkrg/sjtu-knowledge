sync:
    pnpm install

build: migrate
    pnpm --filter @sjtu-knowledge/weknora-sdk build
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
    - mkdir apps/web/data
    pnpm --filter @sjtu-knowledge/web db:generate
    cd apps/web && pnpm --filter @sjtu-knowledge/web db:migrate
