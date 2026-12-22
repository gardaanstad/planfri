/**
 * The bake's source: OpenFreeMap's vector tiles (OpenMapTiles' schema, the
 * same the map draws from today) for the overview's zooms over the region
 * the map shows, downloaded once into .dev/bake/source/<version>/ and kept.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

/**
 * The specs' bake (`BAKE_FOR_SPECS=1`, scripts/test-build.ts): from the
 * tiles and letters the repository keeps for MapLibre (public/basemap/), a
 * few zooms, so it takes a second and nothing is fetched.
 */
const forSpecs = process.env.BAKE_FOR_SPECS === "1";
const root = join(import.meta.dir, "..", "..");
export const bakeRoot = join(root, ".dev", forSpecs ? "bake-specs" : "bake");
const kept = join(root, "public", "basemap");
/** The version of the tiles the repository keeps. */
const keptVersion = () => readdirSync(kept).sort().at(-1)!;
const readKept = (...path: string[]) => {
  const file = `${join(kept, keptVersion(), ...path)}.gz`;
  return existsSync(file) ? new Uint8Array(gunzipSync(readFileSync(file))) : null;
};
/** A font's letters as the repository keeps them, for the specs' bake. */
export const keptLetters = (font: string, range: string) => (forSpecs ? readKept("fonts", font.toLowerCase().replaceAll(" ", "-"), `${range}.pbf`) : null);

/** The region baked, in degrees: Norway and all the overview shows around it. */
export const region = { west: -12, south: 53, east: 42, north: 72 };
/** MapLibre's zooms baked; deeper, the tiles of the last are drawn larger. */
export const minZoom = forSpecs ? 2 : 0;
export const maxZoom = forSpecs ? 5 : 7;

export type TileId = { z: number; x: number; y: number };

const lonX = (lon: number, z: number) => Math.floor(((lon + 180) / 360) * 2 ** z);
const latY = (lat: number, z: number) => {
  const s = Math.sin((lat * Math.PI) / 180);
  return Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z);
};

/** Every tile of the region, zoom by zoom. */
export function regionTiles(): TileId[] {
  const tiles: TileId[] = [];
  for (let z = minZoom; z <= maxZoom; z++) {
    const [x0, x1] = [lonX(region.west, z), lonX(region.east, z)];
    const [y0, y1] = [latY(region.north, z), latY(region.south, z)];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) tiles.push({ z, x, y });
  }
  return tiles;
}

/** OpenFreeMap's current tiles: their address and version. */
export async function sourceIndex() {
  if (forSpecs) return { template: "", version: keptVersion() };
  const response = await fetch("https://tiles.openfreemap.org/planet");
  if (!response.ok) throw new Error(`OpenFreeMap's tile index answered ${response.status}`);
  const template = ((await response.json()) as { tiles: string[] }).tiles[0];
  const version = template.match(/\/planet\/([^/]+)\//)?.[1];
  if (!version) throw new Error(`No version in ${template}`);
  return { template, version };
}

const sourceFile = (version: string, { z, x, y }: TileId) => join(bakeRoot, "source", version, `${z}`, `${x}`, `${y}.pbf`);

/** A source tile's bytes, downloaded if they aren't here yet. */
export async function sourceTile(template: string, version: string, tile: TileId): Promise<Uint8Array> {
  if (forSpecs) return readKept(`${tile.z}`, `${tile.x}`, `${tile.y}.pbf`) ?? new Uint8Array(0);
  const file = sourceFile(version, tile);
  if (existsSync(file)) return readFileSync(file);
  const url = template.replace("{z}", `${tile.z}`).replace("{x}", `${tile.x}`).replace("{y}", `${tile.y}`);
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url).catch(() => null);
    if (response?.ok) {
      let bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes);
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, bytes);
      return bytes;
    }
    if (response?.status === 404 || response?.status === 204) return new Uint8Array(0);
    if (attempt >= 3) throw new Error(`${url}: ${response?.status ?? "no answer"}`);
    await Bun.sleep(500 * (attempt + 1));
  }
}

/** All the region's source tiles, eight at a time. */
export async function fetchSource(onTile?: (tile: TileId, bytes: Uint8Array) => void) {
  const { template, version } = await sourceIndex();
  const tiles = regionTiles();
  let next = 0;
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      while (next < tiles.length) {
        const tile = tiles[next++];
        onTile?.(tile, await sourceTile(template, version, tile));
      }
    }),
  );
  return { version, template, tiles };
}

if (import.meta.main) {
  let bytes = 0;
  const { version, tiles } = await fetchSource((_, data) => (bytes += data.length));
  console.log(`${tiles.length} tiles of ${version}, ${Math.round(bytes / 1e6)} MB, in ${join(bakeRoot, "source", version)}`);
}
