/**
 * Every worktree on one port, through a small router:
 *
 *   http://<branch>.localhost:3000   a worktree, by its branch without `t3/`
 *   http://localhost:3000            the worktree picked last (below)
 *   http://localhost:3000/__worktrees  all of them
 *
 *   bun scripts/preview.ts        pick this worktree for localhost:3000 (T3's Preview)
 *   bun scripts/preview.ts stop   stop this worktree's dev server
 *   bun scripts/preview.ts install  run the router (and Tailscale) as systemd user
 *                                 services: from boot, apart from any agent's thread
 *   bun scripts/preview.ts phone  set up the phone's way in, or say what's missing
 *   bun scripts/preview.ts serve  the router itself (the service runs it, from
 *                                 main's latest scripts at each start)
 *
 * The router starts a worktree's dev server on the first request for it (in
 * about a second) and the server stops itself after half an hour without one;
 * an open tab on it reloads when it's back. A dev server sees every request
 * as made to http://localhost:3000, its home (Host, and Origin when it's the
 * page's own), whatever address it came in on: the one address Vite's host
 * check and the app's sign-in take, in every worktree's code, old or new.
 *
 * The phone: Tailscale, run here without root (userspace networking) from
 * ~/.cache/planfri/tailscale, serves the router over HTTPS to the owner's
 * own devices only. Any host but localhost's sees the worktree chosen at
 * /__worktrees (kept in a cookie; until one is, its home page is that list),
 * or a link's: /__worktree/<branch>/<path>, as `bun run check` prints.
 *
 * Remote devices see the worktree's production build (scripts/remote-preview.ts
 * in its code, built on the first page asked for once its code has changed,
 * some 3 s): over a phone's link the dev server's few hundred modules took
 * tens of seconds. /__worktrees switches a device to the dev server (hot
 * reloading; /__remote/dev, and back with /__remote/build), which is also what
 * worktrees from before the build get; its answers to remote devices are
 * compressed and its modules' inline source maps left out.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net from "node:net";
import { basename, dirname, join } from "node:path";
import type { Duplex } from "node:stream";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import {
  cacheDir,
  commonDir,
  ensureRouter,
  hasRemotePreview,
  hostLabel,
  listeners,
  previewPort,
  routerUnit,
  routerVersion,
  runningDevServer,
  runningRemotePreview,
  servicePath,
  startDevServer,
  startRemotePreview,
  tailscaleDir,
  tailscaleHost,
  unitDir,
  warm,
  worktree,
  worktreeUrl,
} from "./dev-server";

async function pick() {
  const dir = worktree();
  writeFileSync(join(commonDir(dir), "preview-pick"), dir);
  if (!(await ensureRouter(dir))) {
    console.error(`Port ${previewPort} is held by an older worktree's Preview; stop it (Ctrl-C in its terminal), then run this again.`);
    process.exit(1);
  }
  // The router starts the server and compiles the map's page, so the first look is quick.
  await warm(dir, "/");
  console.log(`http://localhost:${previewPort} now shows this worktree, as does ${worktreeUrl(dir)}.`);
}

function stop() {
  const servers = [
    ["dev server", runningDevServer(worktree())],
    ["remote preview", runningRemotePreview(worktree())],
  ] as const;
  if (!servers.some(([, server]) => server)) return console.log("No dev server is running for this worktree.");
  for (const [name, server] of servers) {
    if (!server) continue;
    process.kill(server.pid, "SIGTERM");
    console.log(`Stopped the ${name} on port ${server.port}.`);
  }
}

// The phone's way in: Tailscale.

const tailscale = tailscaleDir;
const socket = join(tailscale, "tailscaled.sock");
const ts = (...args: string[]) => spawnSync(join(tailscale, "tailscale"), [`--socket=${socket}`, ...args], { encoding: "utf8", timeout: 20_000 });

const tailscaledUnit = "planfri-tailscaled";

/** Writes and starts the services: the router, and Tailscale once it's downloaded. */
function install() {
  const repo = dirname(commonDir(worktree()));
  const code = join(cacheDir, "router");
  const units: Record<string, string> = {
    [routerUnit]: `[Unit]
Description=Planfri's preview router: <branch>.localhost:3000 for every worktree
After=network-online.target

[Service]
Environment=PATH=${servicePath()}
Environment=PLANFRI_REPO=${repo}
# Main's latest router, fetched at each start (offline, the last one fetched).
ExecStartPre=-/bin/sh -c 'git -C "${repo}" fetch -q origin main; mkdir -p "${code}" && git -C "${repo}" archive origin/main scripts/preview.ts scripts/dev-server.ts | tar -x -C "${code}"'
ExecStart=${process.execPath} ${join(code, "scripts", "preview.ts")} serve
Restart=always
RestartSec=2

[Install]
WantedBy=default.target
`,
  };
  if (existsSync(join(tailscale, "tailscaled")))
    units[tailscaledUnit] = `[Unit]
Description=Tailscale for Planfri's preview, without root (userspace networking)
After=network-online.target

[Service]
ExecStart=${join(tailscale, "tailscaled")} --tun=userspace-networking --statedir=${join(tailscale, "state")} --socket=${socket}
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
`;
  mkdirSync(unitDir, { recursive: true });
  for (const [name, unit] of Object.entries(units)) writeFileSync(join(unitDir, `${name}.service`), unit);
  const systemctl = (...args: string[]) => spawnSync("systemctl", ["--user", ...args], { encoding: "utf8" });
  systemctl("daemon-reload");
  // A router or Tailscale started by hand before gives way to the services.
  for (const pid of [...listeners(previewPort)]) process.kill(pid, "SIGTERM");
  spawnSync("pkill", ["-f", `tailscaled --tun=userspace-networking --statedir=${join(tailscale, "state")}`]);
  for (const name of Object.keys(units)) {
    const enabled = systemctl("enable", "--now", name);
    if (enabled.status !== 0) throw new Error(`systemctl --user enable --now ${name}: ${enabled.stderr}`);
    systemctl("restart", name);
  }
  console.log(`Running as services from boot: ${Object.keys(units).join(", ")} (systemctl --user status <name>).`);
}

