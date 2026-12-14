/**
 * This branch's base, checked out apart from the worktree, to tell what the
 * branch changed from what was there before it: a spec that fails there too
 * isn't the branch's doing, and `perf.ts --ab` measures against it.
 *
 *   bun scripts/base.ts [--ref <rev>] <command…>
 *
 * Runs the command in a copy of the base commit: where this branch left the
 * branch it lands on (main, or .land-branch's), or `--ref`. For example:
 *
 *   bun scripts/base.ts bun run test tests/explorer.spec.ts -g "tooltip"
 *
 * The copy is the commit's files (`git archive`, no .git) under
 * ~/.cache/planfri/base/, one per worktree, with the worktree's node_modules
 * linked in; it's kept while the commit stays the same, so a second run
 * starts at once. It's for specs and builds: specs there get their own port,
 * database and build, as in any checkout. Nothing in the worktree changes.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { worktree } from "./dev-server";

const cacheRoot = join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "planfri", "base");

type Stamp = { commit: string; worktree: string };

const git = (dir: string, ...args: string[]) => {
  const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : "";
};

/** The branch this worktree lands on: main, or its .land-branch file's (as scripts/land.sh reads it). */
export function landBranch(dir: string) {
  const file = join(dir, ".land-branch");
  if (!existsSync(file)) return "main";
  return (
    readFileSync(file, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith("#")) ?? "main"
  );
}

/** The commit `ref` names, or where this branch left the one it lands on. */
export function baseCommit(dir: string, ref?: string) {
  if (ref) {
    const commit = git(dir, "rev-parse", "--verify", `${ref}^{commit}`);
    if (!commit) throw new Error(`No commit "${ref}".`);
    return commit;
  }
  const target = landBranch(dir);
  const commit = git(dir, "merge-base", "HEAD", `origin/${target}`) || git(dir, "merge-base", "HEAD", target);
  if (!commit) throw new Error(`No merge base with origin/${target}; pass --ref.`);
  return commit;
}

/**
 * A checkout of `commit` for the worktree at `dir`, made or brought up to
 * date: `{ dir, commit, fresh }`, `fresh` when its files were just written.
 */
export function baseCheckout(dir: string, commit: string) {
  prune();
  const id = `${basename(dir)}-${createHash("sha1").update(dir).digest("hex").slice(0, 8)}`;
  const base = join(cacheRoot, id);
  const stampFile = join(base, ".base.json");
  const stamp = existsSync(stampFile) ? (JSON.parse(readFileSync(stampFile, "utf8")) as Stamp) : null;
  if (stamp?.commit === commit) return { dir: base, commit, fresh: false };

  rmSync(base, { recursive: true, force: true });
  mkdirSync(base, { recursive: true });
  const archive = spawnSync("sh", ["-c", `git archive "${commit}" | tar -x -C "${base}"`], { cwd: dir, encoding: "utf8" });
  if (archive.status !== 0) throw new Error(`Couldn't check out ${commit}: ${archive.stderr}`);
  symlinkSync(join(dir, "node_modules"), join(base, "node_modules"));
  writeFileSync(stampFile, JSON.stringify({ commit, worktree: dir } satisfies Stamp));
  return { dir: base, commit, fresh: true };
}

/** Drops checkouts whose worktree is gone. */
function prune() {
  if (!existsSync(cacheRoot)) return;
  for (const name of readdirSync(cacheRoot)) {
    const stampFile = join(cacheRoot, name, ".base.json");
    try {
      const stamp = JSON.parse(readFileSync(stampFile, "utf8")) as Stamp;
      if (existsSync(stamp.worktree)) continue;
    } catch {
      // No stamp: a checkout interrupted while it was written.
    }
    rmSync(join(cacheRoot, name), { recursive: true, force: true });
  }
}

/** Whether the base's dependencies differ from the worktree's (they share its node_modules). */
export function dependenciesDiffer(dir: string, commit: string) {
  return spawnSync("git", ["diff", "--quiet", commit, "--", "bun.lock"], { cwd: dir }).status !== 0;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  let ref: string | undefined;
  if (args[0] === "--ref") {
    ref = args[1];
    args.splice(0, 2);
  }
  if (!args.length) {
    console.error("Usage: bun scripts/base.ts [--ref <rev>] <command…>");
    process.exit(1);
  }
  const dir = worktree();
  const commit = baseCommit(dir, ref);
  const base = baseCheckout(dir, commit);
  const subject = git(dir, "log", "-1", "--format=%h %s", commit).slice(0, 100);
  console.log(`On ${subject}${base.fresh ? "" : " (checked out before)"}, in ${base.dir}`);
  if (dependenciesDiffer(dir, commit))
    console.log("Its dependencies (bun.lock) differ from this worktree's, whose node_modules it uses.");
  // The checkout's own port: playwright.config.ts derives it from where it runs.
  const env = { ...process.env };
  delete env.TEST_PORT;
  const result = spawnSync(args[0], args.slice(1), { cwd: base.dir, env, stdio: "inherit" });
  process.exit(result.status ?? 1);
}
