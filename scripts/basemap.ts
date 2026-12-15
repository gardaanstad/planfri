/**
 * The base map's own copies, read by the map from this site rather than
 * from OpenFreeMap as it starts:
 *
 * - The overview's and the street map's styles (OpenFreeMap's Dark and
 *   Liberty) in app/components/basemap/: the overview's comes with the
 *   map's code, so the map is made with its whole style and asks for tiles
 *   at once, rather than after reading the style and then its tile index;
 *   the street map's loads as it's chosen.
 * - The tiles of the zooms Norway is seen whole at (2 to 5 in MapLibre's
 *   zooms), around the Nordic countries, in public/basemap/<version>/.
 *   OpenFreeMap's carry every place's name in some seventy languages: a
 *   phone's view of all of Norway was 2 MB of tiles, nearly all of it
 *   names no one reads here. These keep the names the map draws (`name`,
 *   `name:no`, `name:latin`) and everything else as it was, a sixth of the
 *   size. Their places are only those in the tile itself: OpenFreeMap's
 *   low zooms carry the whole world's in every tile, which MapLibre leaves
 *   out as it places labels, but only after reading them, setting their
 *   names and fetching the letters they're written in. Gzipped, read
 *   through the map's `basemap://` protocol (map-style.ts).
 * - The letters those tiles' labels are written in, in fonts/ beside them:
 *   OpenFreeMap's fonts come 256 letters to a file, and the map's first
 *   view needed six of them (277 kB) for about 130 letters. Its labels
 *   from these tiles take their letters from here (map-style.ts's
 *   `ownLetters`); any other label from OpenFreeMap's fonts as before.
 *
 *   bun scripts/basemap.ts [--styles] [--tiles]
 *
 * With neither flag, both. Tiles and their letters go to a folder named
 * for OpenFreeMap's current version, and app/components/basemap/tiles.json
 * says which, and which fonts and ranges of letters are there; the old
 * folder is removed. The map reads any tile outside these from
 * OpenFreeMap, so they can be refreshed whenever, or never.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const root = join(import.meta.dir, "..");
const styleDir = join(root, "app", "components", "basemap");
const tileRoot = join(root, "public", "basemap");
const openFreeMap = "https://tiles.openfreemap.org";

const args = process.argv.slice(2);
const both = !args.includes("--styles") && !args.includes("--tiles");

async function json<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return (await response.json()) as T;
}

type Style = { sources: Record<string, unknown>; layers: { source?: string }[] } & Record<string, unknown>;

if (both || args.includes("--styles")) {
  mkdirSync(styleDir, { recursive: true });
  for (const name of ["dark", "liberty"]) {
    const style = await json<Style>(`${openFreeMap}/styles/${name}`);
    // Sources no layer draws (Dark names Liberty's relief and never uses it).
    const used = new Set(style.layers.map((layer) => layer.source));
    style.sources = Object.fromEntries(Object.entries(style.sources).filter(([id]) => used.has(id)));
    writeFileSync(join(styleDir, `${name}.json`), `${JSON.stringify(style)}\n`);
    console.log(`app/components/basemap/${name}.json`);
  }
}

// ---------------------------------------------------------------------------
// Tiles.

/**
 * The tiles kept, by zoom: columns and rows from first to last. All of
 * Norway's whole views are in these: a phone's at zoom 3, a desktop's at
 * 4 or 5, with Sweden, Finland, Denmark and the sea around.
 */
const tileRanges: Record<number, [x0: number, x1: number, y0: number, y1: number]> = {
  2: [1, 2, 0, 1],
  3: [3, 5, 1, 3],
  4: [6, 10, 2, 5],
  5: [13, 21, 5, 10],
};

/** Names the map draws; any other `name:*` or `name_*` goes. */
const keptName = (key: string) => !/^name[:_]/.test(key) || key === "name:no" || key === "name:latin";
/** Layers neither style draws. */
const unusedLayers = new Set(["mountain_peak", "housenumber"]);

