/**
 * Every worktree on one port, through a small router:
 *
 *   http://<branch>.localhost:3000   a worktree, by its branch without `t3/`
 *   http://localhost:3000            the worktree picked last (below)
 *   http://localhost:3000/__worktrees  all of them
 *
 *   bun scripts/preview.ts        pick this worktree for localhost:3000 (T3's Preview)
 *   bun scripts/preview.ts stop   stop this worktree's dev server
 *   bun scripts/preview.ts phone  set up the phone's way in, or say what's missing
 *   bun scripts/preview.ts serve  the router itself (started by the others and
 *                                 `bun run check` when nothing serves the port)
 *
 * The router starts a worktree's dev server on the first request for it (in
 * about a second) and the server stops itself after half an hour without one;
 * an open tab on it reloads when it's back.
 *
 * The phone: Tailscale, run here without root (userspace networking) from
 * ~/.cache/planfri/tailscale, serves the router over HTTPS to the owner's
 * own devices only. Any host but localhost's sees the worktree chosen at
 * /__worktrees (kept in a cookie), or else the pick.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net from "node:net";
import { basename, dirname, join } from "node:path";
import type { Duplex } from "node:stream";
import { commonDir, ensureRouter, hostLabel, previewPort, routerVersion, runningDevServer, startDevServer, tailscaleDir, tailscaleHost, worktree, worktreeUrl } from "./dev-server";


async function pick() {
  const dir = worktree();
  writeFileSync(join(commonDir(dir), "preview-pick"), dir);
  if (!(await ensureRouter(dir))) {
    console.error(`Port ${previewPort} is held by an older worktree's Preview; stop it (Ctrl-C in its terminal), then run this again.`);
    process.exit(1);
  }
  const port = await startDevServer(dir);
  // Has the server compile the map's page, so the first look is quick.
  await fetch(`http://127.0.0.1:${port}/`).catch(() => {});
  console.log(`http://localhost:${previewPort} now shows this worktree, as does ${worktreeUrl(dir)}.`);
}

function stop() {
  const server = runningDevServer(worktree());
  if (!server) return console.log("No dev server is running for this worktree.");
  process.kill(server.pid, "SIGTERM");
  console.log(`Stopped the dev server on port ${server.port}.`);
}

// The phone's way in: Tailscale.

const tailscale = tailscaleDir;
const socket = join(tailscale, "tailscaled.sock");
const ts = (...args: string[]) => spawnSync(join(tailscale, "tailscale"), [`--socket=${socket}`, ...args], { encoding: "utf8", timeout: 20_000 });

function startTailscaled() {
  if (ts("status", "--json").status === 0 || !existsSync(join(tailscale, "tailscaled"))) return;
  mkdirSync(join(tailscale, "state"), { recursive: true });
  const out = openSync(join(tailscale, "tailscaled.log"), "a");
  spawn(join(tailscale, "tailscaled"), ["--tun=userspace-networking", `--statedir=${join(tailscale, "state")}`, `--socket=${socket}`], {
    detached: true,
    stdio: ["ignore", out, out],
  }).unref();
}

async function phone() {
  if (!existsSync(join(tailscale, "tailscaled"))) {
    console.log("Downloading Tailscale…");
    const { Tarballs } = (await (await fetch("https://pkgs.tailscale.com/stable/?mode=json")).json()) as { Tarballs: { amd64: string } };
    mkdirSync(tailscale, { recursive: true });
    const unpack = spawnSync("sh", ["-c", `curl -fsSL https://pkgs.tailscale.com/stable/${Tarballs.amd64} | tar -xz --strip-components=1 -C "${tailscale}"`]);
    if (unpack.status !== 0) throw new Error(`Couldn't download Tailscale: ${unpack.stderr}`);
  }
  startTailscaled();
  let status: { BackendState?: string; AuthURL?: string; Self?: { DNSName?: string } } = {};
  for (let i = 0; i < 100; i++) {
    status = JSON.parse(ts("status", "--json").stdout || "{}");
    if (status.BackendState === "Running" || status.AuthURL) break;
    if (status.BackendState === "NeedsLogin" && i === 0)
      spawn(join(tailscale, "tailscale"), [`--socket=${socket}`, "up", "--hostname=planfri-dev"], { detached: true, stdio: "ignore" }).unref();
    await Bun.sleep(100);
  }
  if (status.BackendState !== "Running") {
    console.log(status.AuthURL ? `Sign this machine in to your tailnet: ${status.AuthURL}
Then run this again.` : "Tailscale didn't start; see ~/.cache/planfri/tailscale/tailscaled.log.");
    process.exit(1);
  }
  await ensureRouter(worktree());
  const serving = ts("serve", "--bg", `http://127.0.0.1:${previewPort}`);
  const host = status.Self?.DNSName?.replace(/\.$/, "");
  if (serving.status !== 0 || !host) {
    console.log(`Tailscale won't serve yet:\n${serving.stdout}${serving.stderr}`);
    process.exit(1);
  }
  writeFileSync(tailscaleHost, host);
  console.log(`On a device signed in to the same tailnet: https://${host}/__worktrees`);
}

// The router.

type Worktree = { dir: string; label: string; branch: string };

function serve() {
  const common = commonDir(import.meta.dir);
  const main = dirname(common);
  let listed: { at: number; list: Worktree[] } | undefined;
  const starting = new Map<string, Promise<number>>();

  function worktrees() {
    if (listed && Date.now() - listed.at < 3000) return listed.list;
    const out = spawnSync("git", ["--git-dir", common, "worktree", "list", "--porcelain"], { encoding: "utf8" }).stdout;
    const list = out
      .split("\n\n")
      .map((block) => ({
        dir: /^worktree (.+)$/m.exec(block)?.[1] ?? "",
        branch: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? "",
      }))
      .filter((w) => w.dir && existsSync(w.dir))
      .map((w) => ({ ...w, label: hostLabel(w.branch) || hostLabel(basename(w.dir)) }));
    listed = { at: Date.now(), list };
    return list;
  }
  const byLabel = (label: string) => worktrees().find((w) => w.label === label || hostLabel(basename(w.dir)) === label);
  const picked = () => {
    const file = join(common, "preview-pick");
    const dir = existsSync(file) ? readFileSync(file, "utf8").trim() : main;
    return worktrees().find((w) => w.dir === dir) ?? worktrees().find((w) => w.dir === main);
  };

  /** Plain localhost's and subdomains' hosts; anything else is reached from afar. */
  const local = (host: string) => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(host);
  function target(req: IncomingMessage): Worktree | undefined {
    const host = (req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
    if (host.endsWith(".localhost")) return byLabel(host.slice(0, -".localhost".length));
    if (local(host)) return picked();
    const chosen = /(?:^|;\s*)planfri-worktree=([a-z0-9-]+)/.exec(req.headers.cookie ?? "")?.[1];
    return (chosen && byLabel(chosen)) || picked();
  }

  function port(w: Worktree) {
    const running = runningDevServer(w.dir);
    if (running) return Promise.resolve(running.port);
    let start = starting.get(w.dir);
    if (!start) {
      start = startDevServer(w.dir).finally(() => starting.delete(w.dir));
      starting.set(w.dir, start);
    }
    return start;
  }

  function page(res: ServerResponse, status: number, title: string, body: string) {
    res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<body style="font:15px/1.5 system-ui,sans-serif;margin:0;padding:16px;max-width:640px;color-scheme:light dark"><h1 style="font-size:18px">${title}</h1>${body}`,
    );
  }

  function index(req: IncomingMessage, res: ServerResponse, status = 200, title = "Worktrees") {
    const host = (req.headers.host ?? "").replace(/:\d+$/, "");
    const current = target(req);
    const rows = worktrees()
      .map((w) => {
        const href = local(host) || host.endsWith(".localhost") ? `http://${w.label}.localhost:${previewPort}/` : `/__worktree/${w.label}/`;
        const on = runningDevServer(w.dir) ? " ●" : "";
        const here = w.dir === current?.dir ? " (here)" : "";
        return `<li style="margin:6px 0"><a href="${href}">${w.label}</a>${on}${here}</li>`;
      })
      .join("");
    page(res, status, title, `<ul style="padding-left:20px">${rows}</ul><p style="opacity:.6">● running. A tab on a stopped one starts it.</p>`);
  }

  function proxy(req: IncomingMessage, res: ServerResponse) {
    const url = req.url ?? "/";
    if (url === "/__router") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ router: true, version: routerVersion, pid: process.pid }));
    }
    if (url === "/__worktrees") return index(req, res);
    const choose = /^\/__worktree\/([a-z0-9-]+)(\/.*)?$/.exec(url);
    if (choose) {
      if (!byLabel(choose[1])) return index(req, res, 404, `No worktree "${choose[1]}"`);
      res.writeHead(302, { location: choose[2] ?? "/", "set-cookie": `planfri-worktree=${choose[1]}; Path=/; SameSite=Lax; Max-Age=2592000` });
      return res.end();
    }
    const w = target(req);
    if (!w) return index(req, res, 404, `No worktree "${(req.headers.host ?? "").split(".")[0]}"`);
    port(w).then(
      (p) => {
        const upstream = http.request({ host: "127.0.0.1", port: p, method: req.method, path: url, headers: req.headers }, (answer) => {
          res.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
          answer.pipe(res);
        });
        upstream.on("error", (error) => {
          if (!res.headersSent) page(res, 502, `${w.label}: no answer`, `<pre>${error.message}</pre>`);
          else res.destroy();
        });
        req.pipe(upstream);
      },
      (error: Error) => page(res, 502, `${w.label} didn't start`, `<pre>${error.message.replace(/</g, "&lt;")}</pre>`),
    );
  }

  /** Vite's hot reloading: the socket, passed through as it is. */
  function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const w = target(req);
    if (!w) return socket.destroy();
    port(w).then(
      (p) => {
        const upstream = net.connect(p, "127.0.0.1", () => {
          let raw = `${req.method} ${req.url} HTTP/1.1\r\n`;
          for (let i = 0; i < req.rawHeaders.length; i += 2) raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
          upstream.write(`${raw}\r\n`);
          if (head.length) upstream.write(head);
          upstream.pipe(socket).pipe(upstream);
        });
        upstream.on("error", () => socket.destroy());
        socket.on("error", () => upstream.destroy());
      },
      () => socket.destroy(),
    );
  }

  // After a restart of the machine, the phone's way in comes back with the router.
  if (existsSync(tailscaleHost)) startTailscaled();

  const server = http.createServer(proxy);
  server.on("upgrade", upgrade);
  server.on("error", (error: NodeJS.ErrnoException) => {
    // Another router got there first.
    if (error.code === "EADDRINUSE") process.exit(0);
    throw error;
  });
  server.listen(previewPort, "127.0.0.1", () => console.log(`Router v${routerVersion} on :${previewPort} (pid ${process.pid})`));
}

const mode = process.argv[2] ?? "pick";
if (mode === "pick") await pick();
else if (mode === "stop") stop();
else if (mode === "phone") await phone();
else if (mode === "serve") serve();
else {
  console.error(`Unknown mode "${mode}". Use no mode (pick), stop, phone or serve.`);
  process.exit(1);
}
