/**
 * Bakes the overview for the map's own renderer: OpenFreeMap's tiles for
 * the overview's zooms over the region (scripts/bake/source.ts), drawn as
 * the overview's style says, into files the renderer uploads as they come
 * (app/lib/baked-tiles.ts): polygons triangulated, lines extruded, labels
 * shaped and placed for every half zoom step, colours for both tones.
 *
 *   bun scripts/bake.ts             bake into .dev/bake/out/
 *
 * Tiles are written gzipped (the renderer unzips them itself, so any static
 * host serves them as they are). The output is generated (about 9 MB in
 * 460 files): it stays out of git (.dev/). The dev server serves it at
 * /baked/ as it lies (server/baked.ts); a build carries a copy named by its
 * content (scripts/bake/build.ts), and production's image bakes as it's
 * built (Dockerfile). The same source and code bake the same bytes.
 */
import { gzipSync } from "node:zlib";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { atlasFile, bakeVersion, lettersFile, type Manifest, streetFonts, streetsFile } from "../app/lib/baked-tiles";
import { BatchTable } from "../app/components/gl-map/vector/batches";
import { type Candidate, type Placed, placeStep, shape, shapingFont } from "../app/components/gl-map/vector/labels";
import type { Norway } from "../app/components/gl-map/vector/norway";
import { letterKey, type TileGeometry, tileGeometry, writeTile } from "../app/components/gl-map/vector/tile";
import { glyphAtlas, loadGlyphs, streetLetters } from "./bake/glyphs";
import { bakeRoot, fetchSource, maxZoom, minZoom } from "./bake/source";
import type { StreetStyle } from "../app/components/gl-map/tile-worker";
import type { WrittenStyle } from "../app/components/gl-map/vector/style";
import { type CompiledLayer, compileStyle, overviewStyle, type Tone, writtenStyle } from "./bake/style";

const tones: Tone[] = ["light", "dark"];
const read = Object.fromEntries(tones.map((tone) => [tone, writtenStyle(overviewStyle(tone).layers)])) as Record<Tone, WrittenStyle>;
const styles = Object.fromEntries(tones.map((tone) => [tone, compileStyle(read[tone])])) as Record<Tone, CompiledLayer[]>;
/** The layers baked: the base map's own (not the map's road signs or project marks), text but no icons. */
const baked = styles.light.filter((layer) => layer.vector);
const batches = new BatchTable(styles);

/**
 * How finely tiles keep their shapes. A tile is drawn from its own zoom to
 * the next, up to 1024 CSS pixels across: 2048 units keeps half a pixel
 * there (the deepest, drawn larger still, keeps 4096).
 */
const extentOf = (z: number) => (z >= maxZoom ? 4096 : 2048);

// ---------------------------------------------------------------------------

const started = Date.now();
const sources = new Map<string, Uint8Array>();
const { version, tiles } = await fetchSource((tile, bytes) => sources.set(`${tile.z}/${tile.x}/${tile.y}`, bytes));
console.log(`${tiles.length} source tiles (${version})`);

// The background: its own batch, drawn first.
batches.of(baked[0], undefined);

/** What the tiles don't say of Norway (scripts/names.py). */
const norway = JSON.parse(readFileSync(join(import.meta.dir, "..", "assets", "norway.json"), "utf8")) as Norway;
const candidates: Candidate[] = [];
const geometries: TileGeometry[] = [];
for (const [index, id] of tiles.entries()) {
  const bytes = sources.get(`${id.z}/${id.x}/${id.y}`)!;
  if (!bytes.length) continue;
  geometries.push(tileGeometry(id, bytes, baked, batches, extentOf(id.z), candidates, index * 100000, norway));
}
console.log(`geometry baked in ${((Date.now() - started) / 1000).toFixed(1)} s; ${candidates.length} labels to place`);

// Letters, then shaping.
const used = new Map<string, Set<number>>();
for (const candidate of candidates) {
  const codes = used.get(candidate.stack) ?? new Set<number>();
  for (const char of candidate.text) codes.add(char.codePointAt(0)!);
  used.set(candidate.stack, codes);
}
const glyphs = await loadGlyphs(used);
const atlas = glyphAtlas(glyphs);
/** Where each letter lies in the atlas, and its number there, which the tiles know it by. */
const letters: number[] = [];
const letterNumbers = new Map<string, number>();
for (const font of atlas.positions.values())
  for (const { rect } of font.values()) {
    letterNumbers.set(letterKey(rect), letterNumbers.size);
    letters.push(rect.x, rect.y, rect.w, rect.h);
  }
