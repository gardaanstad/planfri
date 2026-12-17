/**
 * Production's setup on this machine (docs/hosting.md): the built
 * server as it runs on the host (`node dist/server/start.mjs`, SQLite in
 * its own process, its data directory, migrations as it starts, purges
 * and live updates), behind scripts/edge.ts, which stands in for
 * Cloudflare. It works on a copy of this worktree's local.db, with a
 * member signed in for measuring.
 *
 *   bun scripts/prodlike.ts            serves until stopped, printing the addresses
 *   bun scripts/prodlike.ts bench      measures, then stops
 *     [--runtime node|bun] [--runs 40] [--origin-rtt 20] [--json out.json] [--no-build]
 *
 * `--origin-rtt` holds the edge's traffic to the server back by that round
 * trip (scripts/latency-proxy.ts): Cloudflare's Oslo location to a server
 * in Frankfurt is about 20 ms, in Stockholm about 10. What a visitor in
 * Norway adds on top, to Cloudflare, is about 3 ms (docs/hosting.md).
 *
 * What `bench` measures, each as the median and 90th percentile of `--runs`:
 * the server's start (spawned to listening, then its first page); reads
 * from the database in its own process; pages and data through the edge,
 * kept (HIT) and not (MISS, after a purge: the server's own copy), and
 * kept by neither (after a write, which the server's copies don't outlast,
 * server/shared-cache.ts), signed out and in (members go past the cache);
 * a comment's way to the CDN (the project's page
 * purged and drawn again) and to an open page (live update).
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createClient } from "@libsql/client";
import { startEdge } from "./edge";
import { latencyProxy } from "./latency-proxy";

const root = resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const option = (name: string, fallback: string) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const bench = args[0] === "bench";
const runtime = option("runtime", "node");
const runs = Number(option("runs", "40"));
const originRtt = Number(option("origin-rtt", "0"));
const jsonOut = option("json", "");
const base = Number(option("port", "4800"));
const ports = { origin: base, proxy: base + 1, edge: base + 2 };

const secret = "prodlike-only-secret-never-use-in-production-0001";
const desktop = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const phone =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

// Its own per `--port`, so runs side by side don't share a database.
const work = join(root, ".dev", base === 4800 ? "prodlike" : `prodlike-${base}`);
const dataDir = join(work, "data");
const dbFile = join(dataDir, "planfri.db");

/** A fresh copy of local.db, migrated as the server would, with a member and a session in it. */
async function prepare() {
  rmSync(work, { recursive: true, force: true });
  mkdirSync(dataDir, { recursive: true });
  const source = createClient({ url: `file:${join(root, "local.db")}` });
  await source.execute(`VACUUM INTO '${dbFile.replaceAll("'", "''")}'`);
  source.close();
  const db = createClient({ url: `file:${dbFile}` });
  await db.execute("PRAGMA journal_mode = WAL");
  const id = randomUUID();
  const token = randomUUID();
  // Milliseconds, as the schema's timestamp columns store them.
  const at = Date.now();
  await db.batch(
    [
      {
        sql: `insert into user (id, name, email, email_verified, username, created_at, updated_at) values (?, ?, ?, 1, ?, ?, ?)`,
        args: [id, "Prodlike Member", `${id}@example.test`, `prodlike${id.slice(0, 6)}`, at, at],
      },
      {
        sql: `insert into session (id, user_id, token, created_at, updated_at, expires_at) values (?, ?, ?, ?, ?, ?)`,
        args: [randomUUID(), id, token, at, at, at + 86_400_000],
      },
    ],
    "write",
  );
  const [slug] = (await db.execute("select slug from project where slug is not null order by slug limit 1")).rows;
  const [project] = (await db.execute({ sql: "select id from project where slug = ?", args: [slug.slug] })).rows;
  db.close();
  const value = encodeURIComponent(`${token}.${createHmac("sha256", secret).update(token).digest("base64")}`);
  return { cookie: `better-auth.session_token=${value}`, slug: String(slug.slug), projectId: String(project.id) };
}

