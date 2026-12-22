/**
 * The specs' output when no one watches a terminal (agents' shells, a log
 * file): quiet while tests pass, each failure in full as it happens, and a
 * summary at the end that fits in a `tail`. A terminal gets Playwright's
 * `list` (playwright.config.ts); `--reporter` picks another.
 *
 * - Passing tests print nothing; a progress line comes every 30 seconds, so
 *   a run in the background shows it's alive.
 * - A failure prints once it's final (after its retry): the error, the code
 *   where it failed, and the files Playwright kept (error-context.md is the
 *   page's ARIA snapshot at the failure, the screenshot what it showed).
 * - A test that failed, then passed on its retry, is flaky: listed at the
 *   end with its first error's line.
 * - Each failure says how the test fared elsewhere this week (other
 *   branches, main), from the results every run records (scripts/results.ts):
 *   one that's flaky or broken there is listed apart, not this branch's doing.
 * - Errors the pages met and reported to the server are summed up, passing
 *   tests' too.
 * - The summary ends with how to rerun what failed.
 */
import { relative } from "node:path";
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestError,
  TestResult,
} from "@playwright/test/reporter";
import { describeHistory, describeRun, history, known, record, type Result, type Run } from "../scripts/results";

const plain = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, "");

export default class AgentReporter implements Reporter {
  private total = 0;
  private done = 0;
  private passed = 0;
  private skipped = 0;
  private failed: TestCase[] = [];
  private flaky: { test: TestCase; first: string }[] = [];
  private firstErrors = new Map<TestCase, string>();
  private started = Date.now();
  private timer: ReturnType<typeof setInterval> | undefined;
  private run: Run | undefined;
  private results: Result[] = [];
  private knownFailures = new Set<TestCase>();
  private serverOutput = "";
  private pageErrors = new Map<string, { count: number; path: string }>();

  printsToStdio() {
    return true;
  }

  onBegin(config: FullConfig, suite: Suite) {
    this.total = suite.allTests().length;
    try {
      this.run = describeRun(config.rootDir);
    } catch {
      // Not in a git checkout: nothing to record against.
    }
    const retries = config.projects[0]?.retries ?? 0;
    console.log(
      `Running ${this.total} tests with ${config.workers} workers${retries ? `, a failure retried ${retries === 1 ? "once" : `${retries} times`}` : ""}.`,
    );
    this.timer = setInterval(() => this.progress(), 30_000);
    this.timer.unref?.();
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const final = result.status === "skipped" || result.status === test.expectedStatus || result.retry >= test.retries;
    if (result.status !== test.expectedStatus && result.status !== "skipped" && !this.firstErrors.has(test))
      this.firstErrors.set(test, firstLine(result.errors[0]));
    if (!final) return;
    this.done++;
    const outcome = test.outcome();
    this.results.push({
      file: relative(process.cwd(), test.location.file),
      test: this.path(test),
      line: test.location.line,
      outcome: outcome === "expected" ? "passed" : outcome === "unexpected" ? "failed" : outcome,
      duration: result.duration,
      retry: result.retry,
      error: outcome === "expected" ? "" : (this.firstErrors.get(test) ?? ""),
    });
    if (outcome === "expected") this.passed++;
    else if (outcome === "skipped") this.skipped++;
    else if (outcome === "flaky") this.flaky.push({ test, first: this.firstErrors.get(test) ?? "" });
    else if (outcome === "unexpected") {
      this.failed.push(test);
      this.printFailure(test, result);
    }
  }

  /**
   * What the build and the server print: kept for when they fail. And the
   * errors pages met and told the server (app/lib/page-errors.ts), which no
   * test may have noticed: a hydration that didn't match, say.
   */
  onStdErr(chunk: string | Buffer, test?: TestCase) {
    if (test) return;
    const text = plain(String(chunk));
    this.serverOutput = (this.serverOutput + text).slice(-4000);
    for (const [, json] of text.matchAll(/Client error (\{.*\})/g)) {
      try {
        const { kind, message, path } = JSON.parse(json) as { kind: string; message: string; path: string };
        const what = `${kind}: ${message.split("\n")[0].replace(/; visit .*/, "").slice(0, 160)}`;
        const seen = this.pageErrors.get(what) ?? { count: 0, path };
        this.pageErrors.set(what, { ...seen, count: seen.count + 1 });
      } catch {
        // Cut short.
      }
    }
  }

  onError(error: TestError) {
    console.log(`\nError outside a test:\n${indent(plain(error.stack ?? error.message ?? String(error.value)))}`);
    // The specs' server (or its build) that wouldn't start says why itself.
    if (/webServer/.test(error.message ?? "") && this.serverOutput.trim()) console.log(indent(this.serverOutput.trim()));
  }

