/**
 * A worktree's preview for remote devices (the phone, over Tailscale): its
 * production build, served as production serves it. The dev server's few
 * hundred modules, uncompressed and fetched one import at a time, took 24 s
 * to hydrate a project's page over a 150 ms, 5 Mbit/s link, and 4 s with
 * everything cached; the build takes 1.3 s and 0.4 s.
 *
 *   bun scripts/remote-preview.ts --port <port> [--hostname 127.0.0.1]
 *
 * The preview router (scripts/preview.ts) starts it for a remote request to
 * a worktree that has this file, as it starts the dev server for local
 * ones. It writes .dev/remote/lock ({ pid, port }) while it runs, and stops
 * after PLANFRI_DEV_IDLE_MINUTES without a request.
 *
 * Built on demand: a page asked for once the worktree's code has changed
 * (its commit, or a file git sees changed, outside tests/ and docs/) waits
 * for a build of the worktree as it is then (`bun run build`, some 3 s), into
 * .dev/remote/a or b, whichever isn't serving, and for the built server
 * started on it; the one before stops a little later. Other requests go to
 * the server that's up. A build that fails shows its output, and the page
 * loads again once the code changes.
 *
 * It's a preview build (app/lib/server/preview-build.ts): the dev sign-in
 * works, and no shared page is kept. It runs on the worktree's local.db, as
 * the dev server does, and takes every request as made to
 * http://localhost:3000, as the router sends them.
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net from "node:net";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const root = resolve(import.meta.dirname, "..");
const { values } = parseArgs({ options: { port: { type: "string" }, hostname: { type: "string" } } });
const port = Number(values.port ?? 3001);
const hostname = values.hostname ?? "127.0.0.1";
const work = join(root, ".dev", "remote");
const lock = join(work, "lock");
const log = join(work, "server.log");
/** The built server running now, recorded so one left behind by a crash is stopped at the next start. */
const childFile = join(work, "child.pid");
mkdirSync(work, { recursive: true });

const git = (...args: string[]) => spawnSync("git", args, { cwd: root, encoding: "utf8" }).stdout;
/** Files that make no difference to the build. */
const ignored = (file: string) => /^(tests|docs|local-samples|\.claude|\.dev)\//.test(file) || file.endsWith(".md");

/**
 * The worktree's code as it stands: its commit, the files git sees changed
 * and when they last were, and the baked overview the build carries. A few
 * milliseconds.
 */
function fingerprint() {
  const hash = createHash("sha1").update(git("rev-parse", "HEAD"));
  // `XY path\0`, and a rename's old path after it as its own entry.
  for (const entry of git("status", "--porcelain", "-z", "-uall").split("\0")) {
    const file = entry.length > 3 && entry[2] === " " ? entry.slice(3) : entry;
    if (!file || ignored(file)) continue;
    let stamp = "gone";
    try {
      const stat = statSync(join(root, file));
      stamp = `${stat.mtimeMs}:${stat.size}`;
    } catch {
      // Deleted.
    }
    hash.update(`${file}\0${stamp}\n`);
  }
  try {
    hash.update(`bake ${statSync(join(root, ".dev", "bake", "out", "manifest.json")).mtimeMs}`);
  } catch {
    // Not baked: the build draws with MapLibre.
  }
  return hash.digest("hex");
}

type Live = { slot: "a" | "b"; child: ChildProcess; port: number; fingerprint: string };
let live: Live | null = null;
let failed: { fingerprint: string; output: string } | null = null;
let building: Promise<void> | null = null;

function freePort() {
  return new Promise<number>((done, fail) => {
    const probe = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => done(port));
    });
    probe.on("error", fail);
  });
}

/** Runs a command; resolves with its exit code and output. */
function run(command: string, args: string[], env: NodeJS.ProcessEnv) {
  return new Promise<{ code: number | null; output: string }>((done) => {
    const child = spawn(command, args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => done({ code, output }));
  });
}

function env(extra: Record<string, string>) {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
  // Nothing of production's own: no data directory, CDN, host or migrations.
  for (const key of ["DATA_DIR", "CLOUDFLARE_ZONE_ID", "CLOUDFLARE_API_TOKEN", "FLY_APP_NAME", "MIGRATE_ON_START", "PLANFRI_DEV_IDLE_MINUTES"])
    delete env[key];
  return env;
}

