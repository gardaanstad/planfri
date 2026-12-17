# Planfri's persistent server (docs/hosting.md): built with Bun as the repo
# builds it, run with Node, the database a SQLite file on the host's volume
# (/data), Litestream sending its every change on to object storage.
#
#   fly deploy            (fly.toml; Fly's builders run this)
#   docker build -t planfri . && docker run -p 8080:8080 -v planfri:/data planfri
#
# The image holds the build, the migrations, and of node_modules only what
# the server's bundle leaves out (scripts/release.ts).

FROM oven/bun:1.4.2 AS build
WORKDIR /src
COPY package.json bun.lock ./
# Bun's download cache stays on the builder: a changed lockfile fetches
# only what changed.
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile
COPY . .
# The map's overview for its own renderer (scripts/bake.ts: 7 MB of
# OpenFreeMap's tiles in, 9 MB out, in seconds), which the build carries
# under a name from its content (scripts/bake/build.ts). Should it fail
# (OpenFreeMap down), the build draws with MapLibre alone, as before, and
# the deploy's check says so.
RUN bun scripts/bake.ts || echo "The bake failed: this build draws the map with MapLibre alone."
# The packages apart from the build: unchanged from one deploy to the
# next (35 MB), their layer is the last one's.
RUN bun run build && bun scripts/release.ts /release && mv /release/node_modules /modules

FROM debian:bookworm-slim AS litestream
ARG LITESTREAM_VERSION=0.5.19
ARG LITESTREAM_SHA256=35d6df14ea5462e442a56f819318a6fd305ae7d9f8a5d9b71b27662124c2ec87
ADD https://github.com/benbjohnson/litestream/releases/download/v${LITESTREAM_VERSION}/litestream-${LITESTREAM_VERSION}-linux-x86_64.tar.gz /tmp/litestream.tar.gz
RUN echo "${LITESTREAM_SHA256}  /tmp/litestream.tar.gz" | sha256sum -c - \
  && tar -xzf /tmp/litestream.tar.gz -C /usr/local/bin litestream

FROM node:24.23.0-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates sqlite3 \
  && rm -rf /var/lib/apt/lists/*
COPY --from=litestream /usr/local/bin/litestream /usr/local/bin/litestream
COPY deploy/litestream.yml /etc/litestream.yml
COPY deploy/entrypoint.sh /entrypoint.sh
# Memory, on a 1 GB machine (fly.toml): the server's JavaScript used under
# 100 MB serving every page and image; V8 would cap it at a quarter of the
# machine, 384 MB leaves room for a spike without risking the machine.
# sharp's threads each grew a malloc arena of their own: two arenas cut
# the server's peak from 310 to 264 MB (December 2026).
ENV NODE_ENV=production \
    PORT=8080 \
    HOSTNAME=0.0.0.0 \
    DATA_DIR=/data \
    DATABASE_PATH=/data/planfri.db \
    DATABASE_URL=file:/data/planfri.db \
    MIGRATE_ON_START=1 \
    NODE_OPTIONS=--max-old-space-size=384 \
    MALLOC_ARENA_MAX=2
# What changes with every deploy last.
COPY --from=build /modules /app/node_modules
COPY --from=build /release /app
EXPOSE 8080
CMD ["/entrypoint.sh"]
