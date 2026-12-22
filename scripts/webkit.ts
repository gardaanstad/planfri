/**
 * WebKit, the engine under every browser on an iPhone, for agents: what
 * stutters or breaks there often shows nothing in Chromium.
 *
 *   bun scripts/browse.ts / --phone --webkit     screenshots drawn by it
 *   browse({ webkit: true })                     the same page, for a script
 *   import { launchWebKit, layersOf } from "…/scripts/webkit.ts"
 *
 * It is Playwright's build of it. On Linux that wants libraries this machine
 * may lack; the first launch fetches them (seconds, 50 MB) into
 * ~/.cache/planfri with `apt-get download`, which needs no sudo, and later
 * ones start at once. `bun scripts/webkit.ts` does only that.
 *
 * Its JavaScript, DOM, layout and what it gives layers to are Safari's. Not
 * its speed (it draws in software here, a few frames to a slide), its memory,
 * nor WebGL in a worker. What an iPhone feels like, only one can say.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { type Browser, type LaunchOptions, type Page, webkit } from "@playwright/test";
import { cacheDir } from "./dev-server";

const root = join(import.meta.dir, "..");
const playwright = join(root, "node_modules", ".bin", "playwright");

/** Those Ubuntu 22.04 lacks: enough for the engine, without the media players Playwright lists too. */
const usual = [
  ...["libabsl20210324", "libaom3", "libavif13", "libdav1d5", "libenchant-2-2", "libevdev2", "libevent-2.1-7", "libflite1", "libgav1-0"],
  ...["libgraphene-1.0-0", "libgstreamer-gl1.0-0", "libgstreamer-plugins-bad1.0-0", "libgtk-4-1", "libgudev-1.0-0", "libharfbuzz-icu0"],
  ...["libhyphen0", "libmanette-0.2-0", "libsecret-1-0", "libva-drm2", "libva2", "libwebpdemux2", "libwebpmux3", "libx264-163", "libyuv0"],
];

function run(command: string[], cwd = root) {
  const { status, stdout, stderr, error } = spawnSync(command[0], command.slice(1), { cwd, encoding: "utf8" });
  return { ok: status === 0, out: stdout ?? "", all: `${stdout ?? ""}${stderr ?? ""}${error?.message ?? ""}` };
}

/** The folders of `dir` that hold libraries (Debian keeps them by architecture). */
function libraryFolders(dir: string) {
  const lib = join(dir, "usr", "lib");
  if (!existsSync(lib)) return [];
  return [lib, ...readdirSync(lib).filter((name) => name.includes("-linux-gnu")).map((name) => join(lib, name))];
}

/** Libraries the engine or those fetched for it want and don't find. */
function missing(engine: string, fetched: string) {
  const own = [join(engine, "lib"), join(engine, "sys", "lib")];
  const folders = [...own, ...libraryFolders(fetched)];
  const files = [join(engine, "bin"), ...folders]
    .filter((folder) => existsSync(folder))
    .flatMap((folder) => readdirSync(folder).filter((name) => folder.endsWith("bin") || name.includes(".so")).map((name) => join(folder, name)));
  const { stdout } = spawnSync("ldd", files, { encoding: "utf8", maxBuffer: 1e9, env: { ...process.env, LD_LIBRARY_PATH: folders.join(":") } });
  return { folders, names: [...new Set([...(stdout ?? "").matchAll(/^\s*(\S+) => not found/gm)].map((match) => match[1]))] };
}

/** Fetches `packages` and unpacks them into `to`. */
function fetch(packages: string[], to: string) {
  const debs = join(to, "debs");
  mkdirSync(debs, { recursive: true });
  // One this system's release has under another name fails them all, so each by itself then.
  if (!run(["apt-get", "download", ...packages], debs).ok) for (const name of packages) run(["apt-get", "download", name], debs);
  for (const deb of readdirSync(debs)) run(["dpkg", "-x", join(debs, deb), to]);
  rmSync(debs, { recursive: true, force: true });
}

/**
 * How to start it: Playwright's own launcher, or on Linux one of ours, which
 * finds the libraries fetched for it (its launcher looks nowhere else than
 * beside itself). Made once for each version of it.
 */
