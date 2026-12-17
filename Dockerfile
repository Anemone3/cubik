FROM node:24-bookworm-slim AS build

WORKDIR /app

RUN npm install --global pnpm@12.18.0


COPY app/api/package.json app/api/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile


COPY app/api/ ./
RUN pnpm run build


RUN pnpm prune --prod


FROM node:24-bookworm-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/var/lib/cubiculo \
    STORAGE_ROOT=/storage

# restic and rclone make the backups: a short-lived container of this same
# image runs them over one Space.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates restic rclone \
    && rm -rf /var/lib/apt/lists/*

COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/drizzle ./drizzle

RUN mkdir -p /var/lib/cubiculo /storage \
    && chown node:node /var/lib/cubiculo /storage \
    && chmod 0700 /var/lib/cubiculo /storage

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:3000/system/health').then(response=>{if(!response.ok)process.exit(1)}).catch(()=>process.exit(1))"]

CMD ["node","dist/main.js"]
