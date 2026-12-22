# Hosting: Cloudflare in front, one server with its database

Production is one Bun server on Fly.io in Frankfurt, behind Cloudflare. The database is a SQLite file on the server's own disk. Litestream sends every change to Cloudflare R2 within a second. Cloudflare serves the pages everyone shares from its Oslo location; the server answers the rest.

```
browser ──3 ms── Cloudflare (Oslo, Free plan) ──20 ms── Fly machine "planfri" (fra, shared-cpu-1x, 1 GB)
                 shared pages per device type            Litestream ── runs ── bun dist/server/start.mjs
                 built files, baked overview,                │                  │
                 base map tiles, photos, share images        │                  SQLite: /data/planfri.db
                 members' requests pass through              │                  kept files: /data/assets, /data/cache
                 apex → www (308)                            └──1 s── R2 bucket planfri-db (EU)
                        ▲
                        └── purges by tag, from the server, when what a page shows changes
```

| What | Where |
|---|---|
| App | Fly app `planfri`, one machine in `fra`, always on (`fly.toml`) |
| Disk | Volume `planfri_data` at `/data`: 3 GB, grows by 1 GB past 80 % full, up to 10 GB |
| Database | `/data/planfri.db`, WAL mode |
| Backups | R2 bucket `planfri-db`, path `cutover-20261217` (Litestream); Fly's daily volume snapshots |
| CDN, DNS, TLS | Cloudflare zone `planfri.no`, Free plan; `www` and the apex are proxied to the Fly app |
| Image | `Dockerfile`, built on Fly's builders on every push to main |

## How the pieces work

### Shared pages

A shared page is the same for everyone who asks for the same address on the same kind of device. The explorer's pages (the map, a project's or profile's page, the queue, the wiki entries) are shared when the request is a GET or HEAD with no session cookie and none of the cookies that make a page someone's own: the theme, Lesemodus, the member view (`app/lib/shared-page.ts`, `server/shared-page.ts`). A shared page carries:

- `Cache-Control: public, max-age=0`: browsers check again each time.
- `Cloudflare-CDN-Cache-Control: max-age=3600, stale-while-revalidate=604800`: Cloudflare keeps it an hour, then serves it stale for up to a week while one request fetches it again. Cloudflare ignores stale-while-revalidate next to `s-maxage`, so the header has none.
- `Cache-Tag: html`, plus `prosjekt-<id>` on a project's page and `profil` on a profile's. Cloudflare strips it before the browser.

The device comes from Cloudflare's `CF-Device-Type` header (`pageIsPhone`), else the user agent. Phones get their own layout in the first HTML, so Cloudflare keys pages by device type. There is no `Vary: User-Agent`.

Comment counts on a shared page can be up to an hour old; the page's first read of the community corrects them.

### The server's own copies of shared pages

