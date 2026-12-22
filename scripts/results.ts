/**
 * Every worktree's spec results, in one SQLite file
 * (~/.cache/planfri/spec-results.db), written by tests/agent-reporter.ts
 * after each run. A failure is then read against the rest: flaky on other
 * branches or failing on main this week is no one branch's doing.
 *
 * Runs under Bun and Node alike (node:sqlite).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Outcome = "passed" | "failed" | "flaky" | "skipped";
export type Result = { file: string; test: string; line: number; outcome: Outcome; duration: number; retry: number; error: string };
export type Run = { run: string; worktree: string; branch: string; commit: string; base: string; main: boolean };

const week = 7 * 24 * 3600_000;
const path = join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "planfri", "spec-results.db");

let opened: DatabaseSync | undefined;
export function db() {
  if (opened) return opened;
  mkdirSync(join(path, ".."), { recursive: true });
  opened = new DatabaseSync(path);
  opened.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 10000;
    CREATE TABLE IF NOT EXISTS results (
      at INTEGER NOT NULL, run TEXT NOT NULL, worktree TEXT NOT NULL, branch TEXT NOT NULL,
      commit_sha TEXT NOT NULL, base TEXT NOT NULL, main INTEGER NOT NULL,
      file TEXT NOT NULL, test TEXT NOT NULL, line INTEGER, outcome TEXT NOT NULL,
      duration INTEGER, retry INTEGER, error TEXT
    );
    CREATE INDEX IF NOT EXISTS results_test ON results (file, test, at);
  `);
  return opened;
}

/** The branch a worktree lands on: main, or its .land-branch file's. */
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

/** What a run in `dir` tests: its commit, where it left the branch it lands on, and whether that's all it is. */
export function describeRun(dir: string): Run {
  // scripts/base.ts's copy of the commit this branch left its target at:
  // no .git, but what it runs is the target as it was, so it counts as main.
  if (process.env.PLANFRI_BASE && !process.env.SPEC_MAP) {
    const { commit, branch } = JSON.parse(process.env.PLANFRI_BASE) as { commit: string; branch: string };
    const run = process.env.PLANFRI_RUN_ID || `${Date.now().toString(36)}-${process.pid}`;
    return { run, worktree: dir, branch, commit, base: commit, main: true };
  }
  const git = (...args: string[]) => spawnSync("git", args, { cwd: dir, encoding: "utf8" }).stdout.trim();
  const commit = git("rev-parse", "HEAD");
  // Not a git checkout (spec-map.ts's copy, which runs one test at a time), or another day: nothing to compare with.
  if (!commit || process.env.SPEC_MAP || process.env.TEST_LATER) throw new Error("Not a run to record.");
  const base = git("merge-base", "HEAD", `origin/${landBranch(dir)}`) || commit;
  const clean = git("status", "--porcelain", "--untracked-files=no") === "";
  return {
    // scripts/land.ts names its runs, to read their results back.
    run: process.env.PLANFRI_RUN_ID || `${Date.now().toString(36)}-${process.pid}`,
    worktree: git("rev-parse", "--show-toplevel") || dir,
    branch: git("branch", "--show-current"),
    commit,
    base,
    main: clean && commit === base,
  };
}

export function record(run: Run, results: Result[]) {
  const d = db();
  const insert = d.prepare(
    "INSERT INTO results VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const at = Date.now();
  d.exec("BEGIN");
  try {
    for (const r of results)
      insert.run(at, run.run, run.worktree, run.branch, run.commit, run.base, run.main ? 1 : 0, r.file, r.test, r.line, r.outcome, r.duration, r.retry, r.error.slice(0, 500));
    d.prepare("DELETE FROM results WHERE at < ?").run(at - 30 * 24 * 3600_000);
    d.exec("COMMIT");
  } catch (error) {
    d.exec("ROLLBACK");
    throw error;
  }
}

/** A run's failures, each with whether it's known elsewhere (`known`). */
export function failures(run: Run) {
  const rows = db().prepare("SELECT file, test, line, error FROM results WHERE run = ? AND outcome = 'failed'").all(run.run) as {
    file: string;
    test: string;
    line: number;
    error: string;
  }[];
  return rows.map((row) => {
    const h = history(row.file, row.test, run);
    return { ...row, known: known(h), history: describeHistory(h) };
  });
}

/** How often each test failed in a run, by `file › test`: its repeats counted apart. */
export function tally(run: string) {
  const rows = db()
    .prepare("SELECT file, test, SUM(outcome = 'failed') AS failed, COUNT(*) AS runs FROM results WHERE run = ? AND outcome != 'skipped' GROUP BY file, test")
    .all(run) as { file: string; test: string; failed: number; runs: number }[];
  return new Map(rows.map((row) => [`${row.file} › ${row.test}`, { failed: Number(row.failed), runs: Number(row.runs) }]));
}

export type History = { runs: number; failed: number; flaky: number; otherBranches: number; mainRuns: number; mainFailed: number };

/** A test's week elsewhere: in runs not this one, on other branches and on the target. */
export function history(file: string, test: string, run: Run): History {
  const rows = db()
    .prepare("SELECT branch, main, outcome FROM results WHERE file = ? AND test = ? AND at > ? AND run != ? AND outcome != 'skipped'")
    .all(file, test, Date.now() - week, run.run) as { branch: string; main: number; outcome: Outcome }[];
  const bad = rows.filter((r) => r.outcome !== "passed");
  return {
    runs: rows.length,
    failed: rows.filter((r) => r.outcome === "failed").length,
    flaky: rows.filter((r) => r.outcome === "flaky").length,
    otherBranches: new Set(bad.filter((r) => r.branch !== run.branch && !r.main).map((r) => r.branch)).size,
    mainRuns: rows.filter((r) => r.main).length,
    mainFailed: rows.filter((r) => r.main && r.outcome !== "passed").length,
  };
}

/**
 * Not this branch's doing: the test failed or was flaky on two other
 * branches this week, or on the target itself.
 */
export function known(h: History) {
  return h.otherBranches >= 2 || h.mainFailed > 0;
}

export function describeHistory(h: History) {
  if (!h.runs) return "no runs elsewhere this week";
  const parts = [`this week: ${h.failed} failed and ${h.flaky} flaky in ${h.runs} runs`];
  if (h.otherBranches) parts.push(`on ${h.otherBranches} other branch${h.otherBranches > 1 ? "es" : ""}`);
  if (h.mainRuns) parts.push(`${h.mainFailed}/${h.mainRuns} not passing on main`);
  return parts.join(", ") + (known(h) ? ": known flaky or broken, not this branch's doing" : "");
}
