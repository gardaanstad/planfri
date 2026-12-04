/**
 * One browser tab on http://localhost:3000 for every worktree.
 *
 *   bun run hub                   run the hub, in a terminal of your own
 *   bun scripts/preview.ts        preview this worktree (T3's Preview button)
 *   bun scripts/preview.ts start  start this worktree's dev server in the background, or
 *                                 have it compile the latest edits, leaving the hub alone
 *                                 (agents' SessionStart and Stop hooks, `bun run check`)
 *   bun scripts/preview.ts stop   stop this worktree's dev server
 *   bun scripts/preview.ts url    print this worktree's dev server's address once it serves
 *                                 pages, starting it if need be (for scripts: scripts/browse.ts)
 *
 * Preview fails unless the hub is running. The hub owns port 3000 and proxies it, websockets included, to the dev server
 * of the worktree previewed last. Each worktree keeps its own dev server
 * (server/dev.ts) on a port of its own, so switching back is instant, until Ctrl-C in its Preview
 * terminal stops it. Open tabs never reload on their own: refresh them after a
 * switch, or once a starting server is up. They show the thread's name in
 * their title. The hub stops dev servers whose worktree has been removed.
 *
 * `start` returns at once: a detached process refreshes local.db, starts the
 * server and requests the home page, so it is compiled by the time Preview
 * finds the server running and only points the hub at it. Run again while the
 * server runs, it requests the home page again, compiling what changed.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { ServerWebSocket } from "bun";
import { Database } from "bun:sqlite";

const hubPort = Number(process.env.PREVIEW_HUB_PORT) || 3000;
const hubUrl = `http://127.0.0.1:${hubPort}`;
const version = createHash("sha1").update(readFileSync(import.meta.path)).digest("hex");

type Site = { dir: string; name: string; port: number; pgid?: number };

const mode = process.argv[2] ?? "preview";
if (mode === "hub") await hub();
else if (mode === "stop") await stop();
else if (mode === "start") start();
else if (mode === "url" || mode === "status") await url();
else if (mode === "boot") await boot();
else if (mode === "preview") await preview();
else {
  console.error(`Unknown mode "${mode}". Use preview, start, stop, url or hub.`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Preview: make sure the hub and this worktree's dev server run, then switch.

/**
 * Migrates the worktree's local.db and refills its sample data if the
 * production copy or sample files changed, or something replaced the rows.
 * Skipped in checkouts whose db:sample predates --if-stale. Also starts a
 * background download of production when the copy is half a day old.
 */
function refreshDevData(dir: string) {
  const pull = join(dir, "scripts", "pull-prod.ts");
  if (existsSync(pull)) spawnSync("bun", [pull, "--background"], { cwd: dir, stdio: "inherit" });
  const script = join(dir, "scripts", "sample.ts");
  if (!existsSync(script) || !readFileSync(script, "utf8").includes("--if-stale")) return;
  spawnSync("bun", [script, "--if-stale"], { cwd: dir, stdio: "inherit" });
}

async function preview() {
  const dir = worktree();
  const name = displayName(dir);
  await ensureHub();
  await waitForBoot(dir);
  refreshDevData(dir);

  let server = runningDevServer(dir);
  const log = logPath(dir);
  if (!server) {
    server = startServer(dir);
    console.log(`Starting ${name} on port ${server.port}.`);
  } else {
    console.log(`${name} is already running on port ${server.port}.`);
  }

  await post("/__preview/switch", { dir, name, port: server.port, pgid: server.pgid } satisfies Site);
  console.log(`Previewing ${name} at http://localhost:${hubPort}`);
  console.log(`Ctrl-C stops the dev server.\n`);

  // Follow the server's log so the Preview terminal stays useful. The server
  // runs in its own process group, so Ctrl-C reaches it only through here.
  const tail = spawn("tail", ["-n", "40", "-F", `--pid=${process.pid}`, log], { stdio: "inherit" });
  const { pgid } = server;
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    killGroup(pgid);
    tail.kill();
    await post("/__preview/forget", { dir }).catch(() => {});
    console.log(`\nStopped ${name}.`);
    process.exit(0);
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, shutdown);
  // A server that exits on its own ends the Preview too.
  setInterval(() => {
    if (!alive(pgid)) shutdown();
  }, 1000);
  await new Promise((resolve) => tail.on("exit", resolve));
}

