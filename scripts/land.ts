/**
 * Lands this branch on its target (main, or the branch a .land-branch file
 * names): commits, rebases, checks, and pushes, one worktree at a time.
 *
 *   bun run land ["commit message"]
 *
 * Run it in the background; it ends when the branch has landed (exit 0) or
 * when it needs you (exit 1, with what to do).
 *
 * 1. With a message, commits everything first.
 * 2. Rebases on the target. A conflict stops it, with the files.
 * 3. Lint, typecheck and the tests the branch's changes reach (`bun run test
 *    --affected`), in parallel with other worktrees' landings. A failing test
 *    that's flaky elsewhere this week, or failing on main, doesn't hold it up.
 * 4. Under the lock every landing shares (land.lock in the repository's .git,
 *    as scripts/land.sh's), catches up with whatever landed meanwhile:
 *    rebases again and, if anything did, reruns lint, typecheck and the tests
 *    reached both by this branch and by what landed, then pushes.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { worktree } from "./dev-server";
import { describeRun, failures, landBranch } from "./results";
import { affected, mapIsStale } from "./spec-map";

const dir = worktree();
const args = process.argv.slice(2);
const option = (name: string) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : undefined);
const target = option("--to") ?? landBranch(dir);
/** Set when this runs again under the lock: the target commit the branch was checked on. */
const lockedAt = option("--locked");
const message = args.find((arg) => !arg.startsWith("--"));

const say = (text: string) => console.log(`land: ${text}`);
function fail(text: string): never {
  console.log(`land: ${text}`);
  process.exit(1);
}
const git = (...args: string[]) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
const out = (...args: string[]) => git(...args).stdout.trim();
const rebasing = () => existsSync(out("rev-parse", "--git-path", "rebase-merge")) || existsSync(out("rev-parse", "--git-path", "rebase-apply"));

/** Runs a command; resolves with whether it passed and what it printed. */
function run(command: string[], env: NodeJS.ProcessEnv = process.env) {
  return new Promise<{ ok: boolean; output: string }>((resolve) => {
    const child = spawn(command[0], command.slice(1), { cwd: dir, env });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ ok: code === 0, output: output.trim() }));
  });
}

/** Rebases on origin/<target>; conflicts rerere knows are replayed, new ones stop it. */
function rebase() {
  if (git("rebase", "--quiet", `origin/${target}`).status === 0) return;
  while (rebasing()) {
    const conflicts = out("diff", "--name-only", "--diff-filter=U");
    if (conflicts)
      fail(`conflict with origin/${target} in:
${conflicts.replace(/^/gm, "  ")}
Resolve them, git add them, run GIT_EDITOR=true git rebase --continue, then rerun bun run land.`);
    if (spawnSync("git", ["rebase", "--continue"], { cwd: dir, env: { ...process.env, GIT_EDITOR: "true" } }).status !== 0 && rebasing() && !out("diff", "--name-only", "--diff-filter=U"))
      fail("the rebase stopped without conflicts; see git status, fix it, then rerun bun run land.");
  }
}

/** Lint and typecheck side by side, and the given tests; a failure ends the landing with its output. */
async function verify(tests: "affected" | "all" | string[], what: string) {
  const testRun = { ...describeRun(dir), run: `land-${Date.now().toString(36)}-${process.pid}` };
  const checks = [run(["bun", "run", "lint"]), run(["bun", "run", "typecheck"])];
  const [lint, types] = await Promise.all(checks);
  for (const [name, result] of [["lint", lint], ["typecheck", types]] as const)
    if (!result.ok) fail(`${name} failed${what}:\n${result.output}\nFix it, commit, then rerun bun run land.`);
  if (Array.isArray(tests) && !tests.length) return say(`lint and typecheck pass${what}; no test to run`);

  const args = tests === "affected" ? ["--affected"] : tests === "all" ? [] : ["--test-list", writeList(tests)];
  const specs = await run(["bun", join(dir, "scripts", "test.ts"), ...args], { ...process.env, PLANFRI_RUN_ID: testRun.run });
  const summary = specs.output.split("\n").filter((line) => /^\d+ (passed|failed|flaky)|^Running|^The changes reach|^No test reaches/.test(line));
  if (specs.ok && specs.output.includes("No test reaches")) return say(`lint and typecheck pass${what}; no test reaches the change`);
  if (specs.ok) return say(`lint, typecheck and specs pass${what}: ${summary.join("; ")}`);
  const failed = failures(testRun);
  const own = failed.filter((f) => !f.known);
  if (failed.length && !own.length) {
    say(`specs${what}: ${summary.join("; ")}; the failures are flaky or broken elsewhere too, so they don't hold this up:`);
    for (const f of failed) console.log(`  ${f.file} › ${f.test} (${f.history})`);
    return;
  }
  fail(`specs failed${what}:\n${specs.output}\nFix it (or the spec, if the change was deliberate), commit, then rerun bun run land.`);
}

function writeList(tests: string[]) {
  mkdirSync(join(dir, ".dev"), { recursive: true });
  const file = join(dir, ".dev", "land-tests.txt");
  writeFileSync(file, `${tests.join("\n")}\n`);
  return file;
}