`server/shared-cache.ts` keeps the last render of each shared page, keyed by address and phone or not. Cloudflare asks again after each purge, from each location and for each device type; those requests get the copy in about a millisecond instead of a render (13 ms locally, 25–30 ms on Fly's shared CPU).

- Stored Brotli-compressed (quality 6), least recently used dropped past 32 MB (about 2000 pages).
- Dropped after any write that could change a page: projects, comments, votes, and any other successful write except `/api/seen`, `/api/alerts` and `/api/client-errors` (`written()` in `app/lib/server/changes.ts`).
- Dropped when the projects change, and after 10 minutes at most, since the week's comment counts move with the clock.
- A render begun before a write is never kept.

### Purges

`app/lib/server/cdn.ts` purges Cloudflare by tag. It is on when `CLOUDFLARE_ZONE_ID` and `CLOUDFLARE_API_TOKEN` are set (the token may only purge). On Fly it warns in the log if they are missing.

- A change to the projects drops every shared page (`html`).
- A comment drops only its project's page.
- A new build drops every shared page once, as it first serves, since its pages name new files. The log says `Purged the shared pages for build …`.

Purges go out a second after the write, and at most every 12 s, tags gathered meanwhile. Free allows 5 purges by tag a minute, with bursts of 25. Past 30 tags a purge drops all shared pages instead. One that fails is sent again with the next, or after 15 s, then twice as long each time up to ten minutes. A comment purges its project's page and the profiles; a profile edited, the profiles; an account deleted, every shared page.

### Cloudflare's rules

`scripts/cloudflare-rules.ts` holds them as data; `bun scripts/cloudflare.ts apply` sends them, and `scripts/edge.ts` runs the same tests locally.

1. Everything may be kept, for as long as the server's headers say, and not at all without them (`bypass_by_default`). Stale copies are served while one request updates them.
2. Pages are kept per device type. Everyone's files (below) and `/api/` are kept once.
3. A request with the session cookie (with or without `__Secure-`), the theme, Lesemodus or the member view cookie, or one asking for `text/markdown`, goes past the cache. Except for everyone's files: `/assets/` (the baked overview included), `/basemap/`, `/transit/`, `/map-still/`, `/images/`, `/_image`, `/delingsbilde`, and `/api/projects?v=…`. Members get those from the cache too; none of them differ by cookie.
4. `planfri.no` redirects to `https://www.planfri.no` at the edge (308, path and query kept).

Zone settings: Full (strict) TLS, HTTPS always, TLS 1.2 at least, HTTP/3, 0-RTT, Early Hints on; Rocket Loader and Always Online off.

Personal API reads answer `private, no-store`. Share images, `robots.txt`, `sitemap.xml` and the embed pages use `max-age=…, stale-while-revalidate=…`, so Cloudflare serves them stale while it updates.

### Live updates

Open pages hold a stream of server-sent events at `/api/community/live` (`app/lib/server/live.ts`). A change to the projects, a discussion or votes sends one event, 250 ms after the last of a burst. The page then reads the community as its poll would. It polls each minute only while the stream is down, and reads again when the stream reconnects (after a deploy, say). A comment every 25 s keeps Cloudflare from closing a quiet stream (it does after 100 s). The streams are on wherever the server runs, dev included; `LIVE_UPDATES=0` turns them off, as the specs do.

### The projects in memory

`app/lib/server/project-snapshot.ts` keeps every project, read once (about 17 ms). It is read again when this server writes a project (`projectsWritten`) or when another connection has committed: `PRAGMA data_version`, asked on each read, for about 0.03 ms. That catches migrations, `sqlite3` over `fly ssh` and Litestream's checkpoints; a checkpoint after writes costs at most one rebuild and no purge, since the hash stays the same. A change made with `sqlite3` on the machine shows on the next request, which also purges Cloudflare. An account renamed or deleted outside the app shows in credits within 5 minutes, the snapshot's longest life.

The comment counts for all projects are kept between writes too, a minute at most.

### The database

One connection, from `@libsql/client` (`app/lib/db/client.ts`): WAL, `synchronous = NORMAL`, foreign keys on, a lock waited for 5 s. A write takes about 0.03 ms. Writes that must land together use `db.batch()`; an interactive `db.transaction()` would hold the only connection from every other request. A bigger page cache or memory mapping measured no gain: the 14 MB file sits in the system's cache.

### The baked overview

The image bakes the map's overview as it builds (`bun scripts/bake.ts`): 458 of OpenFreeMap's current tiles in (7 MB, 5–7 s, 820 MB peak memory), and the letters and names of our own kept in `assets/`; about 465 files and 7 MB out. A Vite plugin (`scripts/bake/build.ts`) copies it into the client's files as `assets/baked-<hash>/` and inlines that path (`bakedBase` in `app/lib/basemap.ts`). It is served immutable and kept once by Cloudflare for all device types. The hash comes from the files, so the same OpenFreeMap version and the same baking code give the same name, and caches survive deploys.

If the bake fails (OpenFreeMap down), the build draws with MapLibre alone and the post-deploy check fails on "the map draws its own overview". Deploy again once OpenFreeMap answers.

The dev server serves `.dev/bake/out/` at `/baked/` instead, uncached.

### Kept on the server's disk

Under `DATA_DIR` (`/data`), by `server/origin-cache.ts`:

- `cache/`: share images by version and resized photos, once drawn (up to 512 MB). A share image took 780 ms the first time, then 2.5 ms. A saved project's share image is drawn as it's saved.
- `assets/`: every build's own files for two weeks after a deploy replaces them, so a page or tab from before still finds the chunks it loads later. A bake folder counts as one unit. A file in none of them is a 404.
- `cdn-build`: the build Cloudflare last saw, for the once-per-build purge.
- `tmp/`: the export for `db:pull`.

### Streets

The map's streets (`/api/gater`) come from one file with all of Norway's, `streets.pack` in `DATA_DIR`: 467,000 tiles, 380 MB (December 2026), each stored Brotli-compressed and sent as it lies there. Its index takes 4 MB of memory; a tile is read in 0.04 ms.

- `bun scripts/streets.ts` makes it from Geofabrik's daily extract of OpenStreetMap (1.4 GB): a minute and a half on twelve cores, up to 7 GB of memory. `.github/workflows/streets.yml` does it weekly and puts it in R2 as `streets/norway.pack`, once its two secrets are set.
- With `STREETS_KEY` naming it there, the server looks for a newer one as it starts and every six hours, with Litestream's own keys, and swaps it in whole (`app/lib/server/street-packs.ts`). During the swap the volume holds both, 760 MB.
- Without the file the server asks the public Overpass servers, sixteen tiles at a time, and keeps what it gets in the database for two weeks. They often don't answer.
- Browsers keep a tile a day, Cloudflare a week.

### Long requests

`POST /api/osm-candidates` (refresh) asks Overpass for up to four minutes. Its headers go out at once and a space every 15 s (`heldJson`), because Cloudflare ends a request that sends nothing for 100 s. A failure comes as `{error, failed: true}`, which `apiRequest` reads as one. Each space also resets the server's idle timeout (75 s, below).

`Bun.serve`'s `idleTimeout` is 75 s: Fly's proxy keeps connections to the machine open and closes an idle one at 60 s. With a shorter one (Node's default was 5 s, Bun's is 10) the proxy now and then sent a request down a connection the server was closing, a 502. Live streams and held requests send something every 25 and 15 s, so they never sit idle that long.

### Health and stopping

- `/healthz` answers `ok` once the database answers `select 1`, else 503. Fly checks it every 10 s (grace 5 s, timeout 2 s). The server listens about 0.25 s after it starts.
- On SIGTERM the server stops taking connections, ends live streams, finishes requests under way (10 s at most), sends purges it has gathered and closes the database. Litestream, which runs it, then sends the last changes (15 s at most, `shutdown-sync-timeout`). Both fit in `kill_timeout`, 30 s.

### Migrations

`MIGRATE_ON_START=1` migrates before the server listens (`app/lib/db/migrate.ts`): the SQL migrations in `drizzle/`, then the data migrations. With one machine, the old server has stopped before the new one migrates. Pages left open across a deploy still run the old client code against the new server, which is why a migration keeps the old form's fields for one deploy (AGENTS.md).

### Memory and runtime

- The machine has 1 GB and 512 MB of swap.
- The server runs on Bun, which has no heap cap like Node's `--max-old-space-size` (it had 384 MB). It starts at about 70 MB. Two hundred pages and thirty resized photos asked for at once took it to 427 MB (Node: 350), and it stayed there through three more such bursts; 20 s later it was at 254 MB (Node: 220). `--smol` saved 10 MB, not worth it (December 2026, Bun 1.5).
- `MALLOC_ARENA_MAX=2`: sharp's threads each grew a malloc arena; two cut the peak from 310 to 264 MB.
- `server/image.ts` turns sharp's own cache off and keeps resized images in a 24 MB LRU.
- Fly's proxy limits: soft 800, hard 1500 requests at a time. Each open page holds a live stream.

### Compression and early hints

- The client's text files of 1 KB or more are compressed at release (`scripts/release.ts`): `.br` at quality 11 and `.gz` at level 9, served as they are, from the archive too. The first load of 100 files took 300 ms of server CPU instead of 530.
- Pages and data are compressed as they stream: Brotli 4, 1.1 ms for the 98 KB map page (`server/compress.ts`). Cloudflare passes the Brotli on.
- Pages whose status is known early send their headers at once with a `Link` header preloading the stylesheets and the font (`server/early.ts`). Cloudflare turns it into a 103 Early Hints for later requests.

## Deploying

`.github/workflows/deploy.yml` runs on every push to main, which is what `bun run land` makes. One deploy runs at a time; a newer push waits.

1. `flyctl deploy --remote-only`: Fly's builders build the image from `Dockerfile`. The build installs with Bun (its download cache kept), bakes the overview, builds, and writes the release folder (`scripts/release.ts`). Native packages are their own last layer. `.dockerignore` leaves out docs, tests, `.agents`, `.claude`, `.github` and `*.md`, so a change to those alone reuses every layer.
2. The old machine stops and the new one starts on the same volume. A machine with a volume can't be deployed blue-green; the gap is about 8 s, migrations included. Cloudflare keeps serving the pages it has; writes in the gap fail.
3. The new server migrates, listens, and purges the shared pages once.
4. `bun scripts/cloudflare.ts check https://www.planfri.no` checks the site behind the CDN (installed with `--production`).

A deploy takes about 2¼ minutes with the check. It runs only while the repository secret `FLY_API_TOKEN` exists: a deploy token from the app's Tokens page on fly.io, or `fly tokens create deploy -a planfri` signed in as yourself (a deploy token can't make another). Deleting the secret turns deploys off.

