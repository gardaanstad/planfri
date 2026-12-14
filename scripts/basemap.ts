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
 *   size. Gzipped, read through the map's `basemap://` protocol (map-style.ts).
 *
 *   bun scripts/basemap.ts [--styles] [--tiles]
 *
 * With neither flag, both. Tiles go to a folder named for OpenFreeMap's
 * current version, and app/components/basemap/tiles.json says which; the
 * old folder is removed. The map reads any tile outside these from
 * OpenFreeMap, so they can be refreshed whenever, or never.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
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

/**
 * A layer (vector tile spec, Layer) without the names left out: its keys
 * and values renumbered, features' geometry copied byte for byte.
 */
function trimLayer(bytes: Uint8Array) {
  const fields = fieldsOf(bytes);
  const name = text.decode(bytes.subarray(fields.find((f) => f.tag === 1)!.start, fields.find((f) => f.tag === 1)!.end));
  const keys = fields.filter((f) => f.tag === 3).map((f) => text.decode(bytes.subarray(f.start, f.end)));
  const values = fields.filter((f) => f.tag === 4).map((f) => bytes.subarray(f.start, f.end));
  const keyIndex = new Map<number, number>();
  const keptKeys: string[] = [];
  keys.forEach((key, i) => {
    if (!keptName(key)) return;
    keyIndex.set(i, keptKeys.length);
    keptKeys.push(key);
  });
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
    out.writeMessage(2, () => {
      for (const part of fieldsOf(feature)) {
        if (part.tag !== 2) {
          writeField(out, feature, part);
          continue;
        }
        const tags = readPacked(feature.subarray(part.start, part.end));
        const kept: number[] = [];
        for (let i = 0; i < tags.length; i += 2) {
          const key = keyIndex.get(tags[i]);
          if (key === undefined) continue;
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
  for (const [z, [x0, x1, y0, y1]] of Object.entries(tileRanges))
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++)
        jobs.push(async () => {
          const url = template.replace("{z}", z).replace("{x}", `${x}`).replace("{y}", `${y}`);
          const response = await fetch(url);
          if (!response.ok) throw new Error(`${url} answered ${response.status}`);
          const raw = new Uint8Array(await response.arrayBuffer());
          const trimmed = gzipSync(trimTile(raw), { level: 9 });
          before += gzipSync(raw).length;
          after += trimmed.length;
          mkdirSync(join(dir, z, `${x}`), { recursive: true });
          writeFileSync(join(dir, z, `${x}`, `${y}.pbf.gz`), trimmed);
        });
  // A few at a time, to be kind to OpenFreeMap.
  for (let i = 0; i < jobs.length; i += 6) await Promise.all(jobs.slice(i, i + 6).map((job) => job()));
  for (const old of readdirSync(tileRoot)) if (old !== folder) rmSync(join(tileRoot, old), { recursive: true });
  writeFileSync(
    join(styleDir, "tiles.json"),
    `${JSON.stringify({ version: folder, ranges: tileRanges })}\n`,
  );
  console.log(
    `public/basemap/${folder}: ${jobs.length} tiles, ${Math.round(after / 1024)} kB gzipped (OpenFreeMap's: ${Math.round(before / 1024)} kB)`,
  );
}
