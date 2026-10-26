FROM docker.io/library/node:26-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
WORKDIR /workspace
COPY .npmrc .npmrc
RUN npm install --global pnpm@12.5.1

FROM base AS dependencies
COPY .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/@lti-tool__core@1.2.2.patch patches/@lti-tool__core@1.2.2.patch
COPY apps/provisioning-web/package.json apps/provisioning-web/package.json
COPY packages/provisioning-core/package.json packages/provisioning-core/package.json
COPY packages/frontend-utils/package.json packages/frontend-utils/package.json
COPY packages/toolchain/package.json packages/toolchain/package.json
RUN pnpm install --frozen-lockfile

FROM dependencies AS build
ARG APP_BASE_PATH=/
ENV APP_BASE_PATH=$APP_BASE_PATH
COPY apps/provisioning-web apps/provisioning-web
COPY packages/provisioning-core packages/provisioning-core
COPY packages/frontend-utils packages/frontend-utils
COPY packages/toolchain packages/toolchain
RUN pnpm --filter @sjtu-knowledge/provisioning-core run build \
  && pnpm --filter @sjtu-knowledge/frontend-utils run build \
  && pnpm --filter @sjtu-knowledge/provisioning-web run build

FROM docker.io/library/node:26-alpine AS runtime
ENV NODE_ENV=production
ENV PORT=3000
WORKDIR /app

COPY --from=build --chown=node:node /workspace/apps/provisioning-web/.output ./apps/provisioning-web/.output

USER node
WORKDIR /app/apps/provisioning-web
EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