/**
 * Starts the dev server in the background, or has a running one compile the
 * latest edits; returns at once. Agents run it when a session begins, at the
 * end of each turn and from `bun run check`.
 */
function start(log = true) {
  const dir = worktree();
  const missing = "Install dependencies first: `bun install`.";
  if (!existsSync(join(dir, "node_modules", ".bin", "vite"))) return log ? console.log(missing) : missing;
  if (booting(dir)) return log ? console.log("The dev server is starting.") : undefined;
  const server = runningDevServer(dir);
  mkdirSync(join(dir, ".dev"), { recursive: true });
  const out = openSync(join(dir, ".dev", "boot.log"), "w");
  spawn(process.execPath, [import.meta.path, "boot"], { cwd: dir, detached: true, stdio: ["ignore", out, out] }).unref();
  if (log) console.log(server ? `Compiling the latest edits on port ${server.port}.` : `Starting the dev server in the background; Preview will find it.`);
}

/**
 * Prints the address of this worktree's dev server (not the hub's) once it
 * answers, starting it in the background first if it isn't running. Leaves
 * the hub alone. Exits 1 if it doesn't come up within three minutes.
 */
async function url() {
  const dir = worktree();
  if (!runningDevServer(dir) && !booting(dir)) {
    const out = start(false);
    if (out) return console.error(out), process.exit(1);
  }
  const until = Date.now() + 180_000;
  while (Date.now() < until) {
    const server = runningDevServer(dir);
    const ok =
      server &&
      (await fetch(`http://127.0.0.1:${server.port}/`, { signal: AbortSignal.timeout(until - Date.now()) })
        .then((r) => r.ok)
        .catch(() => false));
    if (ok) return console.log(`http://127.0.0.1:${server.port}`);
    await Bun.sleep(200);
  }
  console.error(`The dev server didn't come up; see ${logPath(dir)} and ${join(dir, ".dev", "boot.log")}.`);
  process.exit(1);
}

/** `start`'s detached half: refresh the data, start the server unless it runs, then compile the home page. */
async function boot() {
  const dir = worktree();
  if (booting(dir)) return;
  let server = runningDevServer(dir);
  if (!server) {
    const marker = bootMarker(dir);
    writeFileSync(marker, String(process.pid));
    try {
      refreshDevData(dir);
      server = runningDevServer(dir) ?? startServer(dir);
      // Hold the marker until the server has written its lock, so a Preview clicked
      // meanwhile adopts this server instead of starting a second one.
      for (let i = 0; i < 600 && alive(server.pgid) && !runningDevServer(dir); i++) await Bun.sleep(100);
    } finally {
      rmSync(marker, { force: true });
    }
  }
  for (let i = 0; i < 1800 && alive(server.pgid); i++) {
    const ok = await fetch(`http://127.0.0.1:${server.port}/`, { signal: AbortSignal.timeout(180_000) })
      .then(() => true)
      .catch(() => false);
    if (ok) return console.log("Compiled the home page.");
    await Bun.sleep(100);
  }
}

function bootMarker(dir: string) {
  return join(dir, ".dev", "preview-boot.pid");
}

function booting(dir: string) {
  try {
    const pid = Number(readFileSync(bootMarker(dir), "utf8"));
    return pid !== process.pid && alive(pid);
  } catch {
    return false;
  }
}

async function waitForBoot(dir: string) {
  if (!booting(dir)) return;
  console.log("Waiting for the dev server an agent is starting…");
  while (booting(dir)) await Bun.sleep(200);
}

function logPath(dir: string) {
  return join(dir, ".dev", "preview.log");
}