/** Protocol buffers' wire types. */
const Varint = 0;
const Fixed64 = 1;
const Bytes = 2;
const Fixed32 = 5;
type Field = { tag: number; type: number; start: number; end: number; value: number };
/** A message's fields as they stand, values and byte ranges unread. */
function fieldsOf(bytes: Uint8Array) {
  const pbf = new Pbf(bytes);
  const fields: Field[] = [];
  while (pbf.pos < pbf.length) {
    const key = pbf.readVarint();
    const tag = key >> 3;
    const type = key & 7;
    let value = 0;
    let start = pbf.pos;
    if (type === Varint) value = pbf.readVarint();
    else if (type === Bytes) {
      const length = pbf.readVarint();
      start = pbf.pos;
      pbf.pos += length;
    } else if (type === Fixed32) pbf.pos += 4;
    else if (type === Fixed64) pbf.pos += 8;
    else throw new Error(`Unknown wire type ${type}`);
    fields.push({ tag, type, start, end: pbf.pos, value });
  }
  return fields;
}
function writeField(out: Pbf, bytes: Uint8Array, field: Field) {
  if (field.type === Varint) out.writeVarintField(field.tag, field.value);
  else if (field.type === Bytes) out.writeBytesField(field.tag, bytes.subarray(field.start, field.end));
  else {
    out.writeTag(field.tag, field.type);
    out.realloc(field.end - field.start);
    out.buf.set(bytes.subarray(field.start, field.end), out.pos);
    out.pos += field.end - field.start;
  }
}
const readPacked = (bytes: Uint8Array) => {
  const pbf = new Pbf(bytes);
  const values: number[] = [];
  while (pbf.pos < pbf.length) values.push(pbf.readVarint());
  return values;
};
const text = new TextDecoder();

/** A feature's geometry type (vector tile spec, GeomType). */
const Point = 1;
/**
 * Whether a point feature has no point within the tile (0 to `extent`):
 * MapLibre places no label for it (symbol_layout.ts drops each anchor
 * outside the tile, to keep the tile next door from drawing it twice).
 */
function outsideTile(feature: Uint8Array, extent: number) {
  const parts = fieldsOf(feature);
  if (parts.find((part) => part.tag === 3)?.value !== Point) return false;
  const geometry = parts.find((part) => part.tag === 4);
  if (!geometry) return false;
  const commands = readPacked(feature.subarray(geometry.start, geometry.end));
  const zigzag = (n: number) => (n >>> 1) ^ -(n & 1);
  let x = 0;
  let y = 0;
  for (let i = 0; i < commands.length; ) {
    // MoveTo and its count; a point's geometry has no other command.
    const count = commands[i++] >> 3;
    for (let j = 0; j < count; j++, i += 2) {
      x += zigzag(commands[i]);
      y += zigzag(commands[i + 1]);
      if (x >= 0 && x < extent && y >= 0 && y < extent) return false;
    }
  }
  return true;
}

/**
 * A layer (vector tile spec, Layer) without the names left out, nor the
 * points outside the tile: its keys and values renumbered, the features
 * kept copied byte for byte but for their tags.
 */
