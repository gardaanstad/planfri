/**
 * Serves this worktree on http://localhost:3000 (T3's Preview script).
 *
 *   bun scripts/preview.ts        stop whatever dev server holds port 3000 (another
 *                                 worktree's Preview), then run this worktree's there,
 *                                 in the foreground, until Ctrl-C
 *   bun scripts/preview.ts stop   stop this worktree's dev server, if it runs
 *
 * The dev server starts in about a second and compiles a page on its first
 * request, so nothing runs in the background: one Preview at a time owns
 * port 3000. Open tabs don't reload on a switch; refresh them.
 */
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { alive, listeners, previewPort, refreshDevData, runningDevServer, worktree } from "./dev-server";

const mode = process.argv[2] ?? "preview";
if (mode === "preview") await preview();
else if (mode === "stop") stop();
else {
  console.error(`Unknown mode "${mode}". Use no mode (preview) or stop.`);
  process.exit(1);
}

async function preview() {
  const dir = worktree();
  await freePreviewPort();
  refreshDevData(dir);

  const env = { ...process.env };
  delete env.PORT;
  const child = spawn("bun", [join(dir, "server", "dev.ts"), "--port", String(previewPort), "--hostname", "127.0.0.1"], {
    cwd: dir,
    env,
    stdio: "inherit",
  });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => child.kill(signal));
  const branch = spawnSync("git", ["branch", "--show-current"], { cwd: dir, encoding: "utf8" }).stdout.trim();
  console.log(`Previewing ${branch.replace(/^t3\//, "") || basename(dir)} at http://localhost:${previewPort}. Ctrl-C stops it.`);
  child.on("exit", (code) => process.exit(code ?? 0));
}

/** Stops the dev server (or old preview hub) on port 3000; refuses to touch anything else there. */
async function freePreviewPort() {
  const pids = listeners(previewPort);
  for (const pid of pids) {
    const args = commandLine(pid);
    if (!/server\/dev\.ts|scripts\/preview\.ts/.test(args)) {
      console.error(`Port ${previewPort} is taken by something else (pid ${pid}: ${args || "unknown"}). Stop it, then preview again.`);
      process.exit(1);
    }
    process.kill(pid, "SIGTERM");
  }
  if (!pids.length) return;
  // It exits in well under a second; then make sure.
  for (let i = 0; i < 50 && pids.some(alive); i++) await Bun.sleep(20);
  for (const pid of pids.filter(alive)) process.kill(pid, "SIGKILL");
  for (let i = 0; i < 50 && listeners(previewPort).length; i++) await Bun.sleep(20);
}

function commandLine(pid: number) {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ").trim();
  } catch {
    return "";
  }
}

function stop() {
  const server = runningDevServer(worktree());
  if (!server) return console.log("No dev server is running for this worktree.");
  process.kill(server.pid, "SIGTERM");
  console.log(`Stopped the dev server on port ${server.port}.`);
}
