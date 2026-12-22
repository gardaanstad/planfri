/**
 * The built site as a Bun server: for `bun run start` and the specs, and
 * as production's persistent server (docs/hosting.md): the app
 * (server/production.ts) and the client build's files, public/'s among
 * them. Where scripts/release.ts has compressed a file beside it
 * (`x.js.br`, `x.js.gz`), that is sent as it is.
 *
 *   bun dist/server/start.mjs   (PORT, HOSTNAME)
 *
 * It runs on Node too, for scripts/spec-map.ts alone, which reads what the
 * server ran from V8's coverage through Node's inspector.
 *
 * As a persistent server, by its environment:
 *
 * - `MIGRATE_ON_START=1`: migrates the database before serving
 *   (app/lib/db/migrate.ts; the folder from `MIGRATIONS_DIR`, else ./drizzle).
 * - `DATA_DIR`: where it keeps what outlasts a deploy: every recent
 *   build's files (server/origin-cache.ts), share images and photos it has
 *   drawn, and which build the CDN last saw.
 * - `CLOUDFLARE_ZONE_ID` and `CLOUDFLARE_API_TOKEN`: purges the shared
 *   pages when what they show changes, and once as a new build first
 *   serves (app/lib/server/cdn.ts).
 * - `STREETS_KEY`: keeps Norway's streets on its disk as new as that file in
 *   Litestream's bucket (app/lib/server/street-packs.ts).
 *
 * Open pages are told of changes over a live stream wherever it runs
 * (app/lib/server/live.ts), but for `LIVE_UPDATES=0`.
 *
 * On SIGTERM or SIGINT it stops taking connections, ends live streams,
 * finishes what's under way (ten seconds at most), sends purges gathered,
 * and closes the database (Litestream, which runs it, then sends the last
 * of it on).
 */
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { MiddlewareHandler } from "hono";
import { loadEnv } from "./load-env";

const onBun = typeof Bun !== "undefined";
// Both take the same options; Bun's sends a file with sendfile().
const { serveStatic } = (
  onBun ? await import("hono/bun") : await import("@hono/node-server/serve-static")
) as { serveStatic: (options: Parameters<typeof import("hono/bun").serveStatic>[0]) => MiddlewareHandler };

// Production mode, and .env files where the environment doesn't say. Set
// before the app loads: React picks its build on import.
(process.env as Record<string, string>).NODE_ENV ??= "production";
loadEnv();

const client = resolve(import.meta.dirname, "../client");
const dataDir = process.env.DATA_DIR;

if (process.env.MIGRATE_ON_START === "1") {
  const started = performance.now();
  const [{ createClient }, { databaseConfig }, { migrateDatabase }] = await Promise.all([
    import("@libsql/client"),
    import("../app/lib/db/config"),
    import("../app/lib/db/migrate"),
  ]);
  const { url, authToken } = databaseConfig();
  const migrations = createClient({ url, authToken, timeout: 5000, concurrency: 1 });
  for (const line of await migrateDatabase(migrations, { url, folder: process.env.MIGRATIONS_DIR || "./drizzle" }))
    console.log(line);
  migrations.close();
  console.log(`Database migrated in ${Math.round(performance.now() - started)} ms.`);
}

const [{ createProductionApp }, { diskCache, archiveAssets }, cdn, live, db, changes, snapshot, share, streets] =
  await Promise.all([
    import("./production"),
    import("./origin-cache"),
    import("../app/lib/server/cdn"),
    import("../app/lib/server/live"),
    import("../app/lib/db/client"),
    import("../app/lib/server/changes"),
    import("../app/lib/server/project-snapshot"),
    import("../app/lib/share"),
    import("../app/lib/server/street-packs"),
  ]);

