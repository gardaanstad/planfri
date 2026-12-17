/**
 * Worktrees' dev servers (server/dev.ts) and the preview router in front of
 * them (scripts/preview.ts): http://<branch>.localhost:3000 for each worktree.
 *
 * A dev server writes `.dev/lock` ({ pid, port }) while it runs. One started
 * here runs on its worktree's own port, detached, and stops itself after
 * `idleMinutes` without a request, so it stays warm for the next look.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

/** The router's port, and plain localhost's: the worktree picked with `bun scripts/preview.ts`. */
export const previewPort = 3000;
/** Bumped when the router changes, so an older one running is replaced. */
export const routerVersion = 1;
export const idleMinutes = 30;
export const cacheDir = join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "planfri");
/** Tailscale, for the phone (`bun scripts/preview.ts phone`). */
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

/** A worktree's address on the phone, once `bun scripts/preview.ts phone` has set it up. */
export function phoneUrl(dir: string) {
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

/** This worktree's running dev server, from its lock. */
export function runningDevServer(dir: string) {
  try {
    const lock = JSON.parse(readFileSync(join(dir, ".dev", "lock"), "utf8")) as { pid: number; port: number };
    return alive(lock.pid) ? lock : null;
  } catch {
    return null;
  }
}

const run = (dir: string, args: string[], out: number) =>
  new Promise<void>((resolve) => spawn("bun", args, { cwd: dir, stdio: ["ignore", out, out] }).on("close", () => resolve()));

/**
 * This worktree's dev server: the one running, or one started on its own
 * port (detached; it stops itself when idle). Resolves with its port once it
 * serves.
 */
export async function startDevServer(dir: string): Promise<number> {
  const running = runningDevServer(dir);
  if (running) return running.port;
  if (!existsSync(join(dir, "node_modules", ".bin", "vite"))) throw new Error(`Install dependencies first: bun install, in ${dir}.`);

  mkdirSync(join(dir, ".dev"), { recursive: true });
  const log = join(dir, ".dev", "server.log");
  const out = openSync(log, "w");
  // As refreshDevData, without holding up the router's other requests.
  await run(dir, [join(dir, "scripts", "pull-prod.ts"), "--background"], out);
  await run(dir, [join(dir, "scripts", "sample.ts"), "--if-stale"], out);
  const port = freePort(4100 + (createHash("sha1").update(dir).digest().readUInt16BE(0) % 900));
  const env: NodeJS.ProcessEnv = { ...process.env, PLANFRI_DEV_IDLE_MINUTES: String(idleMinutes) };
  delete env.PORT;
  const child = spawn("bun", [join(dir, "server", "dev.ts"), "--port", String(port), "--hostname", "127.0.0.1"], {
    cwd: dir,
    env,
    detached: true,
    stdio: ["ignore", out, out],
  });
  child.unref();

  const until = Date.now() + 60_000;
  while (Date.now() < until && child.exitCode === null) {
    // A static file, so the check never renders a page.
    const up = await fetch(`http://127.0.0.1:${port}/favicon.ico`, { signal: AbortSignal.timeout(5000) })
      .then(() => true)
      .catch(() => false);
    if (up) return port;
    await Bun.sleep(50);
  }
  if (child.exitCode === null) child.kill("SIGTERM");
  throw new Error(`The dev server didn't come up; see ${log}.`);
}

/** For scripts (browse.ts, research.ts --local): this worktree's dev server, started if need be. */
export async function devServer(dir: string): Promise<{ url: string; stop: () => void }> {
  return { url: `http://127.0.0.1:${await startDevServer(dir)}`, stop: () => {} };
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

/**
 * Makes sure the router serves port 3000, started from this worktree's
 * scripts if none does (or an older one). False when something else holds
 * the port: an older worktree's Preview, which runs its dev server there.
 */
export async function ensureRouter(dir: string) {
  const info = await routerInfo();
  if (info === "other") return false;
  if (info && info.version >= routerVersion) return true;
  if (info) {
    process.kill(info.pid, "SIGTERM");
    for (let i = 0; i < 100 && listening(previewPort); i++) await Bun.sleep(20);
  }
  mkdirSync(cacheDir, { recursive: true });
  const out = openSync(join(cacheDir, "router.log"), "a");
  spawn("bun", [join(dir, "scripts", "preview.ts"), "serve"], { cwd: dirname(commonDir(dir)), detached: true, stdio: ["ignore", out, out] }).unref();
  for (let i = 0; i < 150; i++) {
    if ((await routerInfo()) !== null) return true;
    await Bun.sleep(20);
  }
  return false;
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