**The post-deploy check** expects:
- the map's page from the cache (HIT), saying it's shared, without `Cache-Tag`;
- phones' own copy;
- a member's cookie, a theme or `Accept: text/markdown` past the cache, and Markdown back as Markdown;
- a project's page kept, as HTML;
- `/api/projects?v=…`, built files, base map tiles and the baked overview's manifest and a tile kept and immutable, and given to a member from the cache too;
- the page naming a bake;
- the community's read not kept, and a member's going past the cache;
- `/healthz` healthy;
- the bare domain redirected to www at the edge.

**When Cloudflare's rules change** (`scripts/cloudflare-rules.ts`), run `bun scripts/cloudflare.ts apply` after the deploy, with a token that has Zone Settings, Cache Rules and Single Redirect, all Edit, for this zone. `bun scripts/cloudflare.ts` alone prints what it would send. `apply` replaces the cache and redirect rules whole and never touches DNS.

**Staging**, if it's ever needed: `fly apps create planfri-staging`, its own volume and secrets, `BETTER_AUTH_URL=https://planfri-staging.fly.dev`, that callback in Google's console, and `fly deploy -a planfri-staging`. For most checks `bun scripts/prodlike.ts` is enough.

## Operating

| Task | Command |
|---|---|
| Logs | `fly logs -a planfri` |
| Machine state | `fly status -a planfri` |
| A shell | `fly ssh console -a planfri` |
| The database | `fly ssh console -a planfri -C "sqlite3 /data/planfri.db"` |
| Restart | `fly machine restart -a planfri <id>` |
| Secrets | `fly secrets list -a planfri`; `fly secrets set NAME=…` restarts the machine |
| Volume snapshots | `fly volumes snapshots list <volume id>` |

