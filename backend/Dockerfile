# syntax=docker/dockerfile:1
# Backend API + orchestrator + in-process MCP tools. Red Hat UBI minimal Node base, non-root user (security.md section 2).
FROM registry.redhat.io/ubi9/nodejs-22-minimal:latest AS build
USER 0
WORKDIR /app
COPY package.json package-lock.json ./
COPY db/package.json db/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --workspace db --workspace backend --include-workspace-root
COPY db db
COPY backend backend
COPY specs specs
RUN npm run build -w db && npx prisma generate --schema db/prisma/schema.prisma && npm run build -w db && npm run build -w backend \
 && npm prune --omit=dev --workspace db --workspace backend

FROM registry.redhat.io/ubi9/nodejs-22-minimal:latest
WORKDIR /app
ENV NODE_ENV=production BIND_HOST=127.0.0.1
COPY --from=build --chown=1001:0 /app/node_modules node_modules
COPY --from=build --chown=1001:0 /app/db db
COPY --from=build --chown=1001:0 /app/backend backend
COPY --from=build --chown=1001:0 /app/specs specs
COPY --from=build --chown=1001:0 /app/package.json ./
USER 1001
WORKDIR /app/backend
CMD ["node", "dist/server.js"]
