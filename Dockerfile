FROM node:22-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
FROM base AS build
COPY package*.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/monitoring-sdk/package.json packages/monitoring-sdk/package.json
RUN npm ci
COPY . .
RUN npm run db:generate -w @monitor/api
ENV VITE_API_URL=""
RUN npm run build

FROM build AS migrate
CMD ["npm", "run", "db:deploy", "-w", "@monitor/api"]

FROM build AS production-deps
RUN npm prune --omit=dev
FROM base AS api
COPY --from=production-deps /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/packages/monitoring-sdk/package.json ./packages/monitoring-sdk/package.json
COPY --from=build /app/packages/monitoring-sdk/dist ./packages/monitoring-sdk/dist
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000
USER node
EXPOSE 4000
CMD ["node", "apps/api/dist/server.js"]

FROM caddy:2-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv
