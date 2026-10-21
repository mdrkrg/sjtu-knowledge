sync:
    pnpm run sync

setup: sync
    cd apps/web && pnpm run db:migrate
    cd apps/provisioning-daemon && pnpm run db:migrate
    pnpm --filter @sjtu-knowledge/weknora-sdk run build
    pnpm --filter @sjtu-knowledge/provisioning-core run build
    pnpm --filter @sjtu-knowledge/guide-utils run build

dev-web: setup
    pnpm --filter @sjtu-knowledge/web run codegen
    pnpm --filter @sjtu-knowledge/web run cssgen
    pnpm --filter @sjtu-knowledge/web run dev

dev-web-fake: sync
    pnpm --filter @sjtu-knowledge/e2e run dev:web

dev-portal-fake: sync
    pnpm --filter @sjtu-knowledge/e2e run dev:portal

test-portal-fake:
    pnpm --filter @sjtu-knowledge/e2e run test:portal-dev

dev-provisioning-daemon: setup
    pnpm --filter @sjtu-knowledge/provisioning-daemon run dev

dev-provisioning-web: setup
    pnpm --filter @sjtu-knowledge/provisioning-web run dev

start-web: setup
    pnpm --filter @sjtu-knowledge/web run build
    pnpm --filter @sjtu-knowledge/web run start

check:
    pnpm run check

verify workspace="": sync
    if [ -z {{ quote(workspace) }} ]; then \
        pnpm run verify; \
    else \
        pnpm --filter {{ quote(workspace) }}... run verify; \
    fi

verify-local: verify
    pnpm --filter @sjtu-knowledge/web run test:local

test-e2e:
    pnpm --filter @sjtu-knowledge/e2e run test

test-e2e-images:
    pnpm --filter @sjtu-knowledge/e2e run test:images

test-subpath: sync
    pnpm run test:subpath

e2e-browsers:
    pnpm --filter @sjtu-knowledge/e2e run browsers:install

fix: sync
    pnpm --filter @sjtu-knowledge/web exec biome check --write
    pnpm --filter @sjtu-knowledge/weknora-sdk exec biome check --write
    pnpm --filter @sjtu-knowledge/web exec biome format --write
    pnpm --filter @sjtu-knowledge/weknora-sdk exec biome format --write
    pnpm --filter @sjtu-knowledge/provisioning-core exec biome check --write
    pnpm --filter @sjtu-knowledge/provisioning-core exec biome format --write
    pnpm --filter @sjtu-knowledge/guide-utils exec biome check --write
    pnpm --filter @sjtu-knowledge/guide-utils exec biome format --write
    pnpm --filter @sjtu-knowledge/provisioning-daemon exec biome check --write
    pnpm --filter @sjtu-knowledge/provisioning-daemon exec biome format --write
    pnpm --filter @sjtu-knowledge/provisioning-web exec biome check --write
    pnpm --filter @sjtu-knowledge/provisioning-web exec biome format --write
    pnpm exec biome check --write e2e