function startServer(dir: string) {
  const port = freePort(4100 + (createHash("sha1").update(dir).digest().readUInt16BE(0) % 900));
  mkdirSync(join(dir, ".dev"), { recursive: true });
  const out = openSync(logPath(dir), "w");
  const env = { ...process.env };
  delete env.PORT;
  const child = spawn(process.execPath, [join(dir, "server", "dev.ts"), "--port", String(port), "--hostname", "127.0.0.1"], {
    cwd: dir,
    env,
    detached: true,
    stdio: ["ignore", out, out],
  });
  child.unref();
  return { port, pgid: child.pid! };
}

async function stop() {
  const dir = worktree();
  const server = runningDevServer(dir);
  if (!server) return console.log("No dev server is running for this worktree.");
  killGroup(server.pgid);
  await post("/__preview/forget", { dir }).catch(() => {});
  console.log(`Stopped the dev server on port ${server.port}.`);
}

function worktree() {
  return spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).stdout.trim() || process.cwd();
}

/** The T3 thread's title, else the branch without its `t3/` prefix. */
function displayName(dir: string) {
  const thread = process.env.T3CODE_THREAD_ID;
  const home = process.env.T3CODE_HOME || join(homedir(), ".t3");
  if (thread) {
    try {
      const db = new Database(join(home, "userdata", "statev2.sqlite"), { readonly: true });
      const row = db.query("select title from orchestration_v2_projection_threads where thread_id = ?").get(thread) as { title?: string } | null;
      db.close();
      if (row?.title) return row.title;
    } catch {
      // T3's schema is its own business; fall back to the branch.
    }
  }
  const branch = spawnSync("git", ["branch", "--show-current"], { cwd: dir, encoding: "utf8" }).stdout.trim();
  return branch.replace(/^t3\//, "") || basename(dir);
}

/** server/dev.ts writes `.dev/lock` with the server's pid and port. */
function runningDevServer(dir: string) {
  try {
    const lock = JSON.parse(readFileSync(join(dir, ".dev", "lock"), "utf8")) as { pid: number; port: number };
    if (lock.port === hubPort || !alive(lock.pid)) return null;
    const pgid = Number(spawnSync("ps", ["-o", "pgid=", "-p", String(lock.pid)], { encoding: "utf8" }).stdout.trim());
    return { port: lock.port, pgid: pgid || lock.pid };
  } catch {
    return null;
  }
}

function hubHealth() {
  return fetch(`${hubUrl}/__preview/health`, { signal: AbortSignal.timeout(1000) })
    .then((r) => (r.ok ? (r.json() as Promise<{ version: string }>) : null))
    .catch(() => null);
}

async function ensureHub() {
  const health = await hubHealth();
  if (!health) {
    console.error(`The preview hub isn't running on localhost:${hubPort}.`);
    console.error("Start it in a terminal of your own with `bun run hub`, then click Preview again.");
    process.exit(1);
  }
  if (health.version !== version) console.log("The hub runs an older scripts/preview.ts. Restart `bun run hub` to pick up changes.\n");
}

// ---------------------------------------------------------------------------
// Hub

type Socket = ServerWebSocket<{ target: string; headers: Record<string, string>; protocols: string[]; upstream?: WebSocket; queue: (string | Buffer<ArrayBuffer>)[] }>;

async function hub() {
  if (await hubHealth()) {
    console.error(`A preview hub is already running on localhost:${hubPort}.`);
    process.exit(1);
  }
  if (listening(hubPort)) {
    console.error(`Something else is listening on port ${hubPort}. Stop it, then start the hub again.`);
    process.exit(1);
  }

  const sites = new Map<string, Site>();
  let active: Site | null = null;
  let ready = false;

  const state = () => ({ dir: active?.dir ?? null, name: active?.name ?? null, ready });

  // Watch the active server until it answers, so the waiting page can tell starting from stuck.
  let checking = false;
  setInterval(async () => {
    if (!active || ready || checking) return;
    const site = active;
    checking = true;
    // A static file, so the check never renders a page.
    const up = await fetch(`http://127.0.0.1:${site.port}/favicon.ico`, { signal: AbortSignal.timeout(5000) })
      .then(() => true)
      .catch(() => false);
    checking = false;
    if (up && active === site) ready = true;
  }, 300);

  // Stop the servers of removed worktrees, including those started in the
  // background (`start`) that the hub was never told about.
  setInterval(() => {
    for (const site of sites.values()) {
      if (existsSync(site.dir)) continue;
      if (site.pgid) killGroup(site.pgid);
      sites.delete(site.dir);
      console.log(`Stopped ${site.name}'s server: its worktree is gone.`);
      if (active?.dir === site.dir) active = null;
    }
    for (const { pid, dir } of orphanedDevServers()) {
      killGroup(pid);
      console.log(`Stopped the server of ${dir}: its worktree is gone.`);
    }
  }, 30_000);

  Bun.serve<Socket["data"]>({
    port: hubPort,
    idleTimeout: 0,
    async fetch(request, server) {
      const url = new URL(request.url);

      if (url.pathname === "/__preview/health") return Response.json({ version, ...state() });
      if (request.method === "POST" && url.pathname === "/__preview/switch") {
        const site = (await request.json()) as Site;
        sites.set(site.dir, site);
        active = site;
        ready = false;
        console.log(`Switched to ${site.name}'s server.`);
        return Response.json(state());
      }
      if (request.method === "POST" && url.pathname === "/__preview/forget") {
        const { dir } = (await request.json()) as { dir: string };
        const site = sites.get(dir);
        if (site) console.log(`${site.name}'s server stopped.`);
        sites.delete(dir);
        if (active?.dir === dir) active = null;
        return Response.json(state());
      }

      if (!active) return page(null, "Nothing to preview yet. Click Preview in a thread.");
      const site = active;
      const target = `127.0.0.1:${site.port}${url.pathname}${url.search}`;

      if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
        const headers: Record<string, string> = {};
        for (const key of ["cookie", "origin", "user-agent"]) {
          const value = request.headers.get(key);
          if (value) headers[key] = value;
        }
        const protocols = (request.headers.get("sec-websocket-protocol") ?? "").split(",").map((p) => p.trim()).filter(Boolean);
        if (server.upgrade(request, { data: { target: `ws://${target}`, headers, protocols, queue: [] } })) return;
        return new Response("WebSocket upgrade failed", { status: 400 });
      }

      const headers = new Headers(request.headers);
      headers.set("accept-encoding", "identity");
      let response: Response;
      try {
        response = await fetch(`http://${target}`, {
          method: request.method,
          headers,
          body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
          redirect: "manual",
          decompress: false,
        });
      } catch {
        return page(site, ready ? "The dev server isn't answering." : "Starting the dev server…");
      }

      const responseHeaders = new Headers(response.headers);
      if (!responseHeaders.get("content-type")?.startsWith("text/html") || !response.body) {
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers: responseHeaders });
      }
      responseHeaders.delete("content-length");
      return new Response(injectClient(response.body, client(site)), {
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders,
      });
    },
    websocket: {
      open(ws: Socket) {
        const upstream = new BunWebSocket(ws.data.target, { headers: ws.data.headers, protocols: ws.data.protocols });
        upstream.binaryType = "arraybuffer";
        ws.data.upstream = upstream;
        upstream.onopen = () => {
          for (const message of ws.data.queue) upstream.send(message);
          ws.data.queue = [];
        };
        upstream.onmessage = (event) => ws.send(typeof event.data === "string" ? event.data : new Uint8Array(event.data as ArrayBuffer));
        upstream.onclose = () => ws.close();
        upstream.onerror = () => ws.close();
      },
      message(ws: Socket, message) {
        const upstream = ws.data.upstream;
        if (upstream?.readyState === WebSocket.OPEN) upstream.send(message);
        else ws.data.queue.push(message);
      },
      close(ws: Socket) {
        ws.data.upstream?.close();
      },
    },
  });
  console.log(`Preview hub on http://localhost:${hubPort}. Click Preview in a thread to switch to its server.`);
}

