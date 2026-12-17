/**
 * Which tests reach which source files, so a change runs only the tests
 * that reach it (`bun run test --affected`, scripts/land.ts).
 *
 *   bun scripts/spec-map.ts [--here | --ref <rev>]
 *
 * runs every spec once with one worker (tests/coverage.ts) on the latest
 * main (a copy under ~/.cache/planfri; `--here`: this checkout as it is),
 * maps the functions each test ran, in the browser and on the server, back
 * to their sources through the build's source maps, and writes the map to
 * ~/.cache/planfri/spec-map.json. Landing starts it in the background when
 * the map is over three days old.
 *
 * A change then reaches: the tests that ran its file's code; for a file no
 * test ran (new, or only constants), the tests that ran a file importing
 * it; a spec file changed, or one whose own imports changed (specs without
 * a browser; in one with, its tests that ran no app code), whole; and everything, for what coverage can't see (the test
 * setup, the build, dependencies, the schema and migrations, CSS).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { alive, cacheDir, freePort, worktree } from "./dev-server";
import { landBranch } from "./results";
import { inSlot } from "./slot";

export const mapFile = join(cacheDir, "spec-map.json");
const staleAfter = 3 * 24 * 3600_000;

type SpecMap = { commit: string; at: number; tests: string[]; sources: Record<string, number[]> };

/** Changes coverage can't see: they reach every test. */
const everything = [
  /^tests\/(support|coverage)\.ts$/,
  /^playwright\.config\.ts$/,
  /^scripts\/(test-db|seed|seed-data|migrate)\.ts$/,
  /^(package\.json|bun\.lock|tsconfig\.json|vite\.config\.mts)$/,
  /^drizzle\//,
  /^app\/lib\/db\/schema\.ts$/,
  /\.css$/,
];
/** Changes that reach no test. */
const nothing = [/\.md$/, /^docs\//, /^local-samples\//, /^\.claude\//, /^\.github\//, /^tests\/agent-reporter\.ts$/, /^public\//, /^AGENTS\.md$/];

// The static import graph, for what coverage can't attribute.

const importPattern = /(?:^|[\s;])(?:import|export)\s+(?!type\b)(?:[^"'`;]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

function sourceFiles(dir: string) {
  return spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "--", "*.ts", "*.tsx", "*.mts"], { cwd: dir, encoding: "utf8" })
    .stdout.split("\n")
    .filter((file) => file && !file.startsWith("node_modules/") && existsSync(join(dir, file)));
}

function resolveImport(dir: string, from: string, spec: string, files: Set<string>) {
  let base: string;
  if (spec.startsWith("@/")) base = spec.slice(2);
  else if (spec.startsWith(".")) base = relative(dir, resolve(dir, dirname(from), spec));
  else return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.mts`, `${base}/index.ts`, `${base}/index.tsx`])
    if (files.has(candidate)) return candidate;
  return null;
}

/** file → the local files it imports (types aside). */
export function importGraph(dir: string) {
  const list = sourceFiles(dir);
  const files = new Set(list);
  const graph = new Map<string, Set<string>>();
  for (const file of list) {
    const imports = new Set<string>();
    for (const match of readFileSync(join(dir, file), "utf8").matchAll(importPattern)) {
      const target = resolveImport(dir, file, match[1] ?? match[2], files);
      if (target) imports.add(target);
    }
    graph.set(file, imports);
  }
  return graph;
}

function closure(graph: Map<string, Set<string>>, start: string, skip: (file: string) => boolean) {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length)
    for (const next of graph.get(queue.pop()!) ?? []) {
      if (seen.has(next) || skip(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  return seen;
}

// Which tests a change reaches.

export type Affected = { all: string } | { tests: string[]; specs: number };

export function readMap(): SpecMap | null {
  try {
    return JSON.parse(readFileSync(mapFile, "utf8"));
  } catch {
    return null;
  }
}

export function mapIsStale() {
  const map = readMap();
  return !map || Date.now() - map.at > staleAfter;
}

/** The files changed on this branch: committed since it left its target, staged, unstaged and new. */
export function changedFiles(dir: string) {
  const git = (...args: string[]) => spawnSync("git", args, { cwd: dir, encoding: "utf8" }).stdout;
  const base = git("merge-base", "HEAD", `origin/${landBranch(dir)}`).trim() || "HEAD";
  return [...new Set([...git("diff", "--name-only", base).split("\n"), ...git("ls-files", "--others", "--exclude-standard").split("\n")])].filter(Boolean);
}

/** The tests the given changes reach, as Playwright's --test-list lines, or why it's all of them. */
export function affected(dir: string, changed = changedFiles(dir)): Affected {
  const map = readMap();
  if (!map) return { all: "no spec map yet (bun scripts/spec-map.ts)" };
  const wide = changed.find((file) => everything.some((pattern) => pattern.test(file)));
  if (wide) return { all: `${wide} reaches every test` };

  const graph = importGraph(dir);
  const importers = new Map<string, string[]>();
  for (const [file, imports] of graph) for (const target of imports) importers.set(target, [...(importers.get(target) ?? []), file]);

  const tests = new Set<number>();
  const wholeSpecs = new Set<string>();
  const specs = readdirSync(join(dir, "tests")).filter((file) => file.endsWith(".spec.ts")).map((file) => `tests/${file}`);
  // Spec files changed since the map was made (added tests, renamed ones) run whole.
  const sinceMap = spawnSync("git", ["diff", "--name-only", map.commit, "--", "tests/"], { cwd: dir, encoding: "utf8" }).stdout.split("\n");
  for (const file of [...changed, ...sinceMap]) if (specs.includes(file)) wholeSpecs.add(file);
  // Specs that import a changed file themselves (without a browser), past the shared support.
  const ownImports = new Map(specs.map((spec) => [spec, closure(graph, spec, (file) => file === "tests/support.ts")]));

  // A spec with tests in the map uses a browser: a change its own imports
  // reach (helpers) runs only its tests that ran no app code; one without runs whole.
  const used = new Set(Object.values(map.sources).flat());
  const ranNothing = new Map<string, number[]>();
  map.tests.forEach((line, i) => {
    const spec = line.split(" › ")[0];
    ranNothing.set(spec, [...(ranNothing.get(spec) ?? []), ...(used.has(i) ? [] : [i])]);
  });

  for (const file of changed) {
    if (nothing.some((pattern) => pattern.test(file))) continue;
    for (const [spec, reached] of ownImports) {
      if (!reached.has(file)) continue;
      if (ranNothing.has(spec)) ranNothing.get(spec)!.forEach((test) => tests.add(test));
      else wholeSpecs.add(spec);
    }
    if (map.sources[file]) {
      for (const test of map.sources[file]) tests.add(test);
      continue;
    }
    // No test ran its code: those that ran its importers', nearest first.
    const seen = new Set([file]);
    let ring = [file];
    while (ring.length) {
      const next: string[] = [];
      for (const target of ring)
        for (const importer of importers.get(target) ?? []) {
          if (seen.has(importer)) continue;
          seen.add(importer);
          if (map.sources[importer]) map.sources[importer].forEach((test) => tests.add(test));
          else next.push(importer);
        }
      ring = next;
    }
  }
  const lines = [...tests].map((i) => map.tests[i]).filter((line) => !wholeSpecs.has(line.split(" › ")[0]));
  const list = [...[...wholeSpecs].map((spec) => spec), ...lines].map((line) => line.replace(/^tests\//, ""));
  return { tests: list, specs: new Set(list.map((line) => line.split(" › ")[0])).size };
}

// Making the map.

/** Decodes a source map's mappings: per generated line, [column, source] pairs. */
function decodeMappings(mappings: string) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const lines: [number, number][][] = [];
  let source = 0;
  for (const line of mappings.split(";")) {
    const segments: [number, number][] = [];
    let column = 0;
    for (const segment of line.split(",")) {
      if (!segment) continue;
      const values: number[] = [];
      let value = 0;
      let shift = 0;
      for (const char of segment) {
        const digit = chars.indexOf(char);
        value += (digit & 31) << shift;
        if (digit & 32) shift += 5;
        else {
          values.push(value & 1 ? -(value >>> 1) : value >>> 1);
          value = 0;
          shift = 0;
        }
      }
      column += values[0];
      if (values.length > 1) {
        source += values[1];
        segments.push([column, source]);
      }
    }
    lines.push(segments);
  }
  return lines;
}

/** A generated script, read once: offset → source file. */
function sourcesOf(dir: string, scriptPath: string) {
  if (!existsSync(scriptPath) || !existsSync(`${scriptPath}.map`)) return null;
  const code = readFileSync(scriptPath, "utf8");
  const map = JSON.parse(readFileSync(`${scriptPath}.map`, "utf8")) as { sources: string[]; sourceRoot?: string; mappings: string };
  const sources = map.sources.map((source) => relative(dir, resolve(dirname(scriptPath), map.sourceRoot ?? "", source)));
  const lines = decodeMappings(map.mappings);
  const lineStarts = [0];
  for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) === 10) lineStarts.push(i + 1);
  return (offset: number) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    const segments = lines[lo] ?? [];
    const column = offset - lineStarts[lo];
    let found = segments[0];
    for (const segment of segments) if (segment[0] <= column) found = segment;
    const source = found && sources[found[1]];
    return source && !source.startsWith("node_modules/") && !source.startsWith("..") && !source.startsWith("\0") ? source : null;
  };
}

/**
 * The commit's files in a folder of their own, with dependencies of their
 * own (from Bun's cache, in about a second), so the run outlives the worktree
 * that started it.
 */
function checkout(own: string, commit: string) {
  const dir = join(cacheDir, "spec-map-checkout");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const steps = [
    ["sh", "-c", `git -C "${own}" archive "${commit}" | tar -x -C "${dir}"`],
    ["bun", "install", "--frozen-lockfile", "--silent"],
  ];
  for (const [command, ...rest] of steps) {
    const step = spawnSync(command, rest, { cwd: dir, encoding: "utf8" });
    if (step.status !== 0) throw new Error(`Couldn't set up ${dir}: ${step.stderr}`);
  }
  return dir;
}