/** The tests both sets of changes reach: where this branch and what landed meanwhile could meet. */
function overlap(ours: string[], theirs: string[]): string[] | "all" {
  const a = affected(dir, ours);
  const b = affected(dir, theirs);
  if ("all" in a && "all" in b) return "all";
  if ("all" in a) return "tests" in b ? b.tests : [];
  if ("all" in b) return a.tests;
  const files = (list: string[]) => new Set(list.filter((line) => !line.includes(" › ")));
  const [wholeA, wholeB] = [files(a.tests), files(b.tests)];
  const inA = (line: string) => a.tests.includes(line) || wholeA.has(line.split(" › ")[0]);
  const inB = (line: string) => b.tests.includes(line) || wholeB.has(line.split(" › ")[0]);
  return [...new Set([...a.tests.filter(inB), ...b.tests.filter(inA)])];
}

if (lockedAt) await underLock(lockedAt);
else await prepare();

async function prepare() {
  // 1. Commit.
  const branch = out("symbolic-ref", "--short", "-q", "HEAD") || fail("detached HEAD; check out your branch first.");
  if (rebasing()) fail("a rebase is in progress; finish it (GIT_EDITOR=true git rebase --continue), then rerun.");
  if (out("status", "--porcelain")) {
    if (!message) fail('uncommitted changes; commit them, or pass the message: bun run land "…".');
    git("add", "-A");
    const commit = git("commit", "--quiet", "-m", message);
    if (commit.status !== 0) fail(`git commit failed:\n${commit.stdout}${commit.stderr}`);
  }
  for (const key of ["rerere.enabled", "rerere.autoupdate"]) if (out("config", "--get", key) !== "true") git("config", key, "true");

  // 2. Rebase, without the lock, so conflicts are resolved while others land.
  git("fetch", "--quiet", "origin", target);
  rebase();
  if (out("rev-parse", "HEAD") === out("rev-parse", `origin/${target}`)) {
    say(`nothing to land; ${branch} is already in ${target}.`);
    process.exit(0);
  }

  // 3. Check, side by side with other worktrees' landings.
  const tested = out("rev-parse", `origin/${target}`);
  await verify("affected", "");

  // 4. Then this again, under the lock.
  const lock = join(out("rev-parse", "--path-format=absolute", "--git-common-dir"), "land.lock");
  if (spawnSync("flock", ["-n", lock, "true"]).status !== 0) say("another worktree is landing; waiting for it");
  const locked = spawnSync("flock", ["-w", "3600", lock, "bun", join(dir, "scripts", "land.ts"), "--to", target, "--locked", tested], { cwd: dir, stdio: "inherit" });
  process.exit(locked.status ?? 1);
}

async function underLock(tested: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    git("fetch", "--quiet", "origin", target);
    const now = out("rev-parse", `origin/${target}`);
    if (now !== tested) {
      // What landed meanwhile, and what this branch changes: recheck where they meet.
      const theirs = out("diff", "--name-only", tested, now).split("\n").filter(Boolean);
      const ours = out("diff", "--name-only", tested, "HEAD").split("\n").filter(Boolean);
      rebase();
      say(`${target} moved (${theirs.length} files); checking again where it meets this branch`);
      await verify(overlap(ours, theirs), ` after catching up with ${target}`);
      tested = now;
    }
    if (git("push", "--quiet", "origin", `HEAD:${target}`).status === 0) {
      say(`landed on ${target} at ${out("rev-parse", "--short", "HEAD")}`);
      afterLanding();
      process.exit(0);
    }
    say(`push rejected (${target} moved outside a landing); trying again`);
  }
  fail("push rejected 3 times; run git fetch and git status, then rerun bun run land.");
}

/** Moves the local target branch up to what landed, and keeps the spec map fresh. */
function afterLanding() {
  syncLocalTarget();
  if (!mapIsStale()) return;
  spawn("bun", [join(dir, "scripts", "spec-map.ts")], { cwd: dir, detached: true, stdio: "ignore" }).unref();
}

/**
 * Fast-forwards the local target branch to the landed commit: in the checkout
 * that has it out (its files too, left alone if they'd be overwritten), else
 * just the ref. Never when the local branch has commits of its own.
 */
function syncLocalTarget() {
  const ref = `refs/heads/${target}`;
  const local = out("rev-parse", "--verify", "--quiet", ref);
  if (local && git("merge-base", "--is-ancestor", local, "HEAD").status !== 0) return;
  const checkout = out("worktree", "list", "--porcelain")
    .split("\n\n")
    .find((entry) => entry.includes(`\nbranch ${ref}`))
    ?.match(/^worktree (.+)$/m)?.[1];
  if (!checkout) git("update-ref", ref, "HEAD", ...(local ? [local] : []));
  else if (spawnSync("git", ["merge", "--ff-only", "--quiet", out("rev-parse", "HEAD")], { cwd: checkout }).status !== 0)
    say(`couldn't fast-forward ${target} in ${checkout}; it has local changes`);
}