const immutable = "public, max-age=31536000, immutable";
// The rest of public/'s (transit, basemap, map-still) get theirs in
// server/app.ts, with the frame-ancestors policy.
const staticHeaders = (path: string, c: { header: (name: string, value: string) => void }) => {
  // Vite names built files by their content: they never change.
  if (path.includes("/assets/")) c.header("Cache-Control", immutable);
  // The icons browsers ask for by name (the pages link the built ones):
  // a day, then used while checking.
  else if (/\/(favicon\.ico|icon\.svg)(\.br|\.gz)?$/.test(path))
    c.header("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
};
const current = serveStatic({ root: client, precompressed: true, onFound: staticHeaders });

// Earlier builds' files, for pages made before this deploy.
let archive: ReturnType<typeof serveStatic> | undefined;
if (dataDir) {
  const assets = join(dataDir, "assets");
  const { copied, removed } = await archiveAssets(client, assets);
  console.log(`Build files kept: ${copied} new, ${removed} past two weeks removed.`);
  archive = serveStatic({
    root: dataDir,
    precompressed: true,
    onFound: (_path, c) => c.header("Cache-Control", immutable),
  });
}

const app = createProductionApp({
  compress: true,
  serveStatic: archive
    ? (c, next) =>
        current(c, async () => {
          if (!new URL(c.req.url).pathname.startsWith("/assets/")) return next();
          // A file found is a Response; one not found, whatever `next`
          // gave back (Hono's own dispatch returns the Context, which, set
          // as c.res, broke the not-found page into a 500).
          const found = await archive(c, next);
          if (found instanceof Response) c.res = found;
        })
    : current,
  // Share images by version, and photos resized: drawn once, kept on disk.
  originCache: dataDir
    ? diskCache(
        join(dataDir, "cache"),
        (url) =>
          url.pathname.startsWith("/delingsbilde") ||
          (url.pathname === "/_image" && (url.searchParams.get("url") ?? "").startsWith("/api/uploads/")),
      )
    : undefined,
});

const stopPurging = cdn.purgeOnChange();
const stopKeepingStreets = streets.keepStreets();

// A project saved has its share image drawn now, kept on disk, rather
// than while the first link preview waits (a few at a time, one by one).
const stopWarming = dataDir
  ? changes.onChange((change) => {
      if (change.kind !== "projects" || !change.ids?.length || change.ids.length > 20) return;
      const held = snapshot.heldSnapshot();
      void (async () => {
        for (const id of change.ids ?? []) {
          const project = held?.openProject(id);
          if (!project) continue;
          const response = await app.fetch(new Request(`http://localhost${share.shareImagePath(project)}`));
          await response.arrayBuffer();
        }
      })().catch((error) => console.error("Drawing share images failed:", error));
    })
  : () => {};

const port = Number(process.env.PORT) || 3000;
const hostname = process.env.HOSTNAME || "0.0.0.0";
// The host's own address (planfri.fly.dev) serves the same site as
// www.planfri.no, for checks: not for search engines.
const fetch: typeof app.fetch = async (request, ...rest) => {
  const response = await app.fetch(request, ...rest);
  if (!new URL(request.url).hostname.endsWith(".fly.dev")) return response;
  const headers = new Headers(response.headers);
  headers.set("X-Robots-Tag", "noindex");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
};
// Fly's proxy keeps its connections to the machine open between requests,
// and closes one idle for 60 s; a server that closes them sooner (Bun's
// default is 10 s, Node's 5) now and then has the proxy send a request
// down a connection it is closing (a 502). Idle connections stay longer
// than the proxy keeps them, then. Long answers send something well
// within that: the live streams and held requests every 25 and 15 s.
const idleSeconds = 75;
const listening = () => console.log(`Planfri on http://${hostname}:${port}`);
let closeServer: () => Promise<void>;
if (onBun) {
  const server = Bun.serve({ fetch, port, hostname, idleTimeout: idleSeconds });
  listening();
  // Stops listening, and resolves once the requests under way are answered.
  closeServer = () => server.stop();
} else {
  const { serve } = await import("@hono/node-server");
  const server = serve({ fetch, port, hostname }, listening) as import("node:http").Server;
  server.keepAliveTimeout = idleSeconds * 1000;
  server.headersTimeout = idleSeconds * 1000 + 1000;
  closeServer = () => new Promise<void>((done) => server.close(() => done()));
}

// A new build's pages name new files: the CDN's copies of the last one's
// go, once, as this build first serves (where a CDN is purged at all).
if (cdn.cdn && dataDir) {
  const seen = join(dataDir, "cdn-build");
  void (async () => {
    const buildId = await buildHash();
    const last = await readFile(seen, "utf8").catch(() => "");
    if (last.trim() === buildId) return;
    if (await cdn.purgeAllShared()) {
      await writeFile(seen, buildId);
      console.log(`Purged the shared pages for build ${buildId}.`);
    }
  })().catch((error) => console.error("Purging the last build's pages failed:", error));
}

let stopping = false;
async function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal}: stopping.`);
  const deadline = setTimeout(() => {
    console.error("Requests still open after 10 s; stopping anyway.");
    process.exit(1);
  }, 10_000);
  deadline.unref();
  live.closeLiveStreams();
  await closeServer();
  stopPurging();
  stopKeepingStreets();
  stopWarming();
  await cdn.purgesSent();
  try {
    db.rawClient().close();
  } catch {
    /* Never opened. */
  }
  clearTimeout(deadline);
  process.exit(0);
}
process.on("SIGTERM", () => void stop("SIGTERM"));
process.on("SIGINT", () => void stop("SIGINT"));

/** This build's own: the server's code and the client's manifest, hashed. */
async function buildHash() {
  const hash = createHash("sha1");
  const serverDir = import.meta.dirname;
  const files = (await readdir(serverDir, { recursive: true })).filter((name) => name.endsWith(".mjs")).sort();
  for (const name of files) hash.update(name).update(await readFile(join(serverDir, name)));
  hash.update(await readFile(join(client, ".vite/manifest.json")).catch(() => ""));
  return hash.digest("base64url").slice(0, 16);
}
