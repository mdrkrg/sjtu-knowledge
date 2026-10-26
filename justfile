set unstable
set lists
set lazy

# Prefer Docker and fall back to Podman.
container_runtime := if which("docker") {
  "docker"
} else if which("podman") {
  "podman"
} else {
  error("No usable container runtime found (tried docker and podman)")
}

sync:
    pnpm run sync

setup: sync
    cd apps/web && pnpm run db:migrate
    cd apps/provisioning-daemon && pnpm run db:migrate
    pnpm --filter @sjtu-knowledge/weknora-sdk run build
    pnpm --filter @sjtu-knowledge/provisioning-core run build
    pnpm --filter @sjtu-knowledge/frontend-utils run build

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

e2e-browsers:
    pnpm --filter @sjtu-knowledge/e2e run browsers:install

fix: sync
    pnpm --filter @sjtu-knowledge/web exec biome check --write
    pnpm --filter @sjtu-knowledge/weknora-sdk exec biome check --write
    pnpm --filter @sjtu-knowledge/web exec biome format --write
    pnpm --filter @sjtu-knowledge/weknora-sdk exec biome format --write
    pnpm --filter @sjtu-knowledge/provisioning-core exec biome check --write
    pnpm --filter @sjtu-knowledge/provisioning-core exec biome format --write
    pnpm --filter @sjtu-knowledge/frontend-utils exec biome check --write
    pnpm --filter @sjtu-knowledge/frontend-utils exec biome format --write
    pnpm --filter @sjtu-knowledge/provisioning-daemon exec biome check --write
    pnpm --filter @sjtu-knowledge/provisioning-daemon exec biome format --write
    pnpm --filter @sjtu-knowledge/provisioning-web exec biome check --write
    pnpm --filter @sjtu-knowledge/provisioning-web exec biome format --write
    pnpm exec biome check --write e2e

container-web prefix='localhost' version='latest' base='/web':
    {{ container_runtime }} build \
      --file apps/web/Dockerfile \
      --build-arg APP_BASE_PATH={{ quote(base) }} \
      --tag {{ quote(prefix + "/sjtu-knowledge/web:" + version) }} \
      .

container-portal prefix='localhost' version='latest' base='/provisioning':
    {{ container_runtime }} build \
      --file apps/provisioning-web/Dockerfile \
      --build-arg APP_BASE_PATH={{ quote(base) }} \
      --tag {{ quote(prefix + "/sjtu-knowledge/provisioning-web:" + version) }} \
      .

container-daemon prefix='localhost' version='latest':
    {{ container_runtime }} build \
      --file apps/provisioning-daemon/Dockerfile \
      --tag {{ quote(prefix + "/sjtu-knowledge/provisioning-daemon:" + version) }} \
      .
