sync:
    pnpm install
    pnpm hooks:install

dev: sync
    pnpm --filter @sjtu-knowledge/weknora-sdk run build
    pnpm --filter @sjtu-knowledge/web run codegen
    pnpm --filter @sjtu-knowledge/web run cssgen
    pnpm --filter @sjtu-knowledge/web run dev

start: sync
    pnpm --filter @sjtu-knowledge/weknora-sdk run build
    pnpm --filter @sjtu-knowledge/web run codegen
    pnpm --filter @sjtu-knowledge/web run cssgen
    pnpm --filter @sjtu-knowledge/web run build
    pnpm --filter @sjtu-knowledge/web run start

verify:
    pnpm --filter @sjtu-knowledge/weknora-sdk exec biome check .
    pnpm --filter @sjtu-knowledge/weknora-sdk run typecheck
    pnpm --filter @sjtu-knowledge/weknora-sdk run test
    pnpm --filter @sjtu-knowledge/weknora-sdk run build
    pnpm --filter @sjtu-knowledge/web run codegen
    pnpm --filter @sjtu-knowledge/web run cssgen
    pnpm --filter @sjtu-knowledge/web exec biome check .
    pnpm --filter @sjtu-knowledge/web run typecheck
    pnpm --filter @sjtu-knowledge/web run test
    pnpm --filter @sjtu-knowledge/web run build