function trimLayer(bytes: Uint8Array) {
  const fields = fieldsOf(bytes);
  const name = text.decode(bytes.subarray(fields.find((f) => f.tag === 1)!.start, fields.find((f) => f.tag === 1)!.end));
  const extent = fields.find((f) => f.tag === 5)?.value ?? 4096;
  const keys = fields.filter((f) => f.tag === 3).map((f) => text.decode(bytes.subarray(f.start, f.end)));
  const values = fields.filter((f) => f.tag === 4).map((f) => bytes.subarray(f.start, f.end));
  // Only the keys and values a kept feature names, in the order first named.
  const keyIndex = new Map<number, number>();
  const keptKeys: string[] = [];
  const valueIndex = new Map<number, number>();
  const keptValues: Uint8Array[] = [];
  const out = new Pbf();
  for (const field of fields) {
    if (field.tag === 3 || field.tag === 4) continue;
    if (field.tag !== 2) {
      writeField(out, bytes, field);
      continue;
    }
    const feature = bytes.subarray(field.start, field.end);
    if (outsideTile(feature, extent)) continue;
    out.writeMessage(2, () => {
      for (const part of fieldsOf(feature)) {
        if (part.tag !== 2) {
          writeField(out, feature, part);
          continue;
        }
        const tags = readPacked(feature.subarray(part.start, part.end));
        const kept: number[] = [];
        for (let i = 0; i < tags.length; i += 2) {
          if (!keptName(keys[tags[i]])) continue;
          let key = keyIndex.get(tags[i]);
          if (key === undefined) {
            key = keptKeys.length;
            keyIndex.set(tags[i], key);
            keptKeys.push(keys[tags[i]]);
          }
          let value = valueIndex.get(tags[i + 1]);
          if (value === undefined) {
            value = keptValues.length;
            valueIndex.set(tags[i + 1], value);
            keptValues.push(values[tags[i + 1]]);
          }
          kept.push(key, value);
        }
        out.writePackedVarint(2, kept);
      }
    }, null);
  }
  for (const key of keptKeys) out.writeStringField(3, key);
  for (const value of keptValues) out.writeBytesField(4, value);
  return { name, bytes: out.finish() };
}
function trimTile(bytes: Uint8Array) {
  const out = new Pbf();
  for (const field of fieldsOf(bytes)) {
    if (field.tag !== 3) continue;
    const layer = trimLayer(bytes.subarray(field.start, field.end));
    if (!unusedLayers.has(layer.name)) out.writeBytesField(3, layer.bytes);
  }
  return out.finish();
}

// ---------------------------------------------------------------------------
// Letters.

/** The overview's fonts, whose letters its labels from these tiles take from here. */
const ownFonts = ["Noto Sans Regular", "Noto Sans Bold"];
/** A font's folder: its name in lower case, words joined by dashes. */
const fontFolder = (font: string) => font.toLowerCase().replaceAll(" ", "-");

/**
 * Every letter a label from these tiles can be written in: the names of
 * the features in the layers the overview labels (`source-layer`s its
 * symbol layers with text read) as the map reads them (map-style.ts's
 * `norwegianName`: in Norwegian, else in Latin letters, else as they are),
 * in either case, as some layers set theirs in capitals, and all of
 * printable ASCII.
 */
function lettersOf(tiles: Uint8Array[]) {
  const overview = JSON.parse(readFileSync(join(styleDir, "dark.json"), "utf8")) as {
    layers: { type: string; "source-layer"?: string; layout?: Record<string, unknown> }[];
  };
  const labelled = new Set(
    overview.layers
      .filter((layer) => layer.type === "symbol" && layer.layout?.["text-field"] && layer["source-layer"])
      .map((layer) => layer["source-layer"]!),
  );
  const letters = new Set<number>();
  for (let code = 0x20; code < 0x7f; code++) letters.add(code);
  for (const bytes of tiles) {
    const tile = new VectorTile(new Pbf(bytes));
    for (const name of labelled) {
      const layer = tile.layers[name];
      for (let i = 0; layer && i < layer.length; i++) {
        const names = layer.feature(i).properties;
        const value = names["name:no"] ?? names["name:latin"] ?? names.name;
        if (typeof value !== "string") continue;
        for (const letter of value + value.toUpperCase() + value.toLowerCase()) letters.add(letter.codePointAt(0)!);
      }
    }
  }
  return letters;
}

/**
 * A range of a font's letters (OpenFreeMap's `fonts/<font>/<range>.pbf`,
 * glyphs.proto) with only `letters` left in it.
 */