// lib.dom's WebSocket type hides Bun's options, which carry the cookies upstream.
const BunWebSocket = WebSocket as unknown as new (url: string, options: Bun.WebSocketOptions) => WebSocket;

/** Inserts the client script at the end of `<head>`, after the app's own tags, so hydration still matches. */
function injectClient(body: ReadableStream<Uint8Array>, script: string) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let pending = "";
  let done = false;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        if (done) return controller.enqueue(chunk);
        pending += decoder.decode(chunk, { stream: true });
        const head = pending.search(/<\/head>/i);
        if (head >= 0 || pending.length > 256_000) {
          const at = Math.max(head, 0);
          controller.enqueue(encoder.encode(pending.slice(0, at) + script + pending.slice(at)));
          pending = "";
          done = true;
        }
      },
      flush(controller) {
        if (!done) controller.enqueue(encoder.encode(script + pending + decoder.decode()));
      },
    }),
  );
}

/** Keeps the tab's title prefixed with the thread's name. */
function client(site: Site) {
  return `<script>(() => {
  const prefix = ${JSON.stringify(`[${site.name}] `).replace(/</g, "\\u003c")};
  const fix = () => {
    if (!document.title.startsWith(prefix)) document.title = prefix + document.title.replace(/^\\[[^\\]]*\\] /, "");
  };
  // After hydration, so React's <title> still matches what the server sent.
  addEventListener("load", () => {
    setTimeout(() => {
      fix();
      new MutationObserver(fix).observe(document.head, { subtree: true, childList: true, characterData: true });
    }, 500);
  });
})();</script>`;
}