function launcher(say: (line: string) => void) {
  if (!existsSync(webkit.executablePath())) {
    say("Installing Playwright's WebKit…");
    const installed = run([playwright, "install", "webkit"]);
    if (!existsSync(webkit.executablePath())) throw new Error(`Couldn't install WebKit: ${installed.all.slice(-800)}`);
  }
  if (process.platform !== "linux") return undefined;
  const engine = join(dirname(webkit.executablePath()), "minibrowser-wpe");
  const home = join(cacheDir, basename(dirname(engine)));
  const start = join(home, "run.sh");
  if (existsSync(start)) return start;

  // Beside its place, then moved there whole: other worktrees may want it at once.
  const making = `${home}.${process.pid}`;
  mkdirSync(making, { recursive: true });
  let { names } = missing(engine, making);
  if (names.length) {
    say(`Fetching ${names.length} libraries WebKit lacks here (once, without sudo)…`);
    fetch(usual, making);
    ({ names } = missing(engine, making));
    if (names.length) {
      // Another system: all the libraries Playwright says it wants.
      const listed = run([playwright, "install-deps", "--dry-run", "webkit"]).all.match(/^\s*lib[\w.+-]+$/gm) ?? [];
      fetch(listed.map((line) => line.trim()).filter((name) => !name.endsWith("-dev") && !usual.includes(name)), making);
      ({ names } = missing(engine, making));
    }
  }
  if (names.length) {
    rmSync(making, { recursive: true, force: true });
    throw new Error(
      `WebKit still lacks ${names.join(", ")}. With sudo, \`${playwright} install-deps webkit\` installs them; \`apt-get update\` may be what's needed.`,
    );
  }
  const folders = missing(engine, making).folders.map((folder) => folder.replace(making, home));
  writeFileSync(
    join(making, "run.sh"),
    `#!/bin/sh
export WEBKIT_EXEC_PATH="${engine}/bin" WEBKIT_INJECTED_BUNDLE_PATH="${engine}/lib" WEBKIT_INSPECTOR_RESOURCES_PATH="${engine}/share"
export WEBKIT_FORCE_COMPLEX_TEXT=1 LD_LIBRARY_PATH="${folders.join(":")}"
exec "${engine}/bin/MiniBrowser" "$@"
`,
  );
  chmodSync(join(making, "run.sh"), 0o755);
  try {
    renameSync(making, home);
  } catch {
    // Another worktree's was there first.
    rmSync(making, { recursive: true, force: true });
  }
  return start;
}

export async function launchWebKit(options: LaunchOptions = {}): Promise<Browser> {
  const executablePath = launcher((line) => console.error(line));
  return webkit.launch({ ...options, executablePath });
}

type Rect = { x: number; y: number; width: number; height: number };
/** A layer WebKit draws and moves on its own. */
export type Layer = {
  id: string;
  /** Of the page, in CSS px. */
  box: Rect;
  bytes: number;
  /** How often it has been drawn. */
  paints: number;
  /** Why it has one, as WebKit names it: `animation`, `willChange`, `overlap`, `stacking` (painted after one that may be anywhere) … */
  why?: string[];
  /** The start of its element's HTML. */
  html?: string;
};
type Session = { send(method: string, params?: object): Promise<unknown> };

/** WebKit's own inspector, which Playwright talks to it by. */
function inspector(page: Page): Session {
  type Internals = { _connection?: { toImpl?(page: Page): { delegate?: { _session?: Session } } } };
  const session = (page as unknown as Internals)._connection?.toImpl?.(page)?.delegate?._session;
  if (!session) throw new Error("No way to WebKit's inspector: not a WebKit page, or Playwright's insides have changed (scripts/webkit.ts).");
  return session;
}

/**
 * The layers a WebKit page has now. Each costs memory, and time as it is made
 * and dropped, on a phone; Chromium merges most and shows nothing. `explain`
 * asks for why each is there, and whose it is, too.
 */
export async function layersOf(page: Page, { explain = false } = {}): Promise<Layer[]> {
  const session = inspector(page);
  await session.send("DOM.enable").catch(() => {});
  await session.send("LayerTree.enable");
  const { root } = (await session.send("DOM.getDocument", {})) as { root: { nodeId: number } };
  type Found = { layerId: string; nodeId: number; compositedBounds: Rect; memory: number; paintCount: number };
  const { layers } = (await session.send("LayerTree.layersForNode", { nodeId: root.nodeId })) as { layers: Found[] };
  const found: Layer[] = [];
  for (const { layerId, nodeId, compositedBounds, memory, paintCount } of layers) {
    const layer: Layer = { id: layerId, box: compositedBounds, bytes: memory, paints: paintCount };
    if (explain) {
      const reasons = await session.send("LayerTree.reasonsForCompositingLayer", { layerId }).catch(() => null);
      layer.why = Object.entries((reasons as { compositingReasons?: Record<string, boolean> } | null)?.compositingReasons ?? {}).flatMap(([why, is]) => (is ? [why] : []));
      const outer = await session.send("DOM.getOuterHTML", { nodeId }).catch(() => null);
      layer.html = (outer as { outerHTML?: string } | null)?.outerHTML?.slice(0, 200).replace(/\s+/g, " ");
    }
    found.push(layer);
  }
  return found;
}

if (import.meta.main) {
  const browser = await launchWebKit();
  console.log(`WebKit ${browser.version()} starts here.`);
  await browser.close();
}