function lettersIn(bytes: Uint8Array, letters: Set<number>) {
  const out = new Pbf();
  for (const field of fieldsOf(bytes)) {
    if (field.tag !== 1) continue;
    const stack = bytes.subarray(field.start, field.end);
    out.writeMessage(1, () => {
      for (const part of fieldsOf(stack)) {
        if (part.tag === 3) {
          const glyph = stack.subarray(part.start, part.end);
          const id = fieldsOf(glyph).find((f) => f.tag === 1)?.value;
          if (id === undefined || !letters.has(id)) continue;
        }
        writeField(out, stack, part);
      }
    }, null);
  }
  return out.finish();
}

/** Writes each font's ranges with the letters these tiles need, and says which ranges. */
async function writeLetters(dir: string, tiles: Uint8Array[]) {
  const letters = lettersOf(tiles);
  const ranges = [...new Set([...letters].map((code) => Math.floor(code / 256)))]
    .sort((a, b) => a - b)
    .map((range) => `${range * 256}-${range * 256 + 255}`);
  const fonts: Record<string, string[]> = {};
  let size = 0;
  let theirs = 0;
  for (const font of ownFonts) {
    fonts[font] = ranges;
    mkdirSync(join(dir, "fonts", fontFolder(font)), { recursive: true });
    for (const range of ranges) {
      const url = `${openFreeMap}/fonts/${encodeURIComponent(font)}/${range}.pbf`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${url} answered ${response.status}`);
      const raw = new Uint8Array(await response.arrayBuffer());
      const kept = gzipSync(lettersIn(raw, letters), { level: 9 });
      size += kept.length;
      theirs += gzipSync(raw).length;
      writeFileSync(join(dir, "fonts", fontFolder(font), `${range}.pbf.gz`), kept);
    }
  }
  console.log(
    `${letters.size} letters in ${ranges.length} ranges of ${ownFonts.length} fonts, ${Math.round(size / 1024)} kB gzipped (OpenFreeMap's ranges: ${Math.round(theirs / 1024)} kB)`,
  );
  return fonts;
}

if (both || args.includes("--tiles")) {
  const index = await json<{ tiles: string[] }>(`${openFreeMap}/planet`);
  const template = index.tiles[0];
  const version = template.match(/\/planet\/([^/]+)\//)?.[1];
  if (!version) throw new Error(`No version in ${template}`);
  const folder = version.split("_")[0];
  const dir = join(tileRoot, folder);
  rmSync(dir, { recursive: true, force: true });
  let before = 0;
  let after = 0;
  const jobs: (() => Promise<void>)[] = [];
  const trimmedTiles: Uint8Array[] = [];
  for (const [z, [x0, x1, y0, y1]] of Object.entries(tileRanges))
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++)
        jobs.push(async () => {
          const url = template.replace("{z}", z).replace("{x}", `${x}`).replace("{y}", `${y}`);
          const response = await fetch(url);
          if (!response.ok) throw new Error(`${url} answered ${response.status}`);
          const raw = new Uint8Array(await response.arrayBuffer());
          const tile = trimTile(raw);
          trimmedTiles.push(tile);
          const trimmed = gzipSync(tile, { level: 9 });
          before += gzipSync(raw).length;
          after += trimmed.length;
          mkdirSync(join(dir, z, `${x}`), { recursive: true });
          writeFileSync(join(dir, z, `${x}`, `${y}.pbf.gz`), trimmed);
        });
  // A few at a time, to be kind to OpenFreeMap.
  for (let i = 0; i < jobs.length; i += 6) await Promise.all(jobs.slice(i, i + 6).map((job) => job()));
  const fonts = await writeLetters(dir, trimmedTiles);
  for (const old of readdirSync(tileRoot)) if (old !== folder) rmSync(join(tileRoot, old), { recursive: true });
  writeFileSync(
    join(styleDir, "tiles.json"),
    `${JSON.stringify({ version: folder, ranges: tileRanges, fonts })}\n`,
  );
  console.log(
    `public/basemap/${folder}: ${jobs.length} tiles, ${Math.round(after / 1024)} kB gzipped (OpenFreeMap's: ${Math.round(before / 1024)} kB)`,
  );
}
