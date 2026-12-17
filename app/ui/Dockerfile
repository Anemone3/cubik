# Built from the repository root (see compose.yml), so it shares .dockerignore
# with the Root image.
FROM node:24-bookworm-slim AS build

WORKDIR /app

RUN npm install --global pnpm@12.18.0

COPY app/ui/package.json app/ui/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY app/ui/ ./
RUN pnpm run build-only


# Static files plus a reverse proxy to the Root. Runs as a non-root user.
FROM nginxinc/nginx-unprivileged:stable-alpine-slim AS runtime

COPY app/ui/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD ["wget", "--spider", "-q", "http://127.0.0.1:8080/"]