function page(site: Site | null, message: string) {
  const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const title = site ? `[${site.name}] ${message}` : "Preview";
  return new Response(
    `<!doctype html><html><head><meta charset="utf-8"><title>${escape(title)}</title>
<style>body{font:16px system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;color:#444;background:#fafafa}
@media (prefers-color-scheme:dark){body{color:#ccc;background:#171717}}p{margin:.25rem;text-align:center}</style></head>
<body><main>${site ? `<p><strong>${escape(site.name)}</strong></p>` : ""}<p>${escape(message)}</p></main></body></html>`,
    { status: 503, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );
}

// ---------------------------------------------------------------------------
// Processes and ports

function post(path: string, body: unknown) {
  return fetch(`${hubUrl}${path}`, { method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killGroup(pgid: number) {
  try {
    process.kill(-pgid, "SIGTERM");
  } catch {
    try {
      process.kill(pgid, "SIGTERM");
    } catch {
      // Already gone.
    }
  }
}

/** Dev servers (server/dev.ts) whose working directory has been deleted. */
function orphanedDevServers() {
  const found: { pid: number; dir: string }[] = [];
  for (const entry of readdirSync("/proc").filter((e) => /^\d+$/.test(e))) {
    try {
      const cwd = readlinkSync(`/proc/${entry}/cwd`);
      if (!cwd.endsWith(" (deleted)")) continue;
      const args = readFileSync(`/proc/${entry}/cmdline`, "utf8").split("\0");
      const dir = cwd.slice(0, -" (deleted)".length);
      if (args.includes(join(dir, "server", "dev.ts"))) found.push({ pid: Number(entry), dir });
    } catch {
      // Gone, or not ours to read.
    }
  }
  return found;
}

function listening(port: number) {
  return spawnSync("ss", ["-ltnH", `sport = :${port}`], { encoding: "utf8" }).stdout.trim() !== "";
}

function freePort(start: number) {
  for (let port = start; port < start + 200; port++) {
    if (port !== hubPort && !listening(port)) return port;
  }
  throw new Error(`No free port from ${start}.`);
}
