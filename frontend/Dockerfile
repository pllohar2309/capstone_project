# syntax=docker/dockerfile:1
# Next.js Monitoring Workbench. Red Hat UBI minimal Node base, non-root user (security.md section 2).
FROM registry.redhat.io/ubi9/nodejs-22-minimal:latest AS build
USER 0
WORKDIR /app
COPY package.json package-lock.json ./
COPY db/package.json db/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --workspace frontend --include-workspace-root
COPY frontend frontend
RUN cd frontend && NEXT_TELEMETRY_DISABLED=1 npx next build

FROM registry.redhat.io/ubi9/nodejs-22-minimal:latest
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=1001:0 /app/node_modules node_modules
COPY --from=build --chown=1001:0 /app/frontend frontend
COPY --from=build --chown=1001:0 /app/package.json ./
USER 1001
WORKDIR /app/frontend
CMD ["node", "../node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "3000"]
