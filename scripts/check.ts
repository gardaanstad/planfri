/**
 * The quick check agents run at the end of each turn, in place of specs:
 *
 *   bun run check
 *
 * 1. Lints the files changed on this branch (cached), typechecks the
 *    project (incremental) and runs the logic tests (tests/logic/), side by
 *    side.
 * 2. Lists the spec lines that mention text this branch removed or changed:
 *    labels, roles' names, `data-*` attributes. Those specs may need updating;
 *    they are not run here.
 * 3. Says so when the branch touches what moves phones' sheets, which specs
 *    can't judge (scripts/sheets.ts).
 * 4. Prints this worktree's preview address (scripts/preview.ts): the
 *    Tailscale one, or this machine's own where there is no Tailscale. Its dev
 *    server started and the map's page compiled meanwhile, so the first look
 *    is quick.
 *
 * Exits 1 if lint, typecheck or a logic test fails. The full lint, typecheck and the specs
 * a change reaches run when it lands (`bun run land`).
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ensureRouter, remoteUrl, warm, worktreeUrl } from "./dev-server";
import { logicCommand } from "./logic";
import { landBranch } from "./results";

const dir = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).stdout.trim() || process.cwd();
const git = (...args: string[]) => spawnSync("git", args, { cwd: dir, encoding: "utf8" }).stdout;

const base = git("merge-base", "HEAD", `origin/${landBranch(dir)}`).trim() || "HEAD";
const changed = [
  ...new Set([...git("diff", "--name-only", base).split("\n"), ...git("ls-files", "--others", "--exclude-standard").split("\n")]),
].filter((file) => file && existsSync(join(dir, file)));
const lintable = changed.filter((file) => /\.(m?[jt]sx?)$/.test(file));

function run(name: string, command: string[]) {
  return new Promise<{ name: string; ok: boolean; output: string }>((resolve) => {
    const child = spawn(command[0], command.slice(1), { cwd: dir });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ name, ok: code === 0, output: output.trim() }));
    // Not there to run (dependencies not installed): say so rather than wait.
    child.on("error", (error) =>
      resolve({ name, ok: false, output: `${error.message}; run \`bun install\`.` }),
    );
  });
}

// The preview, warmed while the checks run: the router, and the dev server
// with the map's page compiled, when the change is to the site.
const preview = ensureRouter(dir).then(async (routed) => {
  if (routed && changed.some((file) => /^(app|web|server|public)\//.test(file))) await warm(dir, "/");
  return routed;
});

const bin = (name: string) => join(dir, "node_modules", ".bin", name);
const results = await Promise.all([
  lintable.length
    ? run("lint", [
        bin("eslint"),
        "--cache",
        "--cache-location",
        "node_modules/.cache/eslint",
        "--cache-strategy",
        "content",
        // Threads when there are enough files to share (ESLint decides).
        "--concurrency",
        "auto",
        ...lintable,
      ])
    : Promise.resolve({ name: "lint", ok: true, output: "" }),
  // TypeScript 7, the native compiler (package.json's `typescript-7`):
  // about 1 s incremental where tsc 5 took 6–9 s. typescript-eslint still
  // runs on `typescript` (5), which has the JS API it needs.
  run("typecheck", [join(dir, "node_modules", "typescript-7", "bin", "tsc"), "--noEmit"]),
  run("logic tests", logicCommand()),
]);

for (const { name, ok, output } of results) {
  console.log(ok ? `✓ ${name}${name === "lint" ? ` (${lintable.length} changed files)` : ""}` : `✗ ${name}\n${output}\n`);
}

// Text that left the code: quoted strings, JSX text and data-* attributes on
// removed lines that no longer appear anywhere outside tests/.
const diff = git("diff", "--unified=0", base, "--", ".", ":!tests") + untrackedAsAdded();
const removed = new Set<string>();
const added = new Set<string>();
for (const line of diff.split("\n")) {
  if (line.startsWith("---") || line.startsWith("+++")) continue;
  const target = line.startsWith("-") ? removed : line.startsWith("+") ? added : null;
  if (!target) continue;
  for (const token of tokens(line.slice(1))) target.add(token);
}
// Read the files outside tests/ once and look for each token in them, rather
// than a `git grep` per token (about 20 ms each, 1–2 s on a real branch).
const candidates = [...removed].filter((token) => !added.has(token));
const sources = candidates.length
  ? git("ls-files", "--cached", "--others", "--exclude-standard", "--", ".", ":!tests")
      .split("\n")
      .filter((file) => file && existsSync(join(dir, file)))
      .map((file) => {
        try {
          return readFileSync(join(dir, file), "utf8");
        } catch {
          return "";
        }
      })
  : [];
const gone = candidates.filter((token) => !sources.some((source) => source.includes(token)));

function untrackedAsAdded() {
  return git("ls-files", "--others", "--exclude-standard")
    .split("\n")
    .filter((file) => file && !file.startsWith("tests/") && existsSync(join(dir, file)))
    .map((file) => {
      try {
        return readFileSync(join(dir, file), "utf8").split("\n").map((l) => `+${l}`).join("\n");
      } catch {
        return "";
      }
    })
    .join("\n");
}

function tokens(line: string) {
  const found: string[] = [];
  for (const match of line.matchAll(/"([^"\\\n]{3,80})"|'([^'\\\n]{3,80})'|`([^`$\\\n]{3,80})`/g)) {
    found.push(match[1] ?? match[2] ?? match[3]);
  }
  for (const match of line.matchAll(/>([^<>{}\n]*[\p{L}][^<>{}\n]*)</gu)) found.push(match[1].trim());
  for (const match of line.matchAll(/\bdata-[a-z][a-z-]*/g)) found.push(match[0]);
  // Specs look for words people read (labels start with a capital) and data-*
  // attributes; skip module paths, class lists and plain identifiers.
  return found.filter((t) => /^data-/.test(t) || (t.length >= 3 && !/^[./@]/.test(t) && /\p{Lu}|[æøåÆØÅ]/u.test(t)));
}

const specs = readdirSync(join(dir, "tests")).filter((file) => file.endsWith(".ts"));
const hits = new Map<string, string[]>();
for (const spec of specs) {
  const lines = readFileSync(join(dir, "tests", spec), "utf8").split("\n");
  lines.forEach((line, i) => {
    const token = gone.find((t) => line.includes(t));
    if (!token) return;
    const list = hits.get(spec) ?? [];
    list.push(`  tests/${spec}:${i + 1}  "${token}"  ${line.trim().slice(0, 120)}`);
    hits.set(spec, list);
  });
}

if (hits.size) {
  console.log("\nSpecs that mention text this branch removed or changed; update them if the change was deliberate:");
  for (const list of hits.values()) {
    console.log(list.slice(0, 15).join("\n"));
    if (list.length > 15) console.log(`  … and ${list.length - 15} more`);
  }
} else {
  console.log("✓ no spec mentions text this branch removed or changed");
}

if (changed.some((file) => /^app\/(components\/(drawer|phone-drawers|sheet-|edge-blur|overscroll-stretch|use-swipe-dismiss)|lib\/sheet-)/.test(file)))
  console.log("• this branch touches how phones' sheets move: `bun scripts/sheets.ts --ab` checks that, in Safari's engine too");

const remote = remoteUrl(dir);
console.log(
  (await preview)
    ? `\nPreview: ${remote || `${worktreeUrl(dir)}/`}`
    : `\nPreview: port 3000 is held by an older worktree's Preview; ${worktreeUrl(dir)} works once it stops.`,
);

process.exit(results.every((r) => r.ok) ? 0 : 1);
