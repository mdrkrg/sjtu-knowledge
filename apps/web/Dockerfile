FROM docker.io/library/node:26-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
WORKDIR /workspace
COPY .npmrc .npmrc
RUN npm install --global pnpm@12.5.1

FROM base AS dependencies
COPY .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/@lti-tool__core@1.2.2.patch patches/@lti-tool__core@1.2.2.patch
COPY apps/web/package.json apps/web/package.json
COPY packages/weknora-sdk/package.json packages/weknora-sdk/package.json
COPY packages/guide-utils/package.json packages/guide-utils/package.json
RUN pnpm install --frozen-lockfile

FROM dependencies AS build
COPY apps/web apps/web
COPY packages/weknora-sdk packages/weknora-sdk
COPY packages/guide-utils packages/guide-utils
RUN pnpm --filter @sjtu-knowledge/weknora-sdk run build \
  && pnpm --filter @sjtu-knowledge/guide-utils run build \
  && pnpm --filter @sjtu-knowledge/web run codegen \
  && pnpm --filter @sjtu-knowledge/web run cssgen \
  && pnpm --filter @sjtu-knowledge/web run build

# Nitro traces the server entrypoint's closure into .output/server/node_modules,
# which already carries the PostgreSQL driver. The migration command additionally
# resolves Drizzle's migrator, which the server never imports, so copy its two
# builtin-only entrypoints into the traced tree.
RUN cp apps/web/node_modules/drizzle-orm/migrator.js \
       apps/web/.output/server/node_modules/drizzle-orm/migrator.js \
  && cp apps/web/node_modules/drizzle-orm/node-postgres/migrator.js \
       apps/web/.output/server/node_modules/drizzle-orm/node-postgres/migrator.js

FROM docker.io/library/node:26-alpine AS runtime
ENV NODE_ENV=production
ENV PORT=3000
WORKDIR /app

COPY --from=build --chown=node:node /workspace/apps/web/.output ./apps/web/.output
COPY --from=build --chown=node:node /workspace/apps/web/drizzle ./apps/web/drizzle
COPY --from=build --chown=node:node /workspace/apps/web/scripts ./apps/web/scripts
# server.mjs imports these modules directly; they are not part of Nitro's traced
# output, so every file it imports must be copied explicitly.
COPY --from=build --chown=node:node /workspace/apps/web/src/server/runtime.mjs ./apps/web/src/server/runtime.mjs
COPY --from=build --chown=node:node /workspace/apps/web/src/server/auth/maintenance.mjs ./apps/web/src/server/auth/maintenance.mjs
COPY --from=build --chown=node:node /workspace/apps/web/server.mjs ./apps/web/server.mjs

WORKDIR /app/apps/web
# The entrypoint and migration command resolve their packages through the
# closure Nitro traced beside the packaged output.
RUN ln -s .output/server/node_modules node_modules

USER node
EXPOSE 3000
CMD ["node", "server.mjs"]
