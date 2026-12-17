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
RUN bun install --frozen-lockfile
COPY . .
# Photos resized by the server's own /_image (server/image.ts), not Vercel's.
ENV IMAGE_PATH=/_image
RUN bun run build && bun scripts/release.ts /release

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
COPY --from=build /release /app
COPY deploy/litestream.yml /etc/litestream.yml
COPY deploy/entrypoint.sh /entrypoint.sh
ENV NODE_ENV=production \
    PORT=8080 \
    HOSTNAME=0.0.0.0 \
    DATA_DIR=/data \
    DATABASE_PATH=/data/planfri.db \
    DATABASE_URL=file:/data/planfri.db \
    MIGRATE_ON_START=1 \
    LIVE_UPDATES=1
EXPOSE 8080
CMD ["/entrypoint.sh"]
