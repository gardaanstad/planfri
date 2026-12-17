#!/bin/sh
# How the server starts on the host (Dockerfile, docs/hosting.md).
#
# With a replica configured (LITESTREAM_BUCKET and LITESTREAM_ENDPOINT), a volume without the
# database (a new machine, another region, a volume lost) first gets it
# back from the replica, as of its last change; then Litestream runs the
# server and sends every change on. It stops when the server does, after
# sending the last of it; a SIGTERM to it goes on to the server, which
# finishes what's under way (server/start.ts).
#
# Without one (trying the image out), the server runs alone: a database
# that isn't there starts empty, and is lost with the volume.
set -e
mkdir -p "$DATA_DIR"
if [ -n "$LITESTREAM_BUCKET" ] && [ -n "$LITESTREAM_ENDPOINT" ]; then
  litestream restore -if-db-not-exists -if-replica-exists "$DATABASE_PATH"
  exec litestream replicate -exec "node dist/server/start.mjs"
fi
echo "WARNING: LITESTREAM_BUCKET or LITESTREAM_ENDPOINT isn't set: the database isn't backed up." >&2
exec node dist/server/start.mjs
