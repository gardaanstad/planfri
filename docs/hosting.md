# Hosting: Cloudflare in front, one server with its database

Production moved off Vercel on 17 December 2026. Cloudflare serves the pages everyone shares from its Oslo location, and one persistent Node.js server on Fly.io answers the rest, with the database as a SQLite file on its own disk. Litestream sends every change to Cloudflare R2 within a second. Vercel stays as it was, read-only on the last of Turso, as the way back for a few weeks.

```
browser ──3 ms── Cloudflare (Oslo) ──20 ms── Fly machine (Frankfurt)
                  shared pages, files,        Node.js: server/start.ts
                  the projects' list          SQLite file: /data/planfri.db ──1 s── R2 (Litestream)
                  members' requests pass through   purges Cloudflare by tag when the projects change
```

## Why, measured

These were measured on 2026-12-16 from Oslo on a warm connection: production as it now runs (Vercel, with signed-out pages kept by Vercel's CDN since 6e746381), and the new setup run locally with `bun scripts/prodlike.ts bench`, with the round trip from Cloudflare to the server added as a delay. The new figures add about 3 ms for Oslo to Cloudflare. A Cloudflare hit measured from Oslo (cdnjs) took 12 ms at the median.

| | Today (Vercel arn1, Turso Ireland) | New, server in Frankfurt (20 ms) | Server in Stockholm (10 ms) |
|---|---|---|---|
| Shared page, kept by the CDN | 29–38 ms (p90 42–81) | ≈12 ms | ≈12 ms |
| Shared page, not kept (first visit after a purge) | function + Turso: 80–250 ms, over 1 s cold | 32–37 ms | 22–28 ms |
| A member's own page | function + Turso, plus a redirect to `?_p` for members with the marker cookie | 34–38 ms | 24–27 ms |
| `/api/community?list` (the poll) | 83–250 ms | 22–24 ms | 12–14 ms |
| A comment written | Turso round trips from Stockholm to Ireland | 37 ms | 28 ms |
| A comment reaches an open page | at the next poll, up to 60 s | 0.29 s (pushed) | 0.28 s |
| A comment on the cached project page | up to 60 s (Vercel's s-maxage) | 1.1 s (purge) | 1.1 s |
| Cold start | over 1 s, and about 700 ms to rebuild the snapshot after 5 idle minutes | none: the server stays up. A deploy starts in 250 ms, then serves its first page in 200 ms | same |
| Reading the projects' version | one round trip to Ireland (about 30 ms) | 0.04 ms | 0.04 ms |
| Reading every project | over 50 ms | 2.6 ms | 2.6 ms |

The server's own render takes 10–17 ms on a fast machine. What changes is how far the server is from its data, and how often it starts.

**On Fly itself** (the rehearsal, 2026-12-17, timed on the machine, shared-cpu-1x): `/` renders in 24 ms at the median, a project's page in 31 ms, `/api/projects` in 19 ms, the community's read in 3.4 ms. The shared CPU is about half as fast as the machine above, so a page the CDN doesn't keep comes to about 50 ms from Oslo. A deploy left the server unavailable for 8 s, from SIGTERM to the new machine serving, migrations included; a change written a minute before it came back whole in a restore from R2. From one Norwegian ISP, Fly's shared address went to its Johannesburg edge (213 ms): reach the machine through Cloudflare, not directly.

### Decisions

**Frankfurt, not Stockholm.** On 2026-12-10 Fly announced it is closing Stockholm (`arn`) along with Amsterdam and Paris. Their machines move to Frankfurt from 2027-02-01 ([changelog](https://fly.io/changelog/2027-region-consolidation/)). Starting in `fra` avoids a forced migration of the volume. From Oslo, Frankfurt is about 23 ms away and Stockholm about 13 ms (TCP round trips measured from here). The difference only shows on requests the CDN doesn't keep. Nearer alternatives:

| Host | From Oslo | Cost | Catch |
|---|---|---|---|
| Hetzner Cloud, Helsinki | 16 ms | about €5/month | A virtual machine you run yourself: TLS, OS updates, restarts, deploys over SSH |
| AWS Lightsail, Stockholm | 13 ms | about $7/month | Same |

The image is an ordinary container, so moving later is a deploy.

**SQLite on the server's disk with Litestream, not a Turso embedded replica.** The embedded replica blocks Node's event loop for the whole round trip to Turso. In `@libsql/client` 0.18, at a 25 ms round trip, one forwarded write stalled every other request for 83 ms, a two-statement batch for 315 ms, and even a sync that changed nothing for 25 ms. Measured with sqld behind a delaying proxy; the same in Node and Bun. With one process, every comment would freeze the site. A local file instead:

| Operation (local file, WAL) | Time |
|---|---|
| Write | 0.03 ms |
| Batch | 0.1 ms |
| The projects' version | 0.04 ms |
| Reading every project | 2.6 ms |

There are three trade-offs:
- **Deploys:** a machine with a volume can't be deployed blue-green, so it stops and the new one starts (a few seconds). Cloudflare keeps serving the pages it has. Writes in that window fail.
- **Durability:** Litestream sends changes within a second (`synchronous = NORMAL`). Losing the machine loses at most that second. A process crash loses nothing.
- **Failover:** a new machine or region restores from R2 as it starts (`deploy/entrypoint.sh`). A 13 MB database restored locally in 0.2 s.

Turso can go once the cutover has held for a few weeks; it is the rollback target until then. LiteFS is out: Fly no longer supports it.

**Node, not Bun.** The same build, the same database, 60 requests each:

| | Node 24 | Bun 1.4 |
|---|---|---|
| Render of `/` | 10.3 ms | 9.9 ms |
| Render of a project page | 14.0 ms | 13.6 ms |
| Requests a second, 8 at a time | 179 | 221 |
| Start to the first page | 366 ms | 260 ms |

Nothing here is limited by throughput, and Node is what the native packages (sharp, resvg, libsql) and React's server build are made for.

**Cloudflare's Free plan is enough.** Since 2025 every purge method (by tag, prefix, URL) is on every plan. Free allows 5 purges by tag a minute, with bursts of 25; the server gathers writes into one purge every 12 s at most. Cache Rules on Free can bypass the cache by cookie and by `Accept`, and can key the cache by device type. Pro ($20/month) adds nothing needed here.

## How the pieces work

**Shared pages.** The server decides which pages are shared (`app/lib/shared-page.ts`, `server/shared-page.ts`): a GET with no session cookie and none of the cookies that make a page someone's own. Behind Cloudflare (`CDN=cloudflare`), a shared page also carries:
- `Cloudflare-CDN-Cache-Control: max-age=3600, stale-while-revalidate=604800`. Cloudflare ignores stale-while-revalidate next to `s-maxage`, so it gets a header of its own. Vercel ignores this one and still reads `Cache-Control`.
- `Cache-Tag: html`, plus `prosjekt-<id>` on a project's page. Cloudflare strips the tag before the browser sees it.

The first poll of a shared page corrects comment counts, which can be up to an hour old.

**Purges** (`app/lib/server/cdn.ts`):
- When the snapshot of the projects changes (written here or found changed), the server drops every shared page a second later.
- A comment drops only its project's page.
- A new build drops every shared page once, as it first serves, since its pages name new files.

**Cloudflare's rules** (`scripts/cloudflare-rules.ts`, applied by `bun scripts/cloudflare.ts apply`):
1. Everything may be kept, for as long as the server's headers say, and not at all without them (`bypass_by_default`).
2. Pages are kept per device type. Cloudflare sends `CF-Device-Type` and the server lays the page out for it (`edgeDeviceIsPhone`). Files under `/assets`, `/basemap`, `/transit`, `/images`, `/api`, `/_image` and `/delingsbilde` are kept once.
3. A request with the session cookie, `planfri-signed-in`, the theme, Lesemodus or the member view, or one asking for `text/markdown`, goes past the cache. Members never get a shared page, so the `?_p` switch built for Vercel never fires here.
4. `planfri.no` redirects to `https://www.planfri.no` at the edge. Vercel's redirect took 100–300 ms.

Zone settings: Full (strict) TLS, HTTP/3, 0-RTT, Early Hints, Always Online off.

**Live updates** (`app/lib/server/live.ts`). Open pages hold a stream of server-sent events at `/api/community/live` (`LIVE_UPDATES=1`). A change to the projects, a discussion or votes sends one event, 250 ms after the last of a burst. The page then reads the community as its poll would, and stops polling each minute while the stream holds. A comment every 25 s keeps Cloudflare from closing the stream (it closes a quiet one after 100 s). On Vercel there is no stream, and pages poll.

**Kept on the server's disk** (`server/origin-cache.ts`, under `DATA_DIR`):
- Share images by version and resized photos, kept once drawn: a share image took 780 ms the first time, then 2.5 ms. A saved project's share image is drawn as it's saved.
- Every build's own files for two weeks, so a page or tab from before a deploy still finds the chunks it loads later.

**Long requests.** `POST /api/osm-candidates` (refresh) asks Overpass for up to four minutes. Its headers go out at once and a space every 15 s (`heldJson`), because Cloudflare ends a request that answers nothing for 100 s. A failure comes as `{error, failed: true}`, which `apiRequest` reads as one. The agents' API and Entur transit are ordinary requests and need nothing; the transit estimates are kept 5 s at the edge.

**Health and stopping.**
- `/healthz` answers once the database does.
- On SIGTERM the server stops taking connections, ends live streams, finishes requests under way (10 s at most), sends purges it has gathered, and closes the database. Litestream, which runs it, then sends the last changes on. `kill_timeout` is 30 s.

**Migrations.** `MIGRATE_ON_START=1` migrates before the server listens (`app/lib/db/migrate.ts`, also `bun run db:migrate`). With one machine, the old code has stopped before the new code migrates. AGENTS.md's rule about keeping old fields for the deploy still holds while Vercel also serves.

## Trying it locally

- `bun scripts/prodlike.ts` serves a production-like copy: the built server as the host runs it, on a copy of local.db, behind `scripts/edge.ts`, which stands in for Cloudflare's rules, cache and purge API. It prints the addresses and a member's cookie.
- `bun scripts/prodlike.ts bench [--origin-rtt 20] [--runtime bun] [--json out.json]` measures everything in the table above. `--origin-rtt` adds a delay between the edge and the server (`scripts/latency-proxy.ts`).
- `bun scripts/cloudflare.ts check http://127.0.0.1:4802` checks the edge stand-in. Against production it is the post-deploy check (below).
- `bun scripts/release.ts <dir>` writes the folder the image holds, which runs with `node dist/server/start.mjs`.

## Deploying

`.github/workflows/deploy.yml` runs on every push to main, which is what `bun run land` makes. It runs `flyctl deploy --remote-only` (the image is built on Fly's builders from `Dockerfile`), then `cloudflare.ts check`. It runs only while the repository secret `FLY_API_TOKEN` exists. Vercel still builds main too, read-only, until its Git connection is removed. `vercel.json` and `api/server.ts` are unchanged.

**Preview deploys.** Nothing lands through pull requests, so there are few to preview. Two options:
- `bun scripts/prodlike.ts` covers production-like checks on this machine.
- For a phone or someone else, add a staging app: `fly apps create planfri-staging`, its own volume and secrets, `BETTER_AUTH_URL=https://planfri-staging.fly.dev`, and that callback in Google's console. Deploy it with `fly deploy -a planfri-staging`. With `auto_stop_machines` on, it costs cents while idle.

Vercel's previews can stay too, browse-only, pointed at a Turso copy.

## Runbook

### 1. Accounts and resources (the user's call: these cost money or touch production)

**Fly.io** (about $8.50/month: shared-cpu-1x, 1 GB, in fra ≈ $7.73, plus a 3 GB volume $0.45; snapshots free under 10 GB; shared IPv4 free; egress $0.02/GB):
- `fly apps create planfri`
- `fly volumes create planfri_data --region fra --size 3`

**Cloudflare:**
- Add the zone `planfri.no` (Free). It needs the domain's nameservers moved to Cloudflare; a CNAME-only setup needs Business.
- Create two R2 buckets, both in the EU jurisdiction or with a `weur` location hint:
  - `planfri-db`, private, for Litestream. Give it an API token with Object Read & Write on that bucket only.
  - `planfri-tiles` for the map renderer (below).

**API tokens, each for this zone alone:**
- One to run `scripts/cloudflare.ts apply`, with Zone Settings, Cache Rules and Single Redirect, all Edit.
- One for the server, with Cache Purge only.

### 2. Secrets and environment

`fly.toml` already sets `BETTER_AUTH_URL`, `CDN=cloudflare`, `LITESTREAM_BUCKET` and `LITESTREAM_PATH`. `LITESTREAM_ENDPOINT` is `https://<account id>.r2.cloudflarestorage.com`. The rest are secrets:

```
fly secrets set \
  BETTER_AUTH_SECRET=…   # the same value as Vercel's: sessions stay valid across the move
  GOOGLE_CLIENT_ID=… GOOGLE_CLIENT_SECRET=… MODERATOR_EMAILS=… AGENT_TOKEN=… \
  CLOUDFLARE_ZONE_ID=… CLOUDFLARE_API_TOKEN=…        # Cache Purge only
  LITESTREAM_ACCESS_KEY_ID=… LITESTREAM_SECRET_ACCESS_KEY=… \
  EXPORT_TOKEN=$(openssl rand -hex 32)               # for bun run db:pull
```

**Google OAuth:** nothing changes. The origin stays `https://www.planfri.no` and the callback stays `https://www.planfri.no/api/auth/callback/google`. Only a staging app needs its own callback added.

### 3. Dress rehearsal (no downtime)

1. Copy production into a file with `bun scripts/db-copy.ts "$TURSO_URL" file:./rehearsal.db` and `FROM_AUTH_TOKEN` set. This reads everything, including users and sessions; delete the file afterwards.
2. Seed a rehearsal path in R2: `DATABASE_PATH=./rehearsal.db LITESTREAM_PATH=rehearsal LITESTREAM_BUCKET=planfri-db LITESTREAM_ENDPOINT=… litestream replicate -config deploy/litestream.yml -once -force-snapshot`, with the R2 keys in the environment.
3. Deploy with `fly deploy --env LITESTREAM_PATH=rehearsal`. The machine finds an empty volume and restores from R2.
4. Check `https://planfri.fly.dev/healthz`, browse a few pages, and look at the logs (`fly logs`). Sign-in won't work on fly.dev, which is expected.
5. Time a deploy: `fly deploy` again, polling `/healthz` meanwhile. That gives the real gap between the old machine stopping and the new one serving.

### 4. DNS, in two steps

1. **Move the nameservers first, with nothing else changing.** planfri.no is signed (DNSSEC) at Domeneshop, and validating resolvers would refuse Cloudflare's unsigned answers while they still hold the old DS record (two hours at `.no`). So a day ahead, untick "Use DNSSEC" under the domain's Nameservers tab at Domeneshop, which is their advice: at least 24 hours before the nameservers change. Turn DNSSEC on in Cloudflare once the zone is active; Domeneshop picks up the new DS from Cloudflare's CDS records within a day. Add the zone in Cloudflare and check that it imported every record: MX and TXT for email, and `www`. Point `www` and the apex at Vercel with DNS-only (grey cloud) records, exactly as today. Lower the TTLs at the current provider a day ahead, then switch the nameservers at the registrar. The site keeps running on Vercel while resolvers catch up (hours, up to two days).
2. **Then the cutover** (below): flip `www` to the Fly app, proxied. A proxied record changes at once, with no TTL to wait out.

The Fly certificate: run `fly certs add www.planfri.no` and add the `_acme-challenge` CNAME it prints in Cloudflare, so the certificate validates behind the proxy. Then run `bun scripts/cloudflare.ts apply`.

### 5. Cutover (writes paused for about 5–10 minutes)

Done on 17 December 2026: writes were paused for about three minutes, from Vercel's read-only redeploy to www pointing at Fly.

1. Set `READ_ONLY=1` on Vercel's production environment and redeploy. The site stays readable; changes get a 503 saying Planfri is moving.
2. Copy Turso into `./cutover.db` with `bun scripts/db-copy.ts`, and check the counts it prints.
3. Seed `LITESTREAM_PATH=cutover-<date>` from it, as in the rehearsal. Set that path in `fly.toml`.
4. Replace the volume, so the machine restores the cutover copy:
   - `fly scale count 0`
   - `fly volumes destroy <old>`
   - `fly volumes create planfri_data --region fra --size 3`
   - `fly deploy`
5. Check `https://planfri.fly.dev/healthz`.
6. In Cloudflare, point `www` at `planfri.fly.dev` with the proxy on, and the apex too (the redirect rule sends it on).
7. Run `bun scripts/cloudflare.ts check https://www.planfri.no` and sign in.
8. Turn deploys on: add the repository secret `FLY_API_TOKEN`, a deploy token from the app's Tokens page on fly.io (or `fly tokens create deploy -a planfri` signed in as yourself: a deploy token can't make another).
9. Leave Vercel as it is, read-only, as the way back.
10. In `~/.config/planfri/prod.env`, replace the Turso lines with `PROD_EXPORT_URL=https://www.planfri.no/api/export` and `PROD_EXPORT_TOKEN=<EXPORT_TOKEN>`. `bun run db:pull` then downloads the server's own export of the same tables.

### 6. Checks after each deploy

`bun scripts/cloudflare.ts check https://www.planfri.no` checks:
- the map's page comes from the cache (HIT) and says it's shared;
- phones get their own copy;
- a member's cookie, a theme or `Accept: text/markdown` goes past the cache, and Markdown comes back as Markdown;
- a project's page is cached as HTML;
- `/api/projects?v=…` is cached for good;
- `/assets/…` and the base map's tiles under `/basemap/` are cached and immutable;
- the community's read isn't cached;
- `/healthz` answers;
- the bare domain redirects to www at the edge.

The workflow runs it after every deploy. Also watch `fly logs` for `Purged the shared pages for build …` once per deploy.

### 7. Rollback to Vercel

Within the weeks Vercel is kept:
1. Run `fly secrets set READ_ONLY=1`; the machine restarts read-only.
2. Restore the latest database: `litestream restore -config deploy/litestream.yml -o ./back.db "$DATABASE_PATH"`, with the R2 keys and `LITESTREAM_PATH` set.
3. Create a new Turso database and copy into it: `bun scripts/db-copy.ts file:./back.db "$NEW_TURSO_URL"` with `TO_AUTH_TOKEN` set. Point Vercel's `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` at it.
4. Remove `READ_ONLY` on Vercel and redeploy.
5. In Cloudflare, point `www` and the apex back at Vercel, DNS-only.
6. Turn deploys off: delete the `FLY_API_TOKEN` secret.

Writes made on Fly come back with the copy.

### 8. Backups and restores

There are two layers:
- **Litestream to R2.** Changes arrive within a second, with snapshots every 6 h. A restore can go back to any moment of the last 7 days: `litestream restore -timestamp 2027-01-05T12:00:00Z -o ./then.db …`.
- **Fly's volume snapshots.** Daily, kept 14 days, with `fly volumes snapshots list`.

Rehearse a restore every few months: restore into a file and run `sqlite3 then.db "pragma integrity_check"`. A machine whose volume is lost restores by itself from R2 as it starts.

The database file, on the machine: `fly ssh console -C "sqlite3 /data/planfri.db"`. Write through the app, or stop the server first.

### 9. Map tiles (for the map renderer's work)

Baked tiles go in the R2 bucket `planfri-tiles`, behind Cloudflare on its own hostname, such as `tiles.planfri.no`. Four rules:
- **Immutable paths:** one folder per bake, `/<version>/{z}/{x}/{y}.<ext>`, uploaded with `Cache-Control: public, max-age=31536000, immutable` (rclone's `--header-upload`).
- **Separate small files, not one PMTiles archive.** Cloudflare caches a file only up to 512 MB on Free through Business, counting the whole file even for a range request, so every range of a multi-gigabyte archive would go to R2. If an archive is easier to build, a Worker can read it and cache each tile (Workers Paid, $5/month for 10 M requests).
- **CORS:** a bucket policy allowing `https://www.planfri.no`, and a `preconnect` from the page.
- **Cost:** storage is $0.015 per GB-month ($0.0185 from 2027), Class A writes $4.50 per million (about $9 to upload 2 M tiles), and egress is free. Reads mostly hit Cloudflare's cache.

The base map's own small tiles stay under `/basemap` on the server.

## Costs

| | Per month |
|---|---|
| Fly (machine, volume) | about $8.50 |
| Cloudflare Free | $0 |
| R2 (the database's history, a few GB of tiles) | under $1 |
| Turso | dropped after the rollback window |
