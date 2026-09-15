FROM node:26-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN npm install --global pnpm@11.22.0
WORKDIR /workspace

FROM base AS dependencies
COPY .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/@lti-tool__core@1.2.2.patch patches/@lti-tool__core@1.2.2.patch
COPY apps/provisioning-web/package.json apps/provisioning-web/package.json
COPY packages/provisioning-core/package.json packages/provisioning-core/package.json
RUN pnpm install --frozen-lockfile

FROM dependencies AS build
COPY apps/provisioning-web apps/provisioning-web
COPY packages/provisioning-core packages/provisioning-core
RUN pnpm --filter @sjtu-knowledge/provisioning-core run build \
  && pnpm --filter @sjtu-knowledge/provisioning-web run codegen \
  && pnpm --filter @sjtu-knowledge/provisioning-web run cssgen \
  && pnpm --filter @sjtu-knowledge/provisioning-web run build

FROM base AS production-dependencies
ENV NODE_ENV=production
COPY .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/@lti-tool__core@1.2.2.patch patches/@lti-tool__core@1.2.2.patch
COPY apps/provisioning-web/package.json apps/provisioning-web/package.json
COPY packages/provisioning-core/package.json packages/provisioning-core/package.json
RUN pnpm install --prod --frozen-lockfile

FROM node:26-bookworm-slim AS runtime
ENV NODE_ENV=production
ENV PORT=3000
WORKDIR /app

COPY --from=production-dependencies --chown=node:node /workspace/node_modules ./node_modules
COPY --from=production-dependencies --chown=node:node /workspace/apps/provisioning-web/node_modules ./apps/provisioning-web/node_modules
COPY --from=production-dependencies --chown=node:node /workspace/packages/provisioning-core/node_modules ./packages/provisioning-core/node_modules
COPY --from=build --chown=node:node /workspace/packages/provisioning-core/dist ./packages/provisioning-core/dist
COPY --from=build --chown=node:node /workspace/packages/provisioning-core/package.json ./packages/provisioning-core/package.json
COPY --from=build --chown=node:node /workspace/apps/provisioning-web/.output ./apps/provisioning-web/.output
COPY --from=build --chown=node:node /workspace/apps/provisioning-web/server.mjs ./apps/provisioning-web/server.mjs

USER node
WORKDIR /app/apps/provisioning-web
EXPOSE 3000
CMD ["node", "server.mjs"]
