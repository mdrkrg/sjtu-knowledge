FROM node:26-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN npm install --global pnpm@11.22.0
WORKDIR /workspace

FROM base AS dependencies
COPY .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/@lti-tool__core@1.2.2.patch patches/@lti-tool__core@1.2.2.patch
COPY apps/provisioning-daemon/package.json apps/provisioning-daemon/package.json
COPY packages/provisioning-core/package.json packages/provisioning-core/package.json
COPY packages/weknora-sdk/package.json packages/weknora-sdk/package.json
RUN pnpm install --frozen-lockfile

FROM dependencies AS build
COPY apps/provisioning-daemon apps/provisioning-daemon
COPY packages/provisioning-core packages/provisioning-core
COPY packages/weknora-sdk packages/weknora-sdk
RUN pnpm --filter @sjtu-knowledge/provisioning-core run build \
  && pnpm --filter @sjtu-knowledge/weknora-sdk run build

FROM base AS production-dependencies
ENV NODE_ENV=production
COPY .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/@lti-tool__core@1.2.2.patch patches/@lti-tool__core@1.2.2.patch
COPY apps/provisioning-daemon/package.json apps/provisioning-daemon/package.json
COPY packages/provisioning-core/package.json packages/provisioning-core/package.json
COPY packages/weknora-sdk/package.json packages/weknora-sdk/package.json
RUN pnpm install --prod --frozen-lockfile

FROM node:26-bookworm-slim AS runtime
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
