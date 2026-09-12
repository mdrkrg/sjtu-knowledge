sync:
    pnpm install
    pnpm hooks:install

setup: sync
    cd apps/web && pnpm run db:migrate
    cd apps/provisioning-daemon && pnpm run db:migrate
    pnpm --filter @sjtu-knowledge/weknora-sdk run build
    pnpm --filter @sjtu-knowledge/provisioning-core run build

dev-web: setup
    pnpm --filter @sjtu-knowledge/web run codegen
    pnpm --filter @sjtu-knowledge/web run cssgen
    pnpm --filter @sjtu-knowledge/web run dev

dev-provisioning-daemon: setup
    pnpm --filter @sjtu-knowledge/provisioning-daemon run dev

dev-provisioning-web: setup
    pnpm --filter @sjtu-knowledge/provisioning-web run dev

start-web: setup
    pnpm --filter @sjtu-knowledge/web run build
    pnpm --filter @sjtu-knowledge/web run start

verify: sync
    pnpm --filter @sjtu-knowledge/weknora-sdk exec biome check .
    pnpm --filter @sjtu-knowledge/weknora-sdk run typecheck
    pnpm --filter @sjtu-knowledge/weknora-sdk run test:coverage
    pnpm --filter @sjtu-knowledge/weknora-sdk run build
    pnpm --filter @sjtu-knowledge/web run codegen
    pnpm --filter @sjtu-knowledge/web run cssgen
    pnpm --filter @sjtu-knowledge/web exec biome check .
    pnpm --filter @sjtu-knowledge/web run typecheck
    pnpm --filter @sjtu-knowledge/web run test:coverage
    pnpm --filter @sjtu-knowledge/web run build
    pnpm --filter @sjtu-knowledge/provisioning-core exec biome check .
    pnpm --filter @sjtu-knowledge/provisioning-core run typecheck
    pnpm --filter @sjtu-knowledge/provisioning-core run build
    pnpm --filter @sjtu-knowledge/provisioning-core run test
    pnpm --filter @sjtu-knowledge/provisioning-daemon exec biome check .
    pnpm --filter @sjtu-knowledge/provisioning-daemon run typecheck
    pnpm --filter @sjtu-knowledge/provisioning-daemon run test
    pnpm --filter @sjtu-knowledge/provisioning-web exec biome check .
    pnpm --filter @sjtu-knowledge/provisioning-web run typecheck
    pnpm --filter @sjtu-knowledge/provisioning-web run test
    pnpm exec biome check e2e
    pnpm --filter @sjtu-knowledge/e2e run typecheck
    pnpm --filter @sjtu-knowledge/e2e run test:fakes

verify-local: verify
    pnpm --filter @sjtu-knowledge/web run test:local

test-e2e:
    pnpm --filter @sjtu-knowledge/e2e run test

e2e-browsers:
    pnpm --filter @sjtu-knowledge/e2e run browsers:install

fix: sync
    pnpm --filter @sjtu-knowledge/web exec biome check --write
    pnpm --filter @sjtu-knowledge/weknora-sdk exec biome check --write
    pnpm --filter @sjtu-knowledge/web exec biome format --write
    pnpm --filter @sjtu-knowledge/weknora-sdk exec biome format --write
    pnpm --filter @sjtu-knowledge/provisioning-core exec biome check --write
    pnpm --filter @sjtu-knowledge/provisioning-core exec biome format --write
    pnpm --filter @sjtu-knowledge/provisioning-daemon exec biome check --write
    pnpm --filter @sjtu-knowledge/provisioning-daemon exec biome format --write
    pnpm --filter @sjtu-knowledge/provisioning-web exec biome check --write
    pnpm --filter @sjtu-knowledge/provisioning-web exec biome format --write
    pnpm exec biome check --write e2e
