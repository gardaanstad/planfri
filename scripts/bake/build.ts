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

/** Where the bake lies: .dev/bake/out/ (scripts/bake.ts), or BAKED_DIR. */
export const bakeOut = (root: string) => resolve(process.env.BAKED_DIR || join(root, ".dev", "bake", "out"));

/** Whether there's a bake there (scripts/bake.ts puts each there whole). */
export const bakedAt = (dir: string) => existsSync(join(dir, "manifest.json"));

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
      return { define: { "process.env.NEXT_PUBLIC_BAKED_BASE": JSON.stringify(`/assets/${folder}/`) } };
    },
    writeBundle(options) {
      if (!folder || this.environment.name !== "client" || !options.dir) return;
      cpSync(dir, join(options.dir, "assets", folder), { recursive: true });
    },
  };
}
