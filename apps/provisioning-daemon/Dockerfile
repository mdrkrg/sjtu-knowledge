FROM docker.io/library/node:26-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
WORKDIR /workspace
COPY .npmrc .npmrc
RUN npm install --global pnpm@12.5.1

FROM base AS dependencies
COPY .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/@lti-tool__core@1.2.2.patch patches/@lti-tool__core@1.2.2.patch
COPY apps/provisioning-daemon/package.json apps/provisioning-daemon/package.json
COPY packages/provisioning-core/package.json packages/provisioning-core/package.json
COPY packages/weknora-sdk/package.json packages/weknora-sdk/package.json
COPY packages/toolchain/package.json packages/toolchain/package.json
RUN pnpm install --frozen-lockfile

FROM dependencies AS build
COPY apps/provisioning-daemon apps/provisioning-daemon
COPY packages/provisioning-core packages/provisioning-core
COPY packages/weknora-sdk packages/weknora-sdk
COPY packages/toolchain packages/toolchain
RUN pnpm --filter @sjtu-knowledge/provisioning-core run build \
  && pnpm --filter @sjtu-knowledge/weknora-sdk run build

FROM dependencies AS production-dependencies
ENV NODE_ENV=production
RUN rm -rf node_modules apps/*/node_modules packages/*/node_modules \
  && pnpm install --prod --frozen-lockfile --prefer-offline \
  --filter "@sjtu-knowledge/provisioning-daemon..."

FROM docker.io/library/node:26-alpine AS runtime
ENV NODE_ENV=production
ENV HEALTH_PORT=8080
WORKDIR /app

COPY --from=production-dependencies --chown=node:node /workspace/node_modules ./node_modules
COPY --from=production-dependencies --chown=node:node /workspace/apps/provisioning-daemon/node_modules ./apps/provisioning-daemon/node_modules
COPY --from=production-dependencies --chown=node:node /workspace/packages/provisioning-core/node_modules ./packages/provisioning-core/node_modules
COPY --from=production-dependencies --chown=node:node /workspace/packages/weknora-sdk/node_modules ./packages/weknora-sdk/node_modules
COPY --from=build --chown=node:node /workspace/apps/provisioning-daemon/src ./apps/provisioning-daemon/src
COPY --from=build --chown=node:node /workspace/apps/provisioning-daemon/package.json ./apps/provisioning-daemon/package.json
COPY --from=build --chown=node:node /workspace/packages/provisioning-core/dist ./packages/provisioning-core/dist
COPY --from=build --chown=node:node /workspace/packages/provisioning-core/drizzle ./packages/provisioning-core/drizzle
COPY --from=build --chown=node:node /workspace/packages/provisioning-core/package.json ./packages/provisioning-core/package.json
COPY --from=build --chown=node:node /workspace/packages/weknora-sdk/dist ./packages/weknora-sdk/dist
COPY --from=build --chown=node:node /workspace/packages/weknora-sdk/package.json ./packages/weknora-sdk/package.json

USER node
WORKDIR /app/apps/provisioning-daemon
EXPOSE 8080
CMD ["node", "src/main.ts", "watch"]
