/**
 * The dev server (server/dev.ts) for scripts: Preview's, and short-lived ones
 * for scripts/browse.ts and `research.ts --local`.
 *
 * server/dev.ts writes `.dev/lock` ({ pid, port }) while it runs.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The port Preview serves on. */
export const previewPort = 3000;

export function worktree(cwd = process.cwd()) {
  return spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" }).stdout.trim() || cwd;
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

/**
 * This worktree's dev server: the one running (Preview's), or else one of
 * its own on a free port, stopped by `stop()` or when this process exits.
 * Resolves once it serves.
 */
export async function devServer(dir: string): Promise<{ url: string; stop: () => void }> {
  const running = runningDevServer(dir);
  if (running) return { url: `http://127.0.0.1:${running.port}`, stop: () => {} };
  if (!existsSync(join(dir, "node_modules", ".bin", "vite"))) throw new Error("Install dependencies first: `bun install`.");

  refreshDevData(dir);
  const port = freePort(4100 + (createHash("sha1").update(dir).digest().readUInt16BE(0) % 900));
  mkdirSync(join(dir, ".dev"), { recursive: true });
  const log = join(dir, ".dev", "server.log");
  const out = openSync(log, "w");
  const env = { ...process.env };
  delete env.PORT;
  const child = spawn("bun", [join(dir, "server", "dev.ts"), "--port", String(port), "--hostname", "127.0.0.1"], {
    cwd: dir,
    env,
    stdio: ["ignore", out, out],
  });
  // Not keeping this process alive: it ends when its own work does, and stops the server then.
  child.unref();
  const stop = () => {
    if (child.exitCode === null) child.kill("SIGTERM");
  };
  process.on("exit", stop);

  const url = `http://127.0.0.1:${port}`;
  const until = Date.now() + 60_000;
  while (Date.now() < until && child.exitCode === null) {
    // A static file, so the check never renders a page.
    const up = await fetch(`${url}/favicon.ico`, { signal: AbortSignal.timeout(5000) })
      .then(() => true)
      .catch(() => false);
    if (up) return { url, stop };
    await Bun.sleep(50);
  }
  stop();
  throw new Error(`The dev server didn't come up; see ${log}.`);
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
