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
 *    that's flaky elsewhere this week, or failing on main, doesn't hold it up;
 *    nor does one that passes when run again on its own, or that fails on
 *    the target too (each tried 5 times, there and here; see triage()).
 * 4. Under the lock every landing shares (land.lock in the repository's .git,
 *    as scripts/land.sh's), catches up with whatever landed meanwhile:
 *    rebases again and, if anything did, reruns lint, typecheck and the tests
 *    reached both by this branch and by what landed, then pushes.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { worktree } from "./dev-server";
import { logicCommand } from "./logic";
import { describeRun, failures, landBranch, tally } from "./results";
import { affected, mapIsStale, remakeMap } from "./spec-map";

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

/** Lint, typecheck and the logic tests side by side, then the given specs; a failure ends the landing with its output. */
async function verify(tests: "affected" | "all" | string[], what: string) {
  const testRun = { ...describeRun(dir), run: `land-${Date.now().toString(36)}-${process.pid}` };
  const checks = [run(["bun", "run", "lint"]), run(["bun", "run", "typecheck"]), run(logicCommand())];
  const [lint, types, logic] = await Promise.all(checks);
  for (const [name, result] of [["lint", lint], ["typecheck", types], ["a logic test (tests/logic/)", logic]] as const)
    if (!result.ok) fail(`${name} failed${what}:\n${result.output}\nFix it, commit, then rerun bun run land.`);
  if (Array.isArray(tests) && !tests.length) return say(`lint, typecheck and the logic tests pass${what}; no spec to run`);

  const args = tests === "affected" ? ["--affected"] : tests === "all" ? [] : ["--test-list", writeList(tests)];
  const specs = await run(["bun", join(dir, "scripts", "test.ts"), ...args], { ...process.env, PLANFRI_RUN_ID: testRun.run });
  const summary = specs.output.split("\n").filter((line) => /^\d+ (passed|failed|flaky)|^Running|^The changes reach|^No spec reaches/.test(line));
  if (specs.ok && specs.output.includes("No spec reaches")) return say(`lint, typecheck and the logic tests pass${what}; no spec reaches the change`);
  if (specs.ok) return say(`lint, typecheck and specs pass${what}: ${summary.join("; ")}`);
  const failed = failures(testRun);
  const own = failed.filter((f) => !f.known);
  // A few failures of its own are tried again before they hold the landing up.
  const verdict = own.length && own.length <= 5 ? await triage(own) : undefined;
  if (failed.length && (!own.length || (verdict && !verdict.blocking))) {
    say(`specs${what}: ${summary.join("; ")}; the failures don't come from this branch, so they don't hold this up:`);
    for (const f of failed.filter((f) => f.known)) console.log(`  ${f.file} › ${f.test} (${f.history})`);
    for (const line of verdict?.notes ?? []) console.log(`  ${line}`);
    return;
  }
  fail(`specs failed${what}:
${specs.output}
${verdict ? `Tried again on their own:\n${verdict.notes.map((line) => `  ${line}`).join("\n")}\n` : ""}Fix it (or the spec, if the change was deliberate), commit, then rerun bun run land.`);
}

/** How many times a failed test runs again on its own, here and on the base. */
const repeats = 5;

/**
 * Tells a branch's own failures from load and from what it started on: each
 * runs again on its own, `repeats` times, and those that still fail run as
 * often on the target as this branch left it (scripts/base.ts, recorded as
 * the target's, so they count as known from then on). A failure holds the
 * landing up only if it fails on its own here and never there.
 */
async function triage(own: { file: string; test: string }[]) {
  const tests = own.map((f) => ({ key: `${f.file} › ${f.test}`, entry: `${f.file.replace(/^tests\//, "")} › ${f.test}` }));
  say(`${own.length === 1 ? "a test" : `${own.length} tests`} failed; trying ${own.length === 1 ? "it" : "them"} again on ${own.length === 1 ? "its" : "their"} own, ${repeats} times`);
  const again = async (list: typeof tests, base: boolean) => {
    const id = `land-${Date.now().toString(36)}-${process.pid}-${base ? "base" : "again"}`;
    const file = writeList(
      list.map((t) => t.entry),
      base ? "land-failures-base.txt" : "land-failures.txt",
    );
    const command = ["bun", "run", "test", "--test-list", file, "--repeat-each", String(repeats)];
    await run(base ? ["bun", join(dir, "scripts", "base.ts"), ...command] : command, { ...process.env, PLANFRI_RUN_ID: id });
    return tally(id);
  };
  const here = await again(tests, false);
  const still = tests.filter((t) => (here.get(t.key)?.failed ?? 1) > 0 || !here.get(t.key)?.runs);
  if (still.length) say(`${still.length === 1 ? "it fails" : `${still.length} fail`} on ${still.length === 1 ? "its" : "their"} own too; trying ${still.length === 1 ? "it" : "them"} on ${target} as this branch left it`);
  const there = still.length ? await again(still, true) : new Map<string, { failed: number; runs: number }>();
  let blocking = false;
  const notes = tests.map(({ key }) => {
    const h = here.get(key);
    const b = there.get(key);
    if (!h?.runs) {
      blocking = true;
      return `${key}: didn't run again`;
    }
    if (!h.failed) return `${key}: passes ${h.runs}/${h.runs} on its own: flaky under load`;
    if (b?.failed) return `${key}: fails ${b.failed}/${b.runs} on ${target} too: not this branch's doing`;
    blocking = true;
    return `${key}: fails ${h.failed}/${h.runs} on its own here, ${b ? `${b.failed}/${b.runs}` : "couldn't run"} on ${target}: this branch's`;
  });
  return { blocking, notes };
}

function writeList(tests: string[], name = "land-tests.txt") {
  mkdirSync(join(dir, ".dev"), { recursive: true });
  const file = join(dir, ".dev", name);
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
  if (mapIsStale(dir)) remakeMap(dir);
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