function originEnv(edgeUrl: string) {
  return {
    ...process.env,
    NODE_ENV: "production",
    PORT: String(ports.origin),
    HOSTNAME: "127.0.0.1",
    DATABASE_URL: `file:${dbFile}`,
    DATABASE_AUTH_TOKEN: "",
    BETTER_AUTH_SECRET: secret,
    BETTER_AUTH_URL: edgeUrl,
    DATA_DIR: dataDir,
    MIGRATE_ON_START: "1",
    CLOUDFLARE_ZONE_ID: "prodlike",
    CLOUDFLARE_API_TOKEN: "prodlike",
    CLOUDFLARE_API_URL: `${edgeUrl}/client/v4`,
    EXPORT_TOKEN: "prodlike",
  };
}

/** Starts the server; resolves with it and how long it took to listen. */
async function startOrigin(edgeUrl: string) {
  const started = performance.now();
  const child = spawn(runtime, ["dist/server/start.mjs"], {
    cwd: root,
    env: originEnv(edgeUrl),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stderr!.on("data", (chunk) => (log += chunk));
  await new Promise<void>((done, fail) => {
    child.stdout!.on("data", (chunk) => {
      log += chunk;
      if (String(chunk).includes("Planfri on")) done();
    });
    child.on("exit", (code) => fail(new Error(`The server exited (${code}):\n${log}`)));
  });
  return { child, listening: performance.now() - started, log: () => log };
}

function stopProcess(child: ChildProcess) {
  if (child.exitCode !== null) return Promise.resolve();
  child.kill("SIGTERM");
  return new Promise((done) => child.on("exit", done));
}

const percentile = (values: number[], p: number) =>
  [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(p * values.length))];
const ms = (value: number) => `${value.toFixed(1)} ms`;

type Sample = { ttfb: number; total: number; status: number; cache: string | null; bytes: number };
async function timed(url: string, headers: Record<string, string> = {}): Promise<Sample> {
  const start = performance.now();
  const response = await fetch(url, { headers: { "accept-encoding": "br", ...headers }, decompress: false } as RequestInit);
  const ttfb = performance.now() - start;
  const bytes = (await response.arrayBuffer()).byteLength;
  return { ttfb, total: performance.now() - start, status: response.status, cache: response.headers.get("cf-cache-status"), bytes };
}

type Row = { label: string; p50: number; p90: number; ttfb50: number; cache: string; kb: number };
const rows: Row[] = [];
function report(label: string, samples: Sample[]) {
  const totals = samples.map((s) => s.total);
  const statuses = [...new Set(samples.map((s) => `${s.status} ${s.cache ?? ""}`.trim()))].join(", ");
  const row = {
    label,
    p50: percentile(totals, 0.5),
    p90: percentile(totals, 0.9),
    ttfb50: percentile(samples.map((s) => s.ttfb), 0.5),
    cache: statuses,
    kb: samples[0].bytes / 1024,
  };
  rows.push(row);
  console.log(
    `${label.padEnd(44)} ${ms(row.p50).padStart(9)} ${ms(row.p90).padStart(9)}  ttfb ${ms(row.ttfb50).padStart(8)}  ${row.kb.toFixed(0).padStart(4)} kB  ${statuses}`,
  );
}

async function main() {
  if (!args.includes("--no-build") && (bench || !existsSync(join(root, "dist/server/start.mjs")))) {
    console.log("Building…");
    const built = spawnSync("bun", ["run", "build"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
    if (built.status) process.exit(built.status);
  }
  const member = await prepare();
  // The edge reaches the server through the proxy, `originRtt` away.
  const target = originRtt ? ports.proxy : ports.origin;
  if (originRtt) await latencyProxy(ports.proxy, ports.origin, originRtt);
  const edge = startEdge({ origin: `http://127.0.0.1:${target}`, port: ports.edge });
  const site = edge.url;
  let origin = await startOrigin(site);
  const stopAll = async () => {
    await stopProcess(origin.child);
    edge.server.stop(true);
  };
  process.on("SIGINT", () => void stopAll().then(() => process.exit(0)));
  // Not left behind should this fail.
  process.on("exit", () => origin.child.kill());

  if (!bench) {
    console.log(`Server  http://127.0.0.1:${ports.origin}  (${runtime}, ${dbFile})`);
    console.log(`Edge    ${site}${originRtt ? `  (${originRtt} ms from the server)` : ""}`);
    console.log(`Member  Cookie: ${member.cookie}`);
    console.log("Stop with Ctrl-C.");
    origin.child.stdout!.pipe(process.stdout);
    origin.child.stderr!.pipe(process.stderr);
    return;
  }

  console.log(`\n${runtime}, ${runs} runs each, edge ↔ server ${originRtt} ms\n`);
  console.log(`${"".padEnd(44)} ${"p50".padStart(9)} ${"p90".padStart(9)}`);

  // The server's start, three times: spawned to listening, then its first page.
  await stopProcess(origin.child);
  const starts: { listening: number; first: number }[] = [];
  for (let i = 0; i < 3; i++) {
    origin = await startOrigin(site);
    const first = await timed(`http://127.0.0.1:${ports.origin}/`, { "user-agent": desktop });
    starts.push({ listening: origin.listening, first: first.total });
    if (i < 2) await stopProcess(origin.child);
  }
  const listening = percentile(starts.map((s) => s.listening), 0.5);
  const first = percentile(starts.map((s) => s.first), 0.5);
  console.log(`${"start: spawned to listening".padEnd(44)} ${ms(listening).padStart(9)}`);
  console.log(`${"start: then the first page".padEnd(44)} ${ms(first).padStart(9)}`);
  rows.push({ label: "start: spawned to listening", p50: listening, p90: listening, ttfb50: 0, cache: "", kb: 0 });
  rows.push({ label: "start: then the first page", p50: first, p90: first, ttfb50: 0, cache: "", kb: 0 });

  // Reads from the database as the server makes them, in this process.
  const db = createClient({ url: `file:${dbFile}` });
  const query = async (sql: string, n: number) => {
    const times: number[] = [];
    for (let i = 0; i < n; i++) {
      const start = performance.now();
      await db.execute(sql);
      times.push(performance.now() - start);
    }
    return times;
  };
  for (const [label, sql] of [
    ["db: the projects' version", "select coalesce(max(rowid), 0) from project_revision"],
    ["db: every project", "select data, recorded, slug from project"],
  ] as const) {
    const times = await query(sql, runs);
    rows.push({ label, p50: percentile(times, 0.5), p90: percentile(times, 0.9), ttfb50: 0, cache: "", kb: 0 });
    console.log(`${label.padEnd(44)} ${ms(percentile(times, 0.5)).padStart(9)} ${ms(percentile(times, 0.9)).padStart(9)}`);
  }
  db.close();

  const purgeAll = () =>
    fetch(`${site}/client/v4/zones/prodlike/purge_cache`, { method: "POST", body: JSON.stringify({ purge_everything: true }) });
  // A write (the member's profile, which isn't rate-limited), which the
  // server's own copies of shared pages don't outlast
  // (server/shared-cache.ts), then a purge.
  let writes = 0;
  const write = async () => {
    const response = await fetch(`${site}/api/account/profile`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: member.cookie, origin: site },
      body: JSON.stringify({ bio: `Prodlike ${++writes}`, location: "" }),
    });
    if (!response.ok) throw new Error(`The save failed: ${response.status} ${await response.text()}`);
    await purgeAll();
  };
  const home = await (await fetch(`${site}/`, { headers: { "user-agent": desktop } })).text();
  const listUrl = home.match(/\/api\/projects\?v=[\w-]+/)?.[0] ?? "/api/projects";
  const pages: [string, string, Record<string, string>][] = [
    ["/ (desktop)", "/", { "user-agent": desktop }],
    ["/ (phone)", "/", { "user-agent": phone }],
    [`/prosjekt/${member.slug}`, `/prosjekt/${member.slug}`, { "user-agent": desktop }],
    ["/sted/oslo", "/sted/oslo", { "user-agent": desktop }],
    ["/api/projects?v=…", listUrl, {}],
  ];
  const repeat = async (url: string, headers: Record<string, string>, before?: () => Promise<unknown>) => {
    const samples: Sample[] = [];
    for (let i = 0; i < runs; i++) {
      if (before) await before();
      samples.push(await timed(url, headers));
    }
    return samples;
  };
  for (const [label, path, headers] of pages) {
    // Warm: the server's code and the snapshot, and the edge's copy.
    for (let i = 0; i < 5; i++) await timed(`${site}${path}`, headers);
    report(`edge, kept: ${label}`, await repeat(`${site}${path}`, headers));
    report(`edge, not kept: ${label}`, await repeat(`${site}${path}`, headers, purgeAll));
    if (path.startsWith("/api/")) continue;
    report(`edge nor server, not kept: ${label}`, await repeat(`${site}${path}`, headers, write));
  }
  report("edge, member: / (their own page)", await repeat(`${site}/`, { "user-agent": desktop, cookie: member.cookie }));
  report(
    `edge, member: /prosjekt/${member.slug}`,
    await repeat(`${site}/prosjekt/${member.slug}`, { "user-agent": desktop, cookie: member.cookie }),
  );
  report("edge: /api/community?list (signed out)", await repeat(`${site}/api/community?list`, {}));
  report("edge: /api/community?list (member)", await repeat(`${site}/api/community?list`, { cookie: member.cookie }));

  // A comment: its project's page dropped from the edge and drawn again
  // with it; an open page told.
  const projectPage = `${site}/prosjekt/${member.slug}`;
  await timed(projectPage, { "user-agent": desktop });
  const stream = await fetch(`${site}/api/community/live`, { headers: { cookie: "" } });
  const reader = stream.body!.getReader();
  const told = (async () => {
    const decoder = new TextDecoder();
    let text = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return undefined;
      text += decoder.decode(value);
      if (text.includes("data:")) return performance.now();
    }
  })();
  const text = `Prodlike ${Date.now()}`;
  const sent = performance.now();
  const posted = await fetch(`${site}/api/community`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: member.cookie, origin: site },
    body: JSON.stringify({ action: "comment", projectId: member.projectId, text }),
  });
  const written = performance.now();
  if (!posted.ok) console.log(`The comment failed: ${posted.status} ${await posted.text()}`);
  let shown: number | undefined;
  for (let i = 0; i < 100 && !shown; i++) {
    const response = await fetch(projectPage, { headers: { "user-agent": desktop } });
    if ((await response.text()).includes(text)) shown = performance.now();
    else await Bun.sleep(50);
  }
  const heard = await Promise.race([told, Bun.sleep(5000).then(() => undefined)]);
  void reader.cancel();
  console.log(`${"comment: written".padEnd(44)} ${ms(written - sent).padStart(9)}`);
  console.log(`${"comment: on the edge's page".padEnd(44)} ${shown ? ms(shown - sent).padStart(9) : "never".padStart(9)}`);
  console.log(`${"comment: an open page told".padEnd(44)} ${heard ? ms(heard - sent).padStart(9) : "never".padStart(9)}`);
  for (const [label, at] of [
    ["comment: written", written],
    ["comment: on the edge's page", shown],
    ["comment: an open page told", heard],
  ] as const)
    if (at) rows.push({ label, p50: at - sent, p90: at - sent, ttfb50: 0, cache: "", kb: 0 });

  const stats = await (await fetch(`${site}/__edge/stats`)).json();
  console.log(`\nEdge: ${stats.hits} kept, ${stats.misses} not, ${stats.bypass} past it; ${stats.purges.length} purges.`);
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ runtime, runs, originRtt, rows }, null, 2));
  await stopAll();
  process.exit(0);
}

await main();
