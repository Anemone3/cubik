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

ENV NODE_ENV=production
ENV PORT=3000

COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/drizzle ./drizzle

RUN mkdir -p /var/lib/cubiculo /storage \
    && chown node:node /var/lib/cubiculo /storage

USER node

EXPOSE 3000

CMD ["node","dist/main.js"]
