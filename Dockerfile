
FROM node:26-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN npm install --global pnpm@11.17.0
WORKDIR /workspace

FROM base AS dependencies
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY packages/weknora-sdk/package.json packages/weknora-sdk/package.json
RUN pnpm install --frozen-lockfile

FROM dependencies AS build
COPY apps/web apps/web
COPY packages/weknora-sdk packages/weknora-sdk
RUN pnpm --filter @sjtu-knowledge/weknora-sdk run build \
  && pnpm --filter @sjtu-knowledge/web run codegen \
  && pnpm --filter @sjtu-knowledge/web run cssgen \
  && pnpm --filter @sjtu-knowledge/web run build

FROM base AS production-dependencies
ENV NODE_ENV=production
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY packages/weknora-sdk/package.json packages/weknora-sdk/package.json
RUN pnpm install --prod --frozen-lockfile

FROM node:26-bookworm-slim AS runtime
ENV NODE_ENV=production
ENV PORT=3000
WORKDIR /app

COPY --from=production-dependencies --chown=node:node /workspace/node_modules ./node_modules
COPY --from=production-dependencies --chown=node:node /workspace/apps/web/node_modules ./apps/web/node_modules
COPY --from=production-dependencies --chown=node:node /workspace/packages/weknora-sdk/node_modules ./packages/weknora-sdk/node_modules
COPY --from=build --chown=node:node /workspace/packages/weknora-sdk/dist ./packages/weknora-sdk/dist
COPY --from=build --chown=node:node /workspace/packages/weknora-sdk/package.json ./packages/weknora-sdk/package.json
COPY --from=build --chown=node:node /workspace/apps/web/.output ./apps/web/.output
COPY --from=build --chown=node:node /workspace/apps/web/drizzle ./apps/web/drizzle
COPY --from=build --chown=node:node /workspace/apps/web/scripts ./apps/web/scripts
COPY --from=build --chown=node:node /workspace/apps/web/src/server/auth/maintenance.mjs ./apps/web/src/server/auth/maintenance.mjs
COPY --from=build --chown=node:node /workspace/apps/web/server.mjs ./apps/web/server.mjs
COPY --chown=node:node docker/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN mkdir -p /app/apps/web/data && chown -R node:node /app

USER node
WORKDIR /app/apps/web
EXPOSE 3000
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "server.mjs"]
