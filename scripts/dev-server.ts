/**
 * Worktrees' dev servers (server/dev.ts) and the preview router in front of
 * them (scripts/preview.ts): http://<branch>.localhost:3000 for each worktree.
 *
 * A dev server writes `.dev/lock` ({ pid, port }) while it runs. One started
 * here runs on its worktree's own port, detached, and stops itself after
 * `idleMinutes` without a request, so it stays warm for the next look.
 * Remote devices get the worktree's preview build instead, where its code
 * has scripts/remote-preview.ts (`.dev/remote/lock`), started the same way.
 *
 * The router runs as a systemd user service (`bun scripts/preview.ts
 * install`), apart from any agent's thread, whose processes end with it; so
 * scripts have the router start dev servers (`warm`) rather than start them.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, openSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

/** The router's port, and plain localhost's: the worktree picked with `bun scripts/preview.ts`. */
export const previewPort = 3000;
/** Bumped when the router changes, so an older one running is replaced. */
export const routerVersion = 4;
export const idleMinutes = 30;
export const cacheDir = join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "planfri");
/** Tailscale, for remote devices: a phone or laptop (`bun scripts/preview.ts phone`). */
export const tailscaleDir = join(cacheDir, "tailscale");
/** Written once Tailscale serves the router: the machine's name on the tailnet. */
export const tailscaleHost = join(tailscaleDir, "host");

export function worktree(cwd = process.cwd()) {
  return spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" }).stdout.trim() || cwd;
}

/** The repository's shared .git directory, the same from every worktree. */
export function commonDir(dir: string) {
  return spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: dir, encoding: "utf8" }).stdout.trim();
}