async function phone() {
  if (!existsSync(join(tailscale, "tailscaled"))) {
    console.log("Downloading Tailscale…");
    const { Tarballs } = (await (await fetch("https://pkgs.tailscale.com/stable/?mode=json")).json()) as { Tarballs: { amd64: string } };
    mkdirSync(tailscale, { recursive: true });
    const unpack = spawnSync("sh", ["-c", `curl -fsSL https://pkgs.tailscale.com/stable/${Tarballs.amd64} | tar -xz --strip-components=1 -C "${tailscale}"`]);
    if (unpack.status !== 0) throw new Error(`Couldn't download Tailscale: ${unpack.stderr}`);
  }
  if (ts("status", "--json").status !== 0) install();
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
type Kind = "dev" | "build";

function serve() {
  // The service runs a copy of these scripts outside the repository.
  const common = commonDir(process.env.PLANFRI_REPO || import.meta.dir);
  const main = dirname(common);
  let listed: { at: number; list: Worktree[] } | undefined;
  const starting = new Map<string, Promise<number>>();
  /** The router's own port: 3000, or another to try a router beside the service's. */
  const listenPort = Number(process.env.PLANFRI_ROUTER_PORT) || previewPort;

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

  /** A device reached from afar: the phone, over Tailscale. */
  function remote(req: IncomingMessage) {
    const host = (req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
    return !local(host) && !host.endsWith(".localhost");
  }
  /** Which of a worktree's servers answers: the build for remote devices, unless switched to the dev server or there's none. */
  function kind(req: IncomingMessage, w: Worktree): Kind {
    if (!remote(req) || !hasRemotePreview(w.dir)) return "dev";
    return /(?:^|;\s*)planfri-remote=dev/.test(req.headers.cookie ?? "") ? "dev" : "build";
  }

  function port(w: Worktree, kind: Kind) {
    const running = kind === "build" ? runningRemotePreview(w.dir) : runningDevServer(w.dir);
    if (running) return Promise.resolve(running.port);
    const key = `${kind} ${w.dir}`;
    let start = starting.get(key);
    if (!start) {
      start = (kind === "build" ? startRemotePreview(w.dir) : startDevServer(w.dir)).finally(() => starting.delete(key));
      starting.set(key, start);
    }
    return start;
  }

  /**
   * A dev server's answer to a remote device, made lighter for its link:
   * text compressed (none of it is: Vite's dev server sends it as it is,
   * and Tailscale passes it on), and modules without their inline source
   * maps, two thirds of their bytes. Kept by address and ETag, as
   * pre-bundled dependencies are megabytes. Over 150 ms and 5 Mbit/s this
   * took a project's page from 24 s to hydrate to 5.4 s. False for an answer
   * it leaves as it is.
   */
  const lightened = new Map<string, Buffer>();
  let lightenedBytes = 0;
  const compress = { br: promisify(brotliCompress), gzip: promisify(gzip) };
  function lighten(req: IncomingMessage, answer: IncomingMessage, res: ServerResponse, w: Worktree) {
    const type = answer.headers["content-type"] ?? "";
    if (req.method !== "GET" || answer.statusCode !== 200 || answer.headers["content-encoding"]) return false;
    if (!/^(text\/|application\/(javascript|json)|image\/svg)/.test(type) || type.includes("event-stream")) return false;
    const accepted = req.headers["accept-encoding"] ?? "";
    const encoding = /\bbr\b/.test(accepted) ? "br" : /\bgzip\b/.test(accepted) ? "gzip" : null;
    if (!encoding) return false;
    const chunks: Buffer[] = [];
    answer.on("data", (chunk: Buffer) => chunks.push(chunk));
    answer.on("error", () => res.destroy());
    answer.on("end", async () => {
      const etag = answer.headers.etag;
      const key = etag && `${w.dir} ${req.url} ${encoding} ${etag}`;
      let body = key ? lightened.get(key) : undefined;
      if (!body) {
        let raw = Buffer.concat(chunks);
        if (type.includes("javascript"))
          raw = Buffer.from(raw.toString("utf8").replace(/\n\/\/# sourceMappingURL=data:application\/json[^\n]*\s*$/, "\n"));
        body =
          encoding === "br"
            ? await compress.br(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 4, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } })
            : await compress.gzip(raw);
        if (key) {
          lightened.set(key, body);
          lightenedBytes += body.length;
          // The oldest go past 64 MB.
          for (const [old, kept] of lightened) {
            if (lightenedBytes <= 64 * 1024 * 1024) break;
            lightened.delete(old);
            lightenedBytes -= kept.length;
          }
        }
      }
      const headers = { ...answer.headers };
      delete headers["content-length"];
      delete headers["transfer-encoding"];
      headers["content-encoding"] = encoding;
      headers.vary = headers.vary ? `${headers.vary}, Accept-Encoding` : "Accept-Encoding";
      headers["content-length"] = String(body.length);
      res.writeHead(200, headers);
      res.end(body);
    });
    return true;
  }

  /** The request's headers as the dev server takes them: from http://localhost:3000. */
  function upstreamHeaders(req: IncomingMessage) {
    const headers = { ...req.headers, host: `localhost:${previewPort}`, "x-forwarded-host": req.headers.host };
    // The page's own origin, as it came in (http or https, a name or localhost's subdomain).
    const origin = req.headers.origin;
    if (origin && origin !== "null" && URL.canParse(origin) && new URL(origin).host === req.headers.host)
      headers.origin = `http://localhost:${previewPort}`;
    return headers;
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
    const dev = /(?:^|;\s*)planfri-remote=dev/.test(req.headers.cookie ?? "");
    const modes = remote(req)
      ? `<p>This device sees ${
          dev
            ? `the dev server (hot reloading, slow over mobile data). <a href="/__remote/build">See builds</a>`
            : `a build of the worktree, made when its code has changed (a few seconds). <a href="/__remote/dev">See the dev server</a>`
        }</p>`
      : "";
    const rows = worktrees()
      .map((w) => ({ ...w, used: lastUsed(w.dir) }))
      .sort((a, b) => b.used - a.used)
      .map((w) => {
        const href = local(host) || host.endsWith(".localhost") ? `http://${w.label}.localhost:${previewPort}/` : `/__worktree/${w.label}/`;
        const on = runningDevServer(w.dir) || runningRemotePreview(w.dir) ? " ●" : "";
        const here = w.dir === current?.dir ? " · showing" : "";
        return `<li style="margin:10px 0"><a href="${href}" style="font-size:17px">${w.label}</a>${on}<br><small style="opacity:.6">${ago(w.used)}${here}</small></li>`;
      })
      .join("");
    page(res, status, title, `${modes}<ul style="padding-left:20px;list-style:none;padding:0">${rows}</ul><p style="opacity:.6">● running; a stopped one starts in a few seconds.</p>`);
  }

  /** When a worktree was last worked in: its dev server's last start or its last commit. */
  function lastUsed(dir: string) {
    const times = [Number(spawnSync("git", ["-C", dir, "log", "-1", "--format=%ct"], { encoding: "utf8" }).stdout.trim()) * 1000 || 0];
    for (const file of [".dev/server.log", ".dev/lock"])
      try {
        times.push(statSync(join(dir, file)).mtimeMs);
      } catch {
        // Never served.
      }
    return Math.max(...times);
  }
  function ago(at: number) {
    const minutes = Math.round((Date.now() - at) / 60_000);
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
  }

  function proxy(req: IncomingMessage, res: ServerResponse) {
    const url = req.url ?? "/";
    if (url === "/__router") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ router: true, version: routerVersion, pid: process.pid }));
    }
    if (url === "/__worktrees") return index(req, res);
    // From afar (the phone), before a worktree is chosen: the list is the home page.
    const host = (req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
    if (url === "/" && !local(host) && !host.endsWith(".localhost") && !/(?:^|;\s*)planfri-worktree=/.test(req.headers.cookie ?? "")) return index(req, res);
    const mode = /^\/__remote\/(dev|build)$/.exec(url);
    if (mode) {
      const cookie = mode[1] === "dev" ? "planfri-remote=dev; Path=/; SameSite=Lax; Max-Age=2592000" : "planfri-remote=; Path=/; Max-Age=0";
      res.writeHead(302, { location: "/", "set-cookie": cookie });
      return res.end();
    }
    const choose = /^\/__worktree\/([a-z0-9-]+)(\/.*)?$/.exec(url);
    if (choose) {
      if (!byLabel(choose[1])) return index(req, res, 404, `No worktree "${choose[1]}"`);
      res.writeHead(302, { location: choose[2] ?? "/", "set-cookie": `planfri-worktree=${choose[1]}; Path=/; SameSite=Lax; Max-Age=2592000` });
      return res.end();
    }
    const w = target(req);
    if (!w) return index(req, res, 404, `No worktree "${(req.headers.host ?? "").split(".")[0]}"`);
    const serving = kind(req, w);
    const lighter = serving === "dev" && remote(req);
    port(w, serving).then(
      (p) => {
        const upstream = http.request({ host: "127.0.0.1", port: p, method: req.method, path: url, headers: upstreamHeaders(req) }, (answer) => {
          if (lighter && lighten(req, answer, res, w)) return;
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
    // A build has none (a dev page's client left open then finds the build and loads it).
    if (!w || kind(req, w) === "build") return socket.destroy();
    port(w, "dev").then(
      (p) => {
        const upstream = net.connect(p, "127.0.0.1", () => {
          let raw = `${req.method} ${req.url} HTTP/1.1\r\n`;
          for (const [name, value] of Object.entries(upstreamHeaders(req)))
            for (const one of Array.isArray(value) ? value : [value]) if (one !== undefined) raw += `${name}: ${one}\r\n`;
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

  const server = http.createServer(proxy);
  server.on("upgrade", upgrade);
  server.on("error", (error: NodeJS.ErrnoException) => {
    // Another router got there first.
    if (error.code === "EADDRINUSE") process.exit(0);
    throw error;
  });
  server.listen(listenPort, "127.0.0.1", () => console.log(`Router v${routerVersion} on :${listenPort} (pid ${process.pid})`));
}

const mode = process.argv[2] ?? "pick";
if (mode === "pick") await pick();
else if (mode === "stop") stop();
else if (mode === "phone") await phone();
else if (mode === "install") install();
else if (mode === "serve") serve();
else {
  console.error(`Unknown mode "${mode}". Use no mode (pick), stop, install, phone or serve.`);
  process.exit(1);
}
