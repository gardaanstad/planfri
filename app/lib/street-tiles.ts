/**
 * OpenStreetMap's streets by tile, as `/api/gater` serves them for
 * Gatebilde and a section read off the map: every road, path and tram track
 * in a zoom-15 tile (some 600 m across in Oslo) or within reach of
 * it (`reachOf`), with the tags their strips are read from (`lib/osm-lanes.ts`), and the
 * trees along them. A way comes whole in every tile it's in, so a tile is
 * all there's to know to draw it, its corners and what's between its streets
 * as the next tile's has them: none waits for its neighbours.
 */
export const streetTileZoom = 15;

export type StreetWay = {
  /** Its OpenStreetMap id. */
  id: number;
  tags: Record<string, string>;
  /** Its points, flat: lat, lng, lat, lng … */
  line: number[];
};
/** What a tile holds. */
export type StreetContent = {
  ways: StreetWay[];
  /** Every tree in it or just off its edge, flat: lat, lng, lat, lng … */
  trees: number[];
};

/** The ways a tile holds, by OpenStreetMap's `highway`; tram tracks besides. */
export const drawnHighways =
  "motorway motorway_link trunk trunk_link primary primary_link secondary secondary_link tertiary tertiary_link unclassified residential living_street service busway road pedestrian footway cycleway path steps".split(" ");

const tiles = 2 ** streetTileZoom;
/**
 * How far past its edge a tile's ways and trees are known, in metres. With
 * 80, one tile in twelve of inner Oslo's has a dash of a lane line lie
 * otherwise than with all of the city read, out at its edge; with 40 or none
 * whole corners do. Along a fast road what's drawn looks further: the broad
 * line before an exit, a ramp led out of its road, the ground to its nose.
 * Trees matter to those beside them in a row.
 */
const streetReach = 80;
const fastReach = 200;
const fast = /^(motorway|trunk)(_link)?$/;
export const reachOf = ({ highway = "", maxspeed = "" }: StreetWay["tags"]) => (fast.test(highway) || Number.parseInt(maxspeed, 10) >= 60 ? fastReach : streetReach);
export const treeReach = 30;
/** Metres round the earth where it's widest. */
const equator = 40_075_016.686;
/** Web Mercator's 0–1 for `[lat, lng]`, east and south from its corner. */
const mercator = ([lat, lng]: readonly [number, number]) => {
  const sin = Math.sin((lat * Math.PI) / 180);
  return { x: (lng + 180) / 360, y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI) };
};

/** The tile that holds `[lat, lng]`. */
export function streetTileOf(point: readonly [number, number]) {
  const { x, y } = mercator(point);
  return { x: Math.floor(x * tiles), y: Math.floor(y * tiles) };
}

/** A tile's key, and how wide it is in world pixels at zoom 0. */
export const tileKey = (x: number, y: number) => `${streetTileZoom}/${x}/${y}`;
export const tileWorld = 256 / tiles;

/** The zoom (MapLibre's) of the base map's tiles the houses and lawns round the streets are read from: OpenFreeMap's deepest, which a map draws wherever streets show. */
export const groundZoom = 14;
/** The one a tile of streets lies in. */
export const groundKeyOf = ({ x, y }: { x: number; y: number }) => {
  const down = streetTileZoom - groundZoom;
  return `${groundZoom}/${x >> down}/${y >> down}`;
};

/** Every tile a box in world coordinates (0–1, Web Mercator) touches. */
export function streetTilesIn(box: { west: number; north: number; east: number; south: number }) {
  const out: { x: number; y: number }[] = [];
  const clamp = (value: number) => Math.min(tiles - 1, Math.max(0, Math.floor(value * tiles)));
  for (let x = clamp(box.west); x <= clamp(box.east); x++)
    for (let y = clamp(box.north); y <= clamp(box.south); y++) out.push({ x, y });
  return out;
}

export const streetTileUrl = (x: number, y: number) => `/api/gater?t=${streetTileZoom}/${x}/${y}`;
/** The same packed where it can be (`readStreets` in lib/street-pack.ts reads either), as maps ask for it. */
export const packedTileUrl = (x: number, y: number) => `${streetTileUrl(x, y)}&v=1`;