const shaped = candidates.filter((candidate) =>
  shape(candidate, shapingFont(glyphs.get(candidate.stack), atlas.positions.get(candidate.stack))),
);
console.log(`${shaped.length} labels shaped; atlas ${atlas.image.width}×${atlas.image.height}`);

// Placement, step by step: each tile zoom's two half steps, the deepest's
// drawn on as it's zoomed into.
const stepsByTile = new Map<string, { zoom: number; placed: Placed[] }[]>();
for (let z = minZoom; z <= maxZoom; z++) {
  const atZoom = shaped.filter((candidate) => candidate.tileZoom === z);
  let previous = new Map<Candidate, string>();
  for (const step of [z, z + 0.5]) {
    const { placed, chosen } = placeStep(atZoom, step, previous);
    previous = chosen;
    for (const label of placed) {
      const list = stepsByTile.get(label.candidate.tile) ?? [
        { zoom: z, placed: [] },
        { zoom: z + 0.5, placed: [] },
      ];
      list[step === z ? 0 : 1].placed.push(label);
      stepsByTile.set(label.candidate.tile, list);
    }
    console.log(`  step ${step}: ${placed.length} of ${atZoom.length} labels placed`);
  }
}

// Out: beside the bake there, which it replaces once whole, so a server
// reading it, or a build copying it, never finds half of one.
const done = join(bakeRoot, "out");
const out = join(bakeRoot, "out.next");
rmSync(out, { recursive: true, force: true });
let raw = 0;
let zipped = 0;
const written: string[] = [];
for (const geometry of geometries) {
  const { z, x, y } = geometry.id;
  const key = `${z}/${x}/${y}`;
  const steps = stepsByTile.get(key) ?? [
    { zoom: z, placed: [] },
    { zoom: z + 0.5, placed: [] },
  ];
  const bytes = writeTile(geometry, steps, batches, letterNumbers);
  const file = join(out, "tiles", `${key}.pft`);
  mkdirSync(join(file, ".."), { recursive: true });
  const gzipped = gzipSync(bytes, { level: 9 });
  writeFileSync(file, gzipped);
  written.push(key);
  raw += bytes.length;
  zipped += gzipped.length;
}
await sharp(Buffer.from(atlas.image.data), { raw: { width: atlas.image.width, height: atlas.image.height, channels: 1 } })
  .webp({ lossless: true, effort: 6 })
  .toFile(join(out, atlasFile));
mkdirSync(join(out, "letters"), { recursive: true });
for (const font of streetFonts) writeFileSync(join(out, lettersFile(font)), gzipSync(await streetLetters(font), { level: 9 }));
const manifest: Manifest = {
  version: bakeVersion,
  source: version,
  minZoom,
  maxZoom,
  tiles: written,
  batches: batches.batches,
  atlas: { file: atlasFile, width: atlas.image.width, height: atlas.image.height },
  letters,
  streets: streetsFile,
};
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest));
// The street map's style, for the tile worker to make the deeper zooms'
// tiles from OpenFreeMap's as they're needed: the layers drawn there, in
// each tone, as the map makes them (map-style.ts, which the worker can't run).
const streets = {
  // Numbered anew, as each layer's place among them.
  ...Object.fromEntries(tones.map((tone) => [tone, { ...read[tone], layers: read[tone].layers.filter((layer) => layer.vector && layer.maxzoom > maxZoom + 1).map((layer, index) => ({ ...layer, index })) }])),
  norway,
} as StreetStyle;
writeFileSync(join(out, streetsFile), JSON.stringify(streets));
rmSync(done, { recursive: true, force: true });
renameSync(out, done);
console.log(
  `${written.length} tiles, ${batches.batches.length} batches: ${(raw / 1e6).toFixed(1)} MB, ${(zipped / 1e6).toFixed(1)} MB gzipped,` +
    ` in ${done}, ${((Date.now() - started) / 1000).toFixed(1)} s`,
);