Changes made with `sqlite3` show on the next request (see "The projects in memory"). Prefer writing through the app; keep `sqlite3` writes short, since the server waits only 5 s for a lock.

`bun run db:pull` downloads the public tables from `/api/export` with `PROD_EXPORT_URL=https://www.planfri.no/api/export` and `PROD_EXPORT_TOKEN=<EXPORT_TOKEN>` in `~/.config/planfri/prod.env`.

To copy a database file, use `sqlite3 src.db ".backup dst.db"`.

**Secrets** (`fly secrets set`, never in `fly.toml`):

| Secret | What for |
|---|---|
| `BETTER_AUTH_SECRET` | Signs sessions. Changing it signs everyone out. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in ([google-auth.md](google-auth.md)) |
| `MODERATOR_EMAILS` | Verified Google emails that may manage projects, comma-separated |
| `AGENT_TOKEN` | Bearer token for agents' suggestions (`/api/agent`) |
| `EXPORT_TOKEN` | Bearer token for `/api/export` (`db:pull`) |
| `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_API_TOKEN` | Purges; the token has Cache Purge only |
| `LITESTREAM_ACCESS_KEY_ID`, `LITESTREAM_SECRET_ACCESS_KEY` | R2 token with Object Read & Write on `planfri-db` only |

**Environment the server reads.** `fly.toml` sets `BETTER_AUTH_URL`, `LITESTREAM_BUCKET`, `LITESTREAM_PATH`, `LITESTREAM_ENDPOINT` and `STREETS_KEY`; the `Dockerfile` sets the rest that production uses.

