/**
 * All of Norway's streets in one file, for Gatebilde and the sections read
 * off the map (app/lib/street-pack-file.ts): every road, path and tram
 * track, and the trees, out of Geofabrik's daily extract of OpenStreetMap,
 * shared out to tiles as `/api/gater` serves them. With it the server asks
 * no one for a street.
 *
 *   bun scripts/streets.ts [--out <file>] [--extract <file.osm.pbf>] [--fresh] [--upload]
 *
 * It downloads the extract (1.4 GB, kept and read again for a day;
 * `--fresh` fetches it anew), and writes norway.pack beside it in
 * ~/.cache/planfri/streets/, which every checkout's servers on this machine
 * read as it lies there. A minute and a half
 * on twelve cores, with some 6 GB of memory; no tool to install. `--upload` puts the file in the
 * bucket production's server fetches it from (`STREETS_KEY`,
 * app/lib/server/street-packs.ts), by the environment's LITESTREAM_* keys.
 */
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs, promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";
import { isTramTrack, keepsTag } from "../app/lib/osm-lanes";
import { packStreets } from "../app/lib/street-pack";
import { packFile, StreetPackFile } from "../app/lib/street-pack-file";
import { drawnHighways, reachOf, type StreetWay, tilesNear, treeReach } from "../app/lib/street-tiles";
import { cacheDir } from "./dev-server";
import { missingPlace, openExtract, placeOf, readNodes, readWays } from "./streets/pbf";

const source = "https://download.geofabrik.de/europe/norway-latest.osm.pbf";
const { values: options } = parseArgs({ options: { out: { type: "string" }, extract: { type: "string" }, fresh: { type: "boolean" }, upload: { type: "boolean" } } });
const folder = join(cacheDir, "streets");
const out = resolve(options.out ?? join(folder, "norway.pack"));

let started = performance.now();
const said = (what: string) => {
  console.log(`${((performance.now() - started) / 1000).toFixed(1).padStart(6)} s  ${what}`);
  started = performance.now();
};
const thousands = (count: number) => count.toLocaleString("en");

async function extracted() {
  if (options.extract) return resolve(options.extract);
  const file = join(folder, "norway.osm.pbf");
  if (!options.fresh && existsSync(file) && Date.now() - statSync(file).mtimeMs < 24 * 3600_000) return file;
  mkdirSync(folder, { recursive: true });
  const response = await fetch(source);
  if (!response.ok) throw new Error(`Geofabrik ${response.status}`);
  await Bun.write(`${file}.part`, response);
  renameSync(`${file}.part`, file);
  said(`${(statSync(file).size / 1e6).toFixed(0)} MB from Geofabrik`);
  return file;
}

const extract = openExtract(await extracted());
const drawn = new Set<string>(drawnHighways);
const ways = readWays(extract, (tags) => drawn.has(tags.highway ?? "") || isTramTrack(tags), keepsTag);
said(`${thousands(ways.ids.length)} ways of ${extract.read.toISOString().slice(0, 16)}`);

// Every node once, and where it is.
const nodes = Float64Array.from(ways.nodes).sort();
let count = 0;
for (let i = 0; i < nodes.length; i++) if (!i || nodes[i] !== nodes[i - 1]) nodes[count++] = nodes[i];
const known = nodes.subarray(0, count);
const { lat, lng, missing, stands } = readNodes(extract, known, { key: "natural", value: "tree" });
said(`${thousands(count)} points, ${thousands(missing)} of them missing; ${thousands(stands.length)} trees`);

/** Degrees as a tile keeps them, to a decimetre, of ten-millionths. */
const degrees = (tenMillionths: number) => Math.round(tenMillionths / 10) / 1e6;
/** A way's line, made as it's asked for: all of them at once take gigabytes. */
const lineOf = (way: number) => {
  const line: number[] = [];
  for (let k = way ? ways.ends[way - 1] : 0; k < ways.ends[way]; k++) {
    const at = placeOf(known, ways.nodes[k]);
    if (lat[at] !== missingPlace) line.push(degrees(lat[at]), degrees(lng[at]));
  }
  return line;
};
/** Each tile's ways, by their places among all, and its trees. */
const tiles = new Map<number, { ways: number[]; trees: number[] }>();
const tileOf = (number: number) => {
  let tile = tiles.get(number);
  if (!tile) tiles.set(number, (tile = { ways: [], trees: [] }));
  return tile;
};
for (const way of ways.ids.keys()) {
  const line = lineOf(way);
  if (line.length >= 4) for (const number of tilesNear(line, reachOf(ways.tags[way]))) tileOf(number).ways.push(way);
}
for (const [north, east] of stands) {
  const at = [degrees(north), degrees(east)];
  for (const number of tilesNear(at, treeReach)) tileOf(number).trees.push(...at);
}
said(`${thousands(tiles.size)} tiles`);

const squeeze = promisify(brotliCompress);
const numbers = [...tiles.keys()].sort((a, b) => a - b);
const packed: { number: number; bytes: Uint8Array }[] = new Array(numbers.length);
let next = 0;
// Some at a time, compressed on as many threads as there are.
await Promise.all(
  Array.from({ length: 32 }, async () => {
    while (next < numbers.length) {
      const i = next++;
      const number = numbers[i];
      const { ways: here, trees } = tiles.get(number)!;
      const bytes = packStreets({ ways: here.map((way): StreetWay => ({ id: ways.ids[way], tags: ways.tags[way], line: lineOf(way) })), trees });
      tiles.delete(number);
      packed[i] = { number, bytes: await squeeze(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } }) };
    }
  }),
);
said("packed");

// Beside the one there, which it takes the place of once it's whole.
mkdirSync(dirname(out), { recursive: true });
const written = `${out}.next`;
rmSync(written, { force: true });
const file = await open(written, "w");
const pieces = packFile(packed, extract.read);
for (let i = 0; i < pieces.length; i += 1000) await file.writev(pieces.slice(i, i + 1000));
await file.close();
await (await StreetPackFile.open(written)).close();
renameSync(written, out);
const sizes = packed.map(({ bytes }) => bytes.length).sort((a, b) => a - b);
said(`${(statSync(out).size / 1e6).toFixed(0)} MB in ${out}; a tile ${sizes[sizes.length >> 1]} bytes, ${sizes[Math.floor(sizes.length * 0.99)]} at the 99th percentile, ${sizes.at(-1)} at most`);

if (options.upload) {
  const { STREETS_KEY: key = "streets/norway.pack", LITESTREAM_BUCKET: bucket, LITESTREAM_ENDPOINT: endpoint, LITESTREAM_ACCESS_KEY_ID: accessKeyId, LITESTREAM_SECRET_ACCESS_KEY: secretAccessKey } = process.env;
  if (!bucket || !endpoint) throw new Error("--upload needs LITESTREAM_BUCKET, LITESTREAM_ENDPOINT and its keys");
  await new Bun.S3Client({ bucket, endpoint, accessKeyId, secretAccessKey }).write(key, Bun.file(out));
  said(`uploaded as ${key}`);
}
