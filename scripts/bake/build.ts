/**
 * The baked overview in a build (vite.config.mts): copied into the client's
 * files as `assets/baked-<hash>/`, named by its content as the rest of them
 * are, so it's served for good (`immutable`) and kept by the CDN like them,
 * and kept by the server for two weeks past the deploy that replaced it
 * (server/origin-cache.ts), for pages from before it. The code built with
 * it reads it from there (app/lib/basemap.ts's `bakedBase`). The dev
 * server serves the bake as it lies, at /baked/, as it may be baked again
 * in place (server/baked.ts).
 *
 * Production's image bakes as it builds (Dockerfile). A bake depends on
 * OpenFreeMap's current tiles and on the code that bakes them, so its name
 * changes with either and stays the same otherwise: browsers and the CDN
 * keep it across deploys that change neither.
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Plugin } from "vite";
import { bakeVersion, type Manifest } from "../../app/lib/baked-tiles";

/** Where the bake lies: .dev/bake/out/ (scripts/bake.ts), or BAKED_DIR. */
export const bakeOut = (root: string) => resolve(process.env.BAKED_DIR || join(root, ".dev", "bake", "out"));

/** Whether there's a bake there (scripts/bake.ts puts each there whole), of the kind this code reads. */
export const bakedAt = (dir: string) => {
  const file = join(dir, "manifest.json");
  return existsSync(file) && (JSON.parse(readFileSync(file, "utf8")) as Manifest).version === bakeVersion;
};

/** A bake's name, from its files' paths and bytes. */
export function bakedVersion(dir: string) {
  const files = readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => statSync(join(dir, file)).isFile())
    .sort();
  const hash = createHash("sha256");
  for (const file of files) {
    const bytes = readFileSync(join(dir, file));
    hash.update(`${file}\0${bytes.length}\0`);
    hash.update(bytes);
  }
  return hash.digest("hex").slice(0, 12);
}

/**
 * The first and last column and row of tiles at each zoom, from the
 * outermost: the region's, every one of them baked, so the page can ask for
 * the map's first tiles before the manifest is in (gl-map/ahead.ts). None
 * should one be missing, which would be asked for in vain.
 */
export function bakedSpans(dir: string) {
  const { tiles } = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as Manifest;
  const spans: [x0: number, y0: number, x1: number, y1: number][] = [];
  for (const name of tiles) {
    const [z, x, y] = name.split("/").map(Number);
    const [x0, y0, x1, y1] = spans[z] ?? [x, y, x, y];
    spans[z] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  }
  const all = spans.reduce((sum, [x0, y0, x1, y1]) => sum + (x1 - x0 + 1) * (y1 - y0 + 1), 0);
  if (all === tiles.length) return spans;
  console.warn("The baked tiles have holes: the map's first ones aren't asked for ahead (gl-map/ahead.ts).");
  return [];
}

/** The build's copy of the bake, where there is one; else the build names none, and the map draws as `bakedBase` says without it. */
export function bakedBuild(root: string): Plugin {
  const dir = bakeOut(root);
  let folder: string | null = null;
  return {
    name: "planfri-baked",
    apply: "build",
    config() {
      if (!bakedAt(dir)) return;
      folder = `baked-${bakedVersion(dir)}`;
      return {
        define: {
          "process.env.NEXT_PUBLIC_BAKED_BASE": JSON.stringify(`/assets/${folder}/`),
          "process.env.NEXT_PUBLIC_BAKED_SPANS": JSON.stringify(JSON.stringify(bakedSpans(dir))),
        },
      };
    },
    writeBundle(options) {
      if (!folder || this.environment.name !== "client" || !options.dir) return;
      cpSync(dir, join(options.dir, "assets", folder), { recursive: true });
    },
  };
}