| Variable | Production | What it does |
|---|---|---|
| `BETTER_AUTH_URL` | `https://www.planfri.no` | The site's origin, for sign-in, links and the origin check. Required in production. |
| `DATABASE_URL` | `file:/data/planfri.db` | The database. `DATABASE_AUTH_TOKEN` only for a hosted libSQL database. |
| `DATABASE_PATH` | `/data/planfri.db` | The same file, for Litestream and `deploy/entrypoint.sh` |
| `DATA_DIR` | `/data` | What outlasts a deploy (see "Kept on the server's disk") |
| `MIGRATE_ON_START` | `1` | Migrate before listening. `MIGRATIONS_DIR` overrides `./drizzle`. |
| `PORT`, `HOSTNAME` | `8080`, `0.0.0.0` | Where it listens |
| `MALLOC_ARENA_MAX` | `2` | Memory (above) |
| `LITESTREAM_BUCKET`, `LITESTREAM_PATH`, `LITESTREAM_ENDPOINT` | `planfri-db`, `cutover-20261217`, the account's R2 endpoint | Where Litestream replicates. A new path starts a new history. |
| `FLY_APP_NAME` | set by Fly | Keeps dev sign-in off even under a dev server; turns on the warning about missing purge settings |
| `LIVE_UPDATES` | unset | `0` turns the live stream off (the specs) |
| `READ_ONLY` | unset | `1` answers every change with a 503 |
| `OSM_OVERPASS_URL` | unset | An Overpass server to try first |
| `STREETS_KEY` | `streets/norway.pack` | Norway's streets in Litestream's bucket, kept on the disk as `streets.pack` (see "Streets") |
| `STREETS_FILE` | unset | That file somewhere else than in `DATA_DIR` |
| `PLACE_SEARCH` | unset | `off` turns Kartverket's place search off (the specs) |
| `CLOUDFLARE_API_URL` | unset | Purges to a stand-in (`scripts/edge.ts`) |
| `PLANFRI_DB_LOG` | unset | Logs each statement |

## Backups and restores

Two layers:

- **Litestream to R2.** Changes arrive within a second; snapshots every 6 h, kept 7 days (`deploy/litestream.yml`). Losing the machine loses at most the last second; a process crash loses nothing.
- **Fly's volume snapshots.** Daily, kept 14 days.

A machine whose volume has no database (a new machine, a lost volume, another region) restores from R2 as it starts (`deploy/entrypoint.sh`). A 13 MB database restored locally in 0.2 s.

**Restore into a file**, with the R2 token's keys, `LITESTREAM_BUCKET`, `LITESTREAM_PATH` and `LITESTREAM_ENDPOINT` in the environment and `DATABASE_PATH` set to the production path (`/data/planfri.db`, which names the database in the config):

```sh
litestream restore -config deploy/litestream.yml -o ./now.db /data/planfri.db
# Any moment of the last 7 days:
litestream restore -config deploy/litestream.yml -timestamp 2027-01-05T12:00:00Z -o ./then.db /data/planfri.db
sqlite3 then.db "pragma integrity_check"
```

**Put an earlier database back in production.** The machine restores only when the volume has no database, so give it a new history and an empty volume:

1. Seed a new path in R2 from the file: `DATABASE_PATH=./then.db LITESTREAM_PATH=restore-<date> litestream replicate -config deploy/litestream.yml -once -force-snapshot`, with the other variables as above.
2. Set `LITESTREAM_PATH = "restore-<date>"` in `fly.toml`.
3. `fly scale count 0`, `fly volumes destroy <old>`, `fly volumes create planfri_data --region fra --size 3`, then `fly deploy`. The new machine restores the new path.
4. Check `/healthz` and `bun scripts/cloudflare.ts check https://www.planfri.no`, then commit `fly.toml`.

Writes made after the file's moment are lost. To refuse writes meanwhile rather than lose them, `fly secrets set READ_ONLY=1` first and `fly secrets unset READ_ONLY` at the end. To keep the old volume until the new one has held, create the new volume first and destroy the old one afterwards.

A volume snapshot is the fallback if R2 is unavailable: `fly volumes create planfri_data --snapshot-id <id> --region fra`. Use a new `LITESTREAM_PATH` with it too, so the restored database starts its own history in R2.

**Rehearse** a restore every few months: restore into a file, run `pragma integrity_check`, and compare a few counts with production.

## Trying it locally

