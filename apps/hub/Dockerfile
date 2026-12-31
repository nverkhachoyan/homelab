# node:24.24.0-alpine
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS base
RUN corepack enable && corepack prepare pnpm@12.28.0 --activate
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY client/package.json client/
COPY plugins/vangogh-diffuser/bridge/package.json plugins/vangogh-diffuser/bridge/

FROM base AS build
ENV CI=1 EXPO_NO_TELEMETRY=1
RUN pnpm install --frozen-lockfile --filter homelab-hub --filter hub-client
COPY . .
RUN pnpm run build

FROM base AS dependencies
RUN pnpm install --frozen-lockfile --filter homelab-hub --prod

# node:24.24.0-alpine
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
WORKDIR /app
ENV NODE_ENV=production HUB_CONFIG=/etc/hub/hub.yaml
COPY --from=dependencies --chown=1000:1000 /app/node_modules node_modules
COPY --from=build --chown=1000:1000 /app/package.json ./
COPY --from=build --chown=1000:1000 /app/dist dist
COPY --from=build --chown=1000:1000 /app/server/db/migrations server/db/migrations
USER 1000:1000
EXPOSE 8080 3456
CMD ["node", "dist/server/index.js"]
