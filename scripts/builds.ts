/**
 * Production builds to measure: this worktree's, and by its side its base's
 * (scripts/base.ts), each served on a port of its own, for perf.ts and
 * sheets.ts. The base's build is kept for the next run.
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { bakedAt, bakeOut } from "./bake/build";
import { baseCheckout, baseCommit, dependenciesDiffer } from "./base";
import { freePort, refreshDevData, worktree } from "./dev-server";

/** The servers this run started, stopped as it ends. */
const servers: ChildProcess[] = [];

export function stopServers() {
  for (const server of servers) if (server.exitCode === null) server.kill("SIGTERM");
}

/**
 * Builds this worktree and its base (another commit with `ref`) and serves
 * both on free ports, on the worktree's local.db: `[base, branch]`; this
 * worktree alone without `base`.
 */
export async function buildsServed({ ref, base = true }: { ref?: string; base?: boolean } = {}): Promise<{ label: string; url: string }[]> {
  const dir = worktree();
  refreshDevData(dir);
  const build = (cwd: string, out: string, what: string) => {
    const started = Date.now();
    const result = spawnSync(join(dir, "node_modules", ".bin", "vite"), ["build", "--logLevel", "error"], {
      cwd,
      env: { ...process.env, BUILD_DIR: out },
      stdio: ["ignore", "inherit", "inherit"],
    });
    if (result.status !== 0) throw new Error(`Building ${what} failed.`);
    console.error(`built ${what} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  };
  const baseOut = base ? buildBase(dir, ref, build) : null;
  const branchOut = join(dir, ".dev", "ab-branch");
  build(dir, branchOut, "this branch");
  process.on("exit", stopServers);
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.on(signal, () => {
      stopServers();
      process.exit(1);
    });
  const serve = async (out: string, label: string) => {
    const port = freePort(4900);
    const log = openSync(join(dir, ".dev", `ab-${label}.log`), "w");
    // From the worktree, for its .env files; on its local.db, as the dev server.
    const server = spawn("bun", [join(out, "server", "start.mjs")], {
      cwd: dir,
      env: {
        ...process.env,
        PORT: String(port),
        HOSTNAME: "127.0.0.1",
        DATABASE_URL: `file:${join(dir, "local.db")}`,
        DATABASE_AUTH_TOKEN: "",
      },
      stdio: ["ignore", log, log],
    });
    servers.push(server);
    const url = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 300 && server.exitCode === null; i++) {
      if (await fetch(`${url}/favicon.ico`).then((r) => r.ok, () => false)) return { label, url };
      await Bun.sleep(50);
    }
    throw new Error(`The ${label} server didn't come up; see .dev/ab-${label}.log.`);
  };
  return [...(baseOut ? [await serve(baseOut, "base")] : []), await serve(branchOut, "branch")];
}

/** The base's build, made with its checkout and made again when the commit changes. */
function buildBase(dir: string, ref: string | undefined, build: (cwd: string, out: string, what: string) => void) {
  const commit = baseCommit(dir, ref || undefined);
  const checkout = baseCheckout(dir, commit);
  if (dependenciesDiffer(dir, commit))
    console.error("The base's dependencies (bun.lock) differ from this worktree's; it builds with this worktree's node_modules.");
  // Each draws an overview baked by its own code, as its renderer reads it:
  // a build without one, or with one it can't read, draws with MapLibre
  // (vite.config.mts), and the map measured would be another one. The
  // checkout has none, so it's baked there, from this worktree's source tiles.
  if (!bakedAt(bakeOut(dir))) console.error("No baked overview here (bun scripts/bake.ts): both draw the map with MapLibre alone.");
  else if (!existsSync(join(bakeOut(checkout.dir), "manifest.json"))) {
    const theirs = join(checkout.dir, ".dev", "bake");
    mkdirSync(theirs, { recursive: true });
    for (const kept of ["source", "glyphs"]) if (!existsSync(join(theirs, kept))) symlinkSync(join(dir, ".dev", "bake", kept), join(theirs, kept));
    const result = spawnSync("bun", ["scripts/bake.ts"], { cwd: checkout.dir, stdio: ["ignore", "ignore", "inherit"] });
    if (result.status !== 0) throw new Error("Baking the base's overview failed.");
    rmSync(join(checkout.dir, "dist-ab"), { recursive: true, force: true });
  }
  const baseOut = join(checkout.dir, "dist-ab");
  if (!existsSync(join(baseOut, "server", "start.mjs"))) build(checkout.dir, "dist-ab", `the base (${commit.slice(0, 8)})`);
  return baseOut;
}