/** A branch as a host name's label: `t3/dev-workflow-rework` → `dev-workflow-rework`. */
export function hostLabel(branch: string) {
  return branch
    .replace(/^(refs\/heads\/)?t3\//, "")
    .replace(/^refs\/heads\//, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
}

/** A worktree's own address through the router. */
export function worktreeUrl(dir: string) {
  const branch = spawnSync("git", ["branch", "--show-current"], { cwd: dir, encoding: "utf8" }).stdout.trim();
  return `http://${hostLabel(branch) || hostLabel(basename(dir))}.localhost:${previewPort}`;
}

/** A worktree's address over Tailscale (any device on the tailnet), once `bun scripts/preview.ts phone` has set it up. */
export function remoteUrl(dir: string) {
  if (!existsSync(tailscaleHost)) return null;
  return `https://${readFileSync(tailscaleHost, "utf8").trim()}/__worktree/${new URL(worktreeUrl(dir)).hostname.split(".")[0]}/`;
}

/**
 * Migrates the worktree's local.db and refills its sample data if the
 * production copy or sample files changed (a few tens of ms when nothing
 * did), and starts a background download of production when the copy is half
 * a day old.
 */
export function refreshDevData(dir: string) {
  spawnSync("bun", [join(dir, "scripts", "pull-prod.ts"), "--background"], { cwd: dir, stdio: "inherit" });
  spawnSync("bun", [join(dir, "scripts", "sample.ts"), "--if-stale"], { cwd: dir, stdio: "inherit" });
}

/** A server's lock: `{ pid, port }` while it runs. */
function runningFrom(lock: string) {
  try {
    const held = JSON.parse(readFileSync(lock, "utf8")) as { pid: number; port: number };
    return alive(held.pid) ? held : null;
  } catch {
    return null;
  }
}

/** This worktree's running dev server, from its lock. */
export function runningDevServer(dir: string) {
  return runningFrom(join(dir, ".dev", "lock"));
}

/**
 * A worktree's preview for remote devices (scripts/remote-preview.ts in its
 * own code): its production build, built when its code has changed, where
 * the dev server is too slow over a phone's link. Worktrees from before it
 * have no such script; remote devices get their dev server.
 */
export const hasRemotePreview = (dir: string) => existsSync(join(dir, "scripts", "remote-preview.ts"));
export function runningRemotePreview(dir: string) {
  return runningFrom(join(dir, ".dev", "remote", "lock"));
}

const run = (dir: string, args: string[], out: number) =>
  new Promise<void>((resolve) => spawn("bun", args, { cwd: dir, stdio: ["ignore", out, out] }).on("close", () => resolve()));

/**
 * Starts one of a worktree's servers on its own port (detached; it stops
 * itself when idle), with its data refreshed first. Resolves with the port
 * once `ready` answers there.
 */
async function startServer(dir: string, { script, log, base, ready }: { script: string; log: string; base: number; ready: string }) {
  if (!existsSync(join(dir, "node_modules", ".bin", "vite"))) throw new Error(`Install dependencies first: bun install, in ${dir}.`);
  mkdirSync(dirname(log), { recursive: true });
  const out = openSync(log, "w");
  // As refreshDevData, without holding up the router's other requests.
  await run(dir, [join(dir, "scripts", "pull-prod.ts"), "--background"], out);
  await run(dir, [join(dir, "scripts", "sample.ts"), "--if-stale"], out);
  const port = freePort(base + (createHash("sha1").update(dir).digest().readUInt16BE(0) % 900));
  const env: NodeJS.ProcessEnv = { ...process.env, PLANFRI_DEV_IDLE_MINUTES: String(idleMinutes) };
  delete env.PORT;
  const child = spawn("bun", [join(dir, script), "--port", String(port), "--hostname", "127.0.0.1"], {
    cwd: dir,
    env,
    detached: true,
    stdio: ["ignore", out, out],
  });
  child.unref();

  const until = Date.now() + 60_000;
  while (Date.now() < until && child.exitCode === null) {
    const up = await fetch(`http://127.0.0.1:${port}${ready}`, { signal: AbortSignal.timeout(5000) })
      .then(() => true)
      .catch(() => false);
    if (up) return port;
    await Bun.sleep(50);
  }
  if (child.exitCode === null) child.kill("SIGTERM");
  throw new Error(`${script} didn't come up; see ${log}.`);
}

/**
 * This worktree's dev server: the one running, or one started on its own
 * port (detached; it stops itself when idle). Resolves with its port once it
 * serves.
 */
export async function startDevServer(dir: string): Promise<number> {
  const running = runningDevServer(dir);
  if (running) return running.port;
  // A static file, so the check never renders a page.
  return startServer(dir, { script: "server/dev.ts", log: join(dir, ".dev", "server.log"), base: 4100, ready: "/favicon.ico" });
}

/** This worktree's remote preview: the one running, or one started. It builds on the first page asked of it. */
export async function startRemotePreview(dir: string): Promise<number> {
  const running = runningRemotePreview(dir);
  if (running) return running.port;
  return startServer(dir, {
    script: "scripts/remote-preview.ts",
    log: join(dir, ".dev", "remote", "preview.log"),
    base: 5100,
    ready: "/__remote-preview",
  });
}

/**
 * Has the router start this worktree's dev server, if it isn't running, and
 * fetch `path` through it (the map's page compiles on its first request).
 * Resolves with the server's port, or null without a router.
 */
export async function warm(dir: string, path = "/favicon.ico") {
  if (!(await ensureRouter(dir))) return null;
  const host = new URL(worktreeUrl(dir)).host;
  await fetch(`http://127.0.0.1:${previewPort}${path}`, { headers: { host }, signal: AbortSignal.timeout(90_000) }).catch(() => {});
  return runningDevServer(dir)?.port ?? null;
}

/** For scripts (browse.ts, research.ts --local): this worktree's dev server, started if need be. */
export async function devServer(dir: string): Promise<{ url: string; stop: () => void }> {
  const port = (await warm(dir)) ?? (await startDevServer(dir));
  return { url: `http://127.0.0.1:${port}`, stop: () => {} };
}

type RouterInfo = { router: true; version: number; pid: number };

async function routerInfo(): Promise<RouterInfo | "other" | null> {
  try {
    const response = await fetch(`http://127.0.0.1:${previewPort}/__router`, { signal: AbortSignal.timeout(2000) });
    const info = (await response.json().catch(() => null)) as RouterInfo | null;
    return info?.router ? info : "other";
  } catch {
    return listening(previewPort) ? "other" : null;
  }
}

/** The systemd user unit that keeps the router running (`bun scripts/preview.ts install`). */
export const routerUnit = "planfri-preview";
export const unitDir = join(homedir(), ".config", "systemd", "user");
const systemctl = (...args: string[]) => spawnSync("systemctl", ["--user", ...args], { encoding: "utf8" });

/**
 * Makes sure the router serves port 3000: its service, (re)started if it's
 * down or older than this worktree's scripts know, or else one started from
 * them. False when something else holds the port: an older worktree's
 * Preview, which runs its dev server there.
 */
export async function ensureRouter(dir: string) {
  const info = await routerInfo();
  if (info === "other") return false;
  if (info && info.version >= routerVersion) return true;
  const service = existsSync(join(unitDir, `${routerUnit}.service`));
  if (service) systemctl(info ? "restart" : "start", routerUnit);
  else {
    if (info) {
      process.kill(info.pid, "SIGTERM");
      for (let i = 0; i < 100 && listening(previewPort); i++) await Bun.sleep(20);
    }
    mkdirSync(cacheDir, { recursive: true });
    const out = openSync(join(cacheDir, "router.log"), "a");
    spawn("bun", [join(dir, "scripts", "preview.ts"), "serve"], { cwd: dirname(commonDir(dir)), detached: true, stdio: ["ignore", out, out] }).unref();
  }
  for (let i = 0; i < 250; i++) {
    if ((await routerInfo()) !== null) return true;
    await Bun.sleep(20);
  }
  return false;
}

/** PATH for a service: this shell's, with fnm's per-shell folders (gone once the shell is) resolved. */
export function servicePath() {
  return (process.env.PATH ?? "")
    .split(":")
    .map((entry) => {
      try {
        return entry.includes("fnm_multishells") ? realpathSync(entry) : entry;
      } catch {
        return "";
      }
    })
    .filter((entry) => entry && existsSync(entry))
    .join(":");
}

export function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The pids listening on a port (this user's). */
export function listeners(port: number) {
  const out = spawnSync("ss", ["-ltnpH", `sport = :${port}`], { encoding: "utf8" }).stdout;
  return [...new Set([...out.matchAll(/pid=(\d+)/g)].map((m) => Number(m[1])))];
}

function listening(port: number) {
  return spawnSync("ss", ["-ltnH", `sport = :${port}`], { encoding: "utf8" }).stdout.trim() !== "";
}

export function freePort(start: number) {
  for (let port = start; port < start + 200; port++) {
    if (port !== previewPort && !listening(port)) return port;
  }
  throw new Error(`No free port from ${start}.`);
}