- `bun scripts/prodlike.ts` serves a production-like copy: the built server as the host runs it, on a copy of local.db, behind `scripts/edge.ts`, which stands in for Cloudflare's rules, cache and purge API. It prints the addresses and a member's cookie. Each `--port` gets its own folder under `.dev/`.
- `bun scripts/prodlike.ts bench [--origin-rtt 20] [--runtime bun] [--runs 40] [--json out.json]` measures the server's start, database reads, pages and data through the edge (kept, not kept, and kept by neither edge nor server), signed out and in, and how long a comment takes to reach the CDN and an open page. `--origin-rtt` adds a delay between the edge and the server (`scripts/latency-proxy.ts`).
- `bun scripts/cloudflare.ts check http://127.0.0.1:4802` runs the post-deploy check against the stand-in.
- `bun run build && bun scripts/release.ts <dir>` writes the folder the image holds; `cd <dir> && bun dist/server/start.mjs` runs it.
- `docker build -t planfri . && docker run -p 8080:8080 -v planfri:/data planfri` runs the image. Without Litestream's settings it warns and runs without backups.

## Costs

| | Per month |
|---|---|
| Fly: shared-cpu-1x with 1 GB in `fra`, 3 GB volume | about $8.50 |
| Cloudflare Free | $0 |
| R2: the database's history | under $1 |

Snapshots are free under 10 GB, shared IPv4 is free, Fly's egress is $0.02/GB (most traffic is served by Cloudflare).

## Open follow-ups

- Delete the Fly org token used to set the app up, if not done yet; deploys use their own deploy token.
- With the baked overview the desktop map appears later than with MapLibre (792 → 1140 ms) though it finishes drawing much sooner; being looked into.
- Street-level tiles, if they are ever baked, run to gigabytes: they belong in an R2 bucket on their own hostname, one immutable folder per bake, as separate files (Cloudflare caches a file up to 512 MB on Free, counting the whole file even for a range request).

## History

Production moved off Vercel (one function in `arn1`, Turso in Ireland) on 17 December 2026; writes were paused for about three minutes. The cutover landed as bb980858. Vercel and Turso are gone since. The full runbook (accounts, rehearsal, DNS move, cutover, rollback) is in the history of this file: `git log -- docs/hosting.md`.

Why this setup, measured on 16–17 December 2026:

- **A server next to its data.** On Vercel a page the CDN didn't keep took 80–250 ms (over 1 s cold), the community poll 83–250 ms, and reading the projects' version a 30 ms round trip to Ireland. Here a page not kept takes 32–37 ms from Oslo (now about 1 ms at the server when it has its own copy), the poll 22–24 ms, the projects' version 0.04 ms, and a comment reaches open pages in 0.3 s instead of at the next minute's poll.
- **Frankfurt, not Stockholm.** Fly closes Stockholm (`arn`) and moves its machines to Frankfurt from 2027-02-01. Frankfurt is about 23 ms from Oslo, Stockholm 13; the difference shows only on requests the CDN doesn't keep. Hetzner Helsinki (16 ms) and Lightsail Stockholm (13 ms) were cheaper but meant running a VM by hand. The image is an ordinary container, so moving is a deploy.
- **SQLite with Litestream, not a Turso embedded replica.** The replica blocked the server's event loop for each round trip to Turso: at 25 ms, one forwarded write stalled every request for 83 ms and a two-statement batch for 315 ms. A local write takes 0.03 ms. The cost is a few seconds' gap per deploy and up to a second of changes lost with the machine. LiteFS is no longer supported by Fly.
- **Bun, since 20 December 2026** (Node until then). With Bun 1.5, in `bun scripts/prodlike.ts bench` against Node 24 on the same build: listening in 117 ms instead of 231, a page neither cache keeps in 6–9 ms instead of 9–11, a member's page in 8 ms instead of 14, the projects' list compressed in 4 ms instead of 10 (Bun 1.5's Brotli), and a SIGTERM with live streams open done in 8 ms where Node waited out its 10 s. The native packages (sharp, resvg, libSQL) load unchanged through N-API, and React's Node build of its server renderer serves as is (its Bun build measured the same). The cost is memory (above). `server/start.ts` still runs on Node for `scripts/spec-map.ts`, which reads the server's coverage through Node's inspector.
- **Cloudflare Free.** Every purge method is on every plan since 2025; Free's cache rules bypass by cookie and `Accept` and key by device type. Pro adds nothing needed here.
- **On Fly** the shared CPU renders about half as fast as a fast desktop: `/` in 24 ms, a project's page in 31 ms. From one Norwegian ISP, Fly's shared address went to its Johannesburg edge (213 ms), so the machine is reached through Cloudflare only; `planfri.fly.dev` answers with `X-Robots-Tag: noindex`.