  onEnd(result: FullResult) {
    clearInterval(this.timer);
    try {
      if (this.run && result.status !== "interrupted") record(this.run, this.results);
    } catch (error) {
      console.log(`(Couldn't record the results: ${error instanceof Error ? error.message : error})`);
    }
    const seconds = (Date.now() - this.started) / 1000;
    const time = seconds >= 90 ? `${(seconds / 60).toFixed(1)}m` : `${seconds.toFixed(1)}s`;
    console.log("");
    if (this.flaky.length) {
      console.log(`Flaky, passed on retry (mention them; look into any your branch touches):`);
      for (const { test, first } of this.flaky) console.log(`  ${this.title(test)}\n      first try: ${first}`);
    }
    const own = this.failed.filter((test) => !this.knownFailures.has(test));
    const elsewhere = this.failed.filter((test) => this.knownFailures.has(test));
    if (elsewhere.length) {
      console.log(`Failed, but flaky or broken elsewhere too (not this branch's doing; mention them):`);
      for (const test of elsewhere) console.log(`  ${this.title(test)}`);
    }
    if (own.length) {
      console.log(`Failed:`);
      for (const test of own) console.log(`  ${this.title(test)}`);
    }
    if (this.pageErrors.size) {
      console.log("Pages met errors, whether or not a test failed for them:");
      for (const [what, { count, path }] of this.pageErrors) console.log(`  ${count}× ${what} (first at ${path})`);
    }
    const counts = [
      this.failed.length && `${this.failed.length} failed`,
      this.flaky.length && `${this.flaky.length} flaky`,
      `${this.passed} passed`,
      this.skipped && `${this.skipped} skipped`,
      this.total - this.done && `${this.total - this.done} did not run`,
    ].filter(Boolean);
    console.log(`${counts.join(", ")} (${time})${result.status === "interrupted" ? ", interrupted" : result.status === "timedout" ? ", timed out" : ""}`);
    if (this.failed.length) console.log(`Rerun the failures: bun run test --last-failed`);
  }

  private progress() {
    const failed = this.failed.length ? `, ${this.failed.length} failed` : "";
    console.log(`… ${this.done}/${this.total} done${failed}`);
  }

  /** The test's titles past the root, project and file. */
  private path(test: TestCase) {
    return test.titlePath().slice(3).filter(Boolean).join(" › ");
  }

  private title(test: TestCase) {
    const file = relative(process.cwd(), test.location.file);
    const path = this.path(test);
    const repeat = test.repeatEachIndex ? ` (repeat ${test.repeatEachIndex})` : "";
    return `${file}:${test.location.line} › ${path}${repeat}`;
  }

  private printFailure(test: TestCase, result: TestResult) {
    const lines = [`\n✘ ${this.title(test)}${result.retry ? ` (also on retry ${result.retry})` : ""}`];
    if (result.status === "timedOut") lines.push(`  Timed out after ${(result.duration / 1000).toFixed(0)} s.`);
    for (const error of result.errors) {
      const message = plain(error.message ?? String(error.value ?? ""))
        .split("\n")
        // Playwright's call log repeats the locator's retries; its head says enough.
        .slice(0, 24)
        .join("\n");
      lines.push(indent(message));
      if (error.snippet) lines.push(indent(plain(error.snippet)));
      if (error.location) lines.push(`    at ${relative(process.cwd(), error.location.file)}:${error.location.line}:${error.location.column}`);
    }
    for (const attachment of result.attachments) {
      if (!attachment.path) continue;
      if (attachment.name === "error-context" || attachment.name === "screenshot" || attachment.name === "trace")
        lines.push(`  ${attachment.name}: ${relative(process.cwd(), attachment.path)}`);
    }
    for (const [name, chunks] of [["stdout", result.stdout], ["stderr", result.stderr]] as const) {
      const text = chunks.map((chunk) => plain(String(chunk))).join("").trim().split("\n").slice(-20).join("\n");
      if (text) lines.push(`  ${name} (last lines):\n${indent(text, 4)}`);
    }
    if (this.run) {
      try {
        const h = history(relative(process.cwd(), test.location.file), this.path(test), this.run);
        if (known(h)) this.knownFailures.add(test);
        lines.push(`  Elsewhere ${describeHistory(h)}.`);
      } catch {
        // The shared results can't be read: say nothing about them.
      }
    }
    console.log(lines.join("\n"));
  }
}

function firstLine(error: TestError | undefined) {
  if (!error) return "";
  const message = plain(error.message ?? String(error.value ?? ""));
  const where = error.location ? ` (line ${error.location.line})` : "";
  return (message.split("\n").find((line) => line.trim()) ?? "").trim().slice(0, 160) + where;
}

function indent(text: string, by = 2) {
  const pad = " ".repeat(by);
  return text
    .split("\n")
    .map((line) => (line ? pad + line : line))
    .join("\n");
}
