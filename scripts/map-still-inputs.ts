/**
 * What the map's still is drawn from (scripts/map-still.ts), as a hash: the
 * overview's style in both tones as the map makes it, its letters and what it knows of Norway besides (assets/), its own tiles'
 * version and MapLibre's. The still's manifest keeps the hash it was drawn
 * from; tests/logic/map-still.test.ts checks it's the map's as it is now.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { localize, overviewBase } from "../app/components/base-style";
import { palettes } from "../app/components/map-palette";
import tiles from "../app/components/basemap/tiles.json";
import maplibrePackage from "maplibre-gl/package.json";

/** Bumped when the drawing itself changes (what's left out, how it's encoded). */
const drawingVersion = 2;

export function stillInputs() {
  const hash = createHash("sha256");
  for (const tone of ["light", "dark"] as const)
    hash.update(JSON.stringify(localize(overviewBase, tone)));
  hash.update(JSON.stringify(palettes));
  const assets = join(import.meta.dir, "..", "assets");
  for (const file of readdirSync(join(assets, "letters")).sort()) hash.update(file).update(readFileSync(join(assets, "letters", file)));
  hash.update(readFileSync(join(assets, "norway.json")));
  hash.update(JSON.stringify(tiles)).update(maplibrePackage.version).update(String(drawingVersion));
  return hash.digest("hex").slice(0, 16);
}