/**
 * The most tiles read off OpenStreetMap at once: a block of them, so one
 * question brings the streets round the one asked for too, and panning on
 * seldom waits.
 */
export const streetBlock = 4;
/** The block a tile is in, by its first tile. */
export const blockOf = (x: number, y: number) => ({ x: x - (x % streetBlock), y: y - (y % streetBlock) });

/** A block's edges, in degrees, with what its tiles know past them (`reachOf`). */
export function blockBounds(x: number, y: number) {
  const lat = (row: number) => (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / tiles)));
  const lng = (column: number) => (column / tiles) * 360 - 180;
  const pad = (fastReach * tiles) / (equator * Math.cos((lat(y) * Math.PI) / 180));
  return { south: lat(y + streetBlock + pad), west: lng(x - pad), north: lat(y - pad), east: lng(x + streetBlock + pad) };
}

/** Whether a straight line passes through a box, all in tiles. */
function passes(ax: number, ay: number, bx: number, by: number, west: number, north: number, east: number, south: number) {
  const [dx, dy] = [bx - ax, by - ay];
  let [from, to] = [0, 1];
  for (let side = 0; side < 4; side++) {
    const step = side === 0 ? -dx : side === 1 ? dx : side === 2 ? -dy : dy;
    const room = side === 0 ? ax - west : side === 1 ? east - ax : side === 2 ? ay - north : south - ay;
    if (step === 0) {
      if (room < 0) return false;
    } else if (step < 0) from = Math.max(from, room / step);
    else to = Math.min(to, room / step);
  }
  return from <= to;
}

/** The tiles a line (or a lone point) passes through or within `metres` of, each by its number (`numberOf`). */
export function tilesNear(line: readonly number[], metres: number): Set<number> {
  const near = new Set<number>();
  const pad = (metres * tiles) / (equator * Math.cos((line[0] * Math.PI) / 180));
  let [ax, ay] = [0, 0];
  for (let i = 0; i + 1 < line.length; i += 2) {
    const { x, y } = mercator([line[i], line[i + 1]]);
    const [bx, by] = [x * tiles, y * tiles];
    if (!i) [ax, ay] = [bx, by];
    const [x0, x1] = [Math.floor(Math.min(ax, bx) - pad), Math.floor(Math.max(ax, bx) + pad)];
    const [y0, y1] = [Math.floor(Math.min(ay, by) - pad), Math.floor(Math.max(ay, by) + pad)];
    for (let tx = x0; tx <= x1; tx++)
      for (let ty = y0; ty <= y1; ty++) {
        const number = tileNumber(tx, ty);
        if (!near.has(number) && ((x0 === x1 && y0 === y1) || passes(ax, ay, bx, by, tx - pad, ty - pad, tx + 1 + pad, ty + 1 + pad))) near.add(number);
      }
    [ax, ay] = [bx, by];
  }
  return near;
}
/** A tile as one number, in the order of its column, then its row. */
export const tileNumber = (x: number, y: number) => x * tiles + y;

/**
 * A block's ways and trees shared out to its tiles, by `x/y`: each whole in
 * every tile it's in or near. A tile with nothing in it is there too, empty.
 */
export function shareOut(block: { x: number; y: number }, content: StreetContent): Map<string, StreetContent> {
  const out = new Map<number, StreetContent>();
  const named = new Map<string, StreetContent>();
  for (let x = block.x; x < block.x + streetBlock; x++)
    for (let y = block.y; y < block.y + streetBlock; y++) {
      const tile = { ways: [], trees: [] };
      out.set(tileNumber(x, y), tile);
      named.set(`${x}/${y}`, tile);
    }
  for (const way of content.ways) for (const number of tilesNear(way.line, reachOf(way.tags))) out.get(number)?.ways.push(way);
  for (let i = 0; i + 1 < content.trees.length; i += 2) {
    const at = [content.trees[i], content.trees[i + 1]];
    for (const number of tilesNear(at, treeReach)) out.get(number)?.trees.push(...at);
  }
  return named;
}