async function build(here: boolean, ref: string | undefined, only: string[]) {
  const running = join(cacheDir, "spec-map.pid");
  if (!here && existsSync(running) && alive(Number(readFileSync(running, "utf8")))) return console.log("The spec map is being made already.");
  writeFileSync(running, String(process.pid));
  const own = worktree();
  const target = landBranch(own);
  spawnSync("git", ["fetch", "--quiet", "origin", target], { cwd: own });
  const commit = here
    ? spawnSync("git", ["rev-parse", "HEAD"], { cwd: own, encoding: "utf8" }).stdout.trim()
    : spawnSync("git", ["rev-parse", ref ?? `origin/${target}`], { cwd: own, encoding: "utf8" }).stdout.trim();
  const dir = here ? own : checkout(own, commit);
  const out = join(cacheDir, `spec-map-${process.pid}`);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const started = Date.now();
  console.log(`Mapping every test's code on ${commit.slice(0, 8)}, one test at a time; this takes a while.`);
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${join(dir, "node_modules", ".bin")}:${process.env.PATH}`, SPEC_MAP: out, SPEC_MAP_INSPECT: String(freePort(9300)) };
  delete env.TEST_PORT;
  const code = await inSlot([join(dir, "node_modules", ".bin", "playwright"), "test", ...only], { cwd: dir, env, who: "spec map" });

  const tests: string[] = [];
  const sources: Record<string, Set<number>> = {};
  const scripts = new Map<string, ReturnType<typeof sourcesOf>>();
  const scriptFor = (url: string) => {
    let path: string | null = null;
    if (url.startsWith("file://")) path = new URL(url).pathname;
    else if (/^https?:\/\/127\.0\.0\.1:\d+\//.test(url)) path = join(dir, "dist-test", "client", new URL(url).pathname);
    if (!path) return null;
    if (!scripts.has(path)) scripts.set(path, sourcesOf(dir, path));
    return scripts.get(path)!;
  };
  for (const file of readdirSync(out)) {
    for (const line of readFileSync(join(out, file), "utf8").split("\n")) {
      if (!line) continue;
      const entry = JSON.parse(line) as { file: string; test: string; client: Record<string, number[]>; server: Record<string, number[]> };
      const index = tests.push(`${entry.file} › ${entry.test}`) - 1;
      for (const [url, offsets] of [...Object.entries(entry.client), ...Object.entries(entry.server)]) {
        const lookup = scriptFor(url);
        if (!lookup) continue;
        for (const offset of offsets) {
          const source = lookup(offset);
          if (source) (sources[source] ??= new Set()).add(index);
        }
      }
    }
  }
  rmSync(out, { recursive: true, force: true });
  if (!tests.length) {
    console.log(`No test recorded anything (playwright exited ${code}); the map stays as it was.`);
    process.exit(1);
  }
  const map: SpecMap = { commit, at: Date.now(), tests, sources: Object.fromEntries(Object.entries(sources).map(([source, set]) => [source, [...set]])) };
  writeFileSync(`${mapFile}.tmp`, JSON.stringify(map));
  renameSync(`${mapFile}.tmp`, mapFile);
  const minutes = ((Date.now() - started) / 60_000).toFixed(1);
  console.log(`Mapped ${tests.length} tests to ${Object.keys(map.sources).length} source files in ${minutes} min${code ? ` (some tests failed: exit ${code})` : ""}.`);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--ref");
  const ref = at >= 0 ? args.splice(at, 2)[1] : undefined;
  // Spec files or Playwright's filters after the flags try it on a few tests (the map is theirs alone then).
  await build(args.includes("--here"), ref, args.filter((arg) => arg !== "--here"));
}
