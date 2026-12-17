/**
 * What the map's still is drawn from (scripts/map-still.ts), as a hash: the
 * overview's style in both tones as the map makes it, its own tiles'
 * version and MapLibre's. The still's manifest keeps the hash it was drawn
 * from; tests/map-still.spec.ts checks it's the map's as it is now.
 */
import { createHash } from "node:crypto";
import { localize } from "../app/components/base-style";
import dark from "../app/components/basemap/dark.json";
import tiles from "../app/components/basemap/tiles.json";
import maplibrePackage from "maplibre-gl/package.json";

/** Bumped when the drawing itself changes (what's left out, how it's encoded). */
const drawingVersion = 2;

export function stillInputs() {
  const hash = createHash("sha256");
  for (const tone of ["light", "dark"] as const)
    hash.update(JSON.stringify(localize(dark as unknown as Parameters<typeof localize>[0], tone, [])));
  hash.update(JSON.stringify(tiles)).update(maplibrePackage.version).update(String(drawingVersion));
  return hash.digest("hex").slice(0, 16);
}
