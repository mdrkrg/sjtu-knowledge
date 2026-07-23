sync:
    pnpm install

codegen:
    pnpm codegen

dev:
    pnpm dev

build:
    pnpm build

start:
    pnpm start

db-generate:
    pnpm db:generate

db-migrate:
    pnpm db:migrate

test:
    pnpm test

verify:
    pnpm verify

fix:
    pnpm biome format --write
    pnpm biome check --write