/** Builds the worktree into `slot` and starts the built server on it. */
async function build(slot: "a" | "b", print: string): Promise<Live> {
  const started = performance.now();
  const environment = env({ BUILD_DIR: join(".dev", "remote", slot), PLANFRI_PREVIEW_BUILD: "1" });
  delete environment.NODE_ENV;
  delete environment.PORT;
  // As the specs and landing build.
  const built = await run(process.execPath, ["run", "build"], environment);
  if (built.code !== 0) throw Object.assign(new Error("The build failed."), { output: built.output });
  const serverPort = await freePort();
  const child = spawn(process.execPath, [join(work, slot, "server", "start.mjs")], {
    cwd: root,
    env: env({
      NODE_ENV: "production",
      PORT: String(serverPort),
      HOSTNAME: "127.0.0.1",
      DATABASE_URL: `file:${join(root, "local.db")}`,
      DATABASE_AUTH_TOKEN: "",
      BETTER_AUTH_URL: "http://localhost:3000",
    }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  await new Promise<void>((done, fail) => {
    child.stdout!.on("data", (chunk) => {
      appendFileSync(log, chunk);
      output += chunk;
      if (output.includes("Planfri on")) done();
    });
    child.stderr!.on("data", (chunk) => {
      appendFileSync(log, chunk);
      output += chunk;
    });
    child.on("exit", (code) => fail(Object.assign(new Error(`The built server exited (${code}).`), { output })));
  });
  writeFileSync(childFile, String(child.pid));
  console.log(`Built and serving ${slot} in ${Math.round(performance.now() - started)} ms.`);
  return { slot, child, port: serverPort, fingerprint: print };
}

/** The built server for the worktree as it stands, built first if the code has changed. */
async function fresh(): Promise<Live> {
  // A build under way may be of code since changed: wait for it, then look again.
  while (building) await building.catch(() => {});
  const print = fingerprint();
  if (live?.fingerprint === print) return live;
  if (failed?.fingerprint === print) throw Object.assign(new Error("The build failed."), { output: failed.output });
  building = build(live?.slot === "a" ? "b" : "a", print).then(
    (next) => {
      const before = live;
      live = next;
      failed = null;
      // Requests under way, and live streams, finish on the one before.
      if (before) setTimeout(() => before.child.kill("SIGTERM"), 15_000);
    },
    (error: Error & { output?: string }) => {
      failed = { fingerprint: print, output: error.output ?? String(error) };
      throw error;
    },
  );
  try {
    await building;
  } finally {
    building = null;
  }
  return live!;
}

const escape = (text: string) => text.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);

/** A build that failed: its output, and the page again once the code changes. */
function failurePage(res: ServerResponse, output: string) {
  res.writeHead(500, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Build failed</title>
<body style="margin:0;padding:16px;background:#fff;color:#3b0d0c;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace">
<div style="padding:16px;border:1px solid #e5484d;border-radius:8px;background:#fff5f5">
<div style="color:#6b4645;margin-bottom:8px">The worktree's preview build failed. This page loads again when its code changes.</div>
<pre style="margin:0;white-space:pre-wrap;overflow-wrap:anywhere">${escape(output.slice(-20_000))}</pre></div>
<script>
const failed = ${JSON.stringify(failed?.fingerprint ?? "")};
setInterval(async () => {
  const state = await fetch("/__remote-preview").then((r) => r.json()).catch(() => null);
  if (state && state.fingerprint !== failed) location.reload();
}, 2000);
</script>`);
}

/** A page, as a browser asks for one: what waits for the build. */
const isPage = (req: IncomingMessage) =>
  req.method === "GET" &&
  (req.headers["sec-fetch-dest"] === "document" || (!req.headers["sec-fetch-dest"] && /text\/html/.test(req.headers.accept ?? "")));

let lastRequest = Date.now();
const server = http.createServer(async (req, res) => {
  lastRequest = Date.now();
  if (req.url === "/__remote-preview") {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    return res.end(JSON.stringify({ fingerprint: fingerprint(), building: Boolean(building), serving: live?.slot ?? null }));
  }
  let target = live;
  if (isPage(req) || !target) {
    try {
      target = await fresh();
    } catch (error) {
      return failurePage(res, (error as { output?: string }).output ?? String(error));
    }
  }
  const upstream = http.request({ host: "127.0.0.1", port: target.port, method: req.method, path: req.url, headers: req.headers }, (answer) => {
    res.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
    answer.pipe(res);
  });
  upstream.on("error", (error) => {
    if (!res.headersSent) {
      res.writeHead(502, { "content-type": "text/plain" });
      res.end(error.message);
    } else res.destroy();
  });
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
});
// Built pages open no sockets (no hot reloading).
server.on("upgrade", (_req, socket) => socket.destroy());

function stop() {
  live?.child.kill("SIGTERM");
  try {
    if (JSON.parse(readFileSync(lock, "utf8")).pid === process.pid) rmSync(lock);
  } catch {
    // Gone already.
  }
  rmSync(childFile, { force: true });
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.on(signal, () => {
    stop();
    process.exit(0);
  });
process.on("exit", stop);

const idleMinutes = Number(process.env.PLANFRI_DEV_IDLE_MINUTES);
if (idleMinutes > 0)
  setInterval(() => {
    if (Date.now() - lastRequest < idleMinutes * 60_000 || building) return;
    console.log(`No requests for ${idleMinutes} minutes; stopping.`);
    process.exit(0);
  }, 30_000).unref();

// A built server left behind by one of these that didn't stop cleanly.
if (existsSync(childFile)) {
  try {
    const pid = Number(readFileSync(childFile, "utf8"));
    if (readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(join(work))) process.kill(pid, "SIGTERM");
  } catch {
    // Long gone.
  }
}
server.listen(port, hostname, () => {
  writeFileSync(lock, JSON.stringify({ pid: process.pid, port }));
  console.log(`Remote preview on http://${hostname}:${port}`);
});
