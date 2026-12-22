/**
 * The build the specs run against (playwright.config.ts): the site as in
 * production, in dist-test/, with a small baked overview of its own
 * (scripts/bake.ts with BAKE_FOR_SPECS, from the tiles the repository
 * keeps), so the map draws with its own renderer in every checkout, baked
 * or not, and fetches nothing. Built only when something it's made of has
 * changed, by content: a rerun of a few tests starts some five seconds
 * sooner.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const out = join(root, process.env.BUILD_DIR || "dist-test");
const stamp = join(out, ".made-of");

/** What a build is never made of; anything else in the checkout may be. */
const apart = new Set([
  ...[".agents", ".claude", ".dev", ".git", ".github", "deploy", "docs", "drizzle", "local-samples", "node_modules", "playwright-report", "test-results", "tests"],
  ...["playwright.config.ts", "tsconfig.tsbuildinfo"],
]);
function filesOf(dir: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = dir ? `${dir}/${entry.name}` : entry.name;
    if (apart.has(path) || /^dist|\.md$|\.db(-\w+)?$/.test(path)) return [];
    return entry.isDirectory() ? filesOf(path) : entry.isFile() ? [path] : [];
  });
}
const hash = createHash("sha256");
for (const file of filesOf("").sort()) hash.update(`${file}\0`).update(readFileSync(join(root, file)));
for (const name of Object.keys(process.env).sort())
  if (/^(NEXT_PUBLIC_|PLANFRI_SOURCEMAP$|BUILD_DIR$)/.test(name)) hash.update(`${name}=${process.env[name]}\0`);
const madeOf = hash.digest("hex");

if (!existsSync(stamp) || readFileSync(stamp, "utf8") !== madeOf) {
  rmSync(stamp, { force: true });
  const run = (command: string[], env: NodeJS.ProcessEnv) => {
    const { exitCode, stdout, stderr } = Bun.spawnSync(command, { cwd: root, env: { ...process.env, ...env } });
    if (exitCode === 0) return;
    console.error(`${stdout}${stderr}`);
    process.exit(exitCode);
  };
  run(["bun", join("scripts", "bake.ts")], { BAKE_FOR_SPECS: "1" });
  run([join("node_modules", ".bin", "vite"), "build", "--logLevel", "error"], { BAKED_DIR: join(".dev", "bake-specs", "out") });
  writeFileSync(stamp, madeOf);
}
