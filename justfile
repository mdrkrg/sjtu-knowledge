sync:
    pnpm install

dev:
    pnpm dev

test:
    pnpm test

verify:
    pnpm verify

fix:
    pnpm biome format --write
    pnpm biome check --write

migrate:
    pnpm --filter @sjtu-knowledge/web db:generate
    cd apps/web && pnpm --filter @sjtu-knowledge/web db:migrate
