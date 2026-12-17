/**
 * The built server as it runs on the host, in one folder (Dockerfile,
 * docs/hosting.md): the build (dist/), the migrations, the files the
 * server reads as it runs (share images' fonts, the icon and photos), and
 * of node_modules only the packages the server's bundle leaves out
 * (vite.config.mts: those with native binaries) with what they depend on,
 * copied as installed, so the versions are the lockfile's.
 *
 * The client's text files (scripts, stylesheets, data, icons) are
 * compressed here, once, at the best levels, beside each: `x.js.br`
 * (Brotli 11) and `x.js.gz` (gzip 9). The server sends those as they are
 * (server/start.ts), so it compresses none of its own files as it runs,
 * and Cloudflare passes the Brotli on. Brotli 11 is about 10% smaller
 * than the level 6 the server would use, and took six seconds for the
 * whole build on one core (December 2026), here rather than on the host.
 *
 *   bun run build && bun scripts/release.ts <folder>
 *   cd <folder> && node dist/server/start.mjs
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

const root = resolve(import.meta.dirname, "..");
const target = resolve(process.argv[2] ?? "");
if (!process.argv[2]) {
  console.error("bun scripts/release.ts <folder>");
  process.exit(1);
}
if (!existsSync(join(root, "dist/server/start.mjs"))) {
  console.error("Build first: bun run build");
  process.exit(1);
}

/** What the bundle imports at run time (vite.config.mts, `external`). */
const external = ["sharp", "@libsql/client", "libsql", "@resvg/resvg-js"];

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });

for (const path of ["dist", "drizzle", "assets/fonts", "app/icon.svg", "public/images"])
  cpSync(join(root, path), join(target, path), {
    recursive: true,
    // Source maps stay behind: the server never reads them.
    filter: (source) => !source.endsWith(".map"),
  });

/**
 * A package's folder as Node would find it from `from`: in the nearest
 * node_modules up the tree, as Bun installed them (flat, nested where
 * versions differ).
 */
function locate(name: string, from: string): string | undefined {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) return candidate;
    if (dir === root || dir === dirname(dir)) return undefined;
  }
}

/**
 * Packages it never loads: type declarations, and the other C library's
 * builds (musl's on glibc, as the image's Debian is, and the reverse).
 */
const glibc = !!(process.report.getReport() as { header?: { glibcVersionRuntime?: string } }).header?.glibcVersionRuntime;
const unused = (folder: string) => {
  const name = folder.slice(folder.lastIndexOf("node_modules/") + "node_modules/".length);
  return name.startsWith("@types/") || name === "undici-types" || (glibc ? /musl/ : /-gnu$|linux-x64(?!.*musl)/).test(name);
};

const copied = new Set<string>();
function copyPackage(folder: string) {
  if (copied.has(folder) || unused(folder)) return;
  copied.add(folder);
  const manifest = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
  };
  cpSync(folder, join(target, folder.slice(root.length + 1)), {
    recursive: true,
    // Its own nested packages are walked below, as dependencies.
    filter: (source) => source === folder || !source.slice(folder.length).includes("/node_modules/"),
  });
  // Optional ones are the other platforms' binaries: those installed here are this platform's.
  for (const name of Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })) {
    const found = locate(name, folder);
    if (found) copyPackage(found);
  }
}
for (const name of external) {
  const found = locate(name, root);
  if (!found) throw new Error(`${name} isn't installed.`);
  copyPackage(found);
}

/** Text the server sends compressed (server/compress.ts); below 1 KB it doesn't. */
const compressible = /\.(js|mjs|css|json|svg|ico|txt|xml|html|webmanifest)$/;
const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);
const clientDir = join(target, "dist/client");
const texts = (readdirSync(clientDir, { recursive: true }) as string[])
  .filter((name) => compressible.test(name) && !name.startsWith(".vite"))
  .map((name) => join(clientDir, name))
  .filter((file) => statSync(file).size >= 1024);
let raw = 0;
let brotli = 0;
// In libuv's pool, a few at a time.
await Promise.all(
  texts.map(async (file) => {
    const body = await readFile(file);
    const [br, gz] = await Promise.all([
      brotliAsync(body, {
        params: {
          [constants.BROTLI_PARAM_QUALITY]: 11,
          [constants.BROTLI_PARAM_SIZE_HINT]: body.byteLength,
          [constants.BROTLI_PARAM_MODE]: /\.(js|mjs|css|json|svg|txt|xml|html)$/.test(file)
            ? constants.BROTLI_MODE_TEXT
            : constants.BROTLI_MODE_GENERIC,
        },
      }),
      gzipAsync(body, { level: 9 }),
    ]);
    raw += body.byteLength;
    brotli += br.byteLength;
    // Only where it saves something.
    if (br.byteLength < body.byteLength) await writeFile(`${file}.br`, br);
    if (gz.byteLength < body.byteLength) await writeFile(`${file}.gz`, gz);
  }),
);
console.log(`Compressed ${texts.length} files: ${(raw / 1e6).toFixed(1)} MB, ${(brotli / 1e6).toFixed(1)} MB as Brotli.`);

const own = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name: string; version: string };
writeFileSync(
  join(target, "package.json"),
  JSON.stringify({ name: own.name, version: own.version, private: true, scripts: { start: "node dist/server/start.mjs" } }, null, 2),
);
console.log(`Wrote ${target}: the build and ${copied.size} packages.`);
