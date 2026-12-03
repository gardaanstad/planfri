/**
 * Trims IBM Plex Sans in web/fonts/ to the weights the site uses, 400 to
 * 600: its variable files come with the whole axis (100 to 700), whose
 * extremes no page draws. Each `plex-sans-*.woff2` is cut down in place
 * with fontTools' instancer, keeping the axis between the two (so
 * `font-medium` and `font-semibold` still draw from the same file) and
 * every character.
 *
 *   bun scripts/fonts.ts
 *
 * fontTools runs from a virtualenv of its own in the temporary folder,
 * made on the first run (it needs python3). Rerunning on trimmed files
 * leaves them be. Widen `weights` (and `weight` in web/head.ts) only from
 * Google's full files: an axis cut away can't come back. See "Fonts" in
 * docs/vite-migration.md.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const weights = "400:600";
const packages = ["fonttools==4.69.1", "brotli==1.2.1"];

const venv = join(tmpdir(), "planfri-fonttools");
const python = join(venv, "bin", "python");
if (!existsSync(python)) {
  run(["python3", "-m", "venv", venv]);
  run([python, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", ...packages]);
}

function run(cmd: string[]) {
  const result = Bun.spawnSync(cmd, { stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) throw new Error(`${cmd.join(" ")} failed`);
}

const dir = join(import.meta.dir, "..", "web", "fonts");
for (const name of readdirSync(dir).filter((name) => /^plex-sans-.*\.woff2$/.test(name)).sort()) {
  const path = join(dir, name);
  // Already trimmed: instancing again would only reshuffle the bytes.
  const axis = Bun.spawnSync([
    python,
    "-I",
    "-c",
    "import sys;from fontTools.ttLib import TTFont;a=TTFont(sys.argv[1])['fvar'].axes[0];print(f'{a.minValue:g}:{a.maxValue:g}')",
    path,
  ]);
  if (axis.stdout.toString().trim() === weights) continue;
  const before = statSync(path).size;
  // -I: nothing from the working folder is imported.
  run([python, "-I", "-m", "fontTools.varLib.instancer", path, `wght=${weights}`, "-o", path, "-q"]);
  console.log(`${name}: ${(before / 1024).toFixed(1)} → ${(statSync(path).size / 1024).toFixed(1)} KB`);
}
