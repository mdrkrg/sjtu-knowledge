sync:
    pnpm install
    pnpm hooks:install

setup: sync
    - mkdir apps/web/data
    pnpm --filter @sjtu-knowledge/web run db:migrate
    pnpm --filter @sjtu-knowledge/weknora-sdk run build
    pnpm --filter @sjtu-knowledge/provisioning-core run build
    pnpm --filter @sjtu-knowledge/web run codegen
    pnpm --filter @sjtu-knowledge/web run cssgen

dev: setup
    pnpm --filter @sjtu-knowledge/web run dev

start: setup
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

verify-local: verify
    pnpm --filter @sjtu-knowledge/web run test:local

fix: sync
    pnpm --filter @sjtu-knowledge/web exec biome check --write
    pnpm --filter @sjtu-knowledge/weknora-sdk exec biome check --write
    pnpm --filter @sjtu-knowledge/web exec biome format --write
    pnpm --filter @sjtu-knowledge/weknora-sdk exec biome format --write
    pnpm --filter @sjtu-knowledge/provisioning-core exec biome check --write
    pnpm --filter @sjtu-knowledge/provisioning-core exec biome format --write
    pnpm --filter @sjtu-knowledge/provisioning-daemon exec biome check --write
    pnpm --filter @sjtu-knowledge/provisioning-daemon exec biome format --write
