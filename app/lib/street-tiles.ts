/**
 * OpenStreetMap's streets by tile, as `/api/gater` serves them for
 * Gatebilde and a section read off the map: every road, path and tram track
 * in a zoom-15 tile (some 600 m across in Oslo), with the tags their
 * strips are read from (`lib/osm-lanes.ts`), and the trees along them. A
 * way crossing tiles comes whole in each, so a street never breaks at a
 * tile's edge; the page keeps one by its id.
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
  /** Every tree in it, flat: lat, lng, lat, lng … */
  trees: number[];
};
export type StreetTile = StreetContent & {
  /** When it was read off OpenStreetMap. */
  read: string;
};

const tiles = 2 ** streetTileZoom;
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

/** Every tile a box in world coordinates (0–1, Web Mercator) touches. */
export function streetTilesIn(box: { west: number; north: number; east: number; south: number }) {
  const out: { x: number; y: number }[] = [];
  const clamp = (value: number) => Math.min(tiles - 1, Math.max(0, Math.floor(value * tiles)));
  for (let x = clamp(box.west); x <= clamp(box.east); x++)
    for (let y = clamp(box.north); y <= clamp(box.south); y++) out.push({ x, y });
  return out;
}

export const streetTileUrl = (x: number, y: number) => `/api/gater?t=${streetTileZoom}/${x}/${y}`;

/**
 * The most tiles read off OpenStreetMap at once: a block of them, so one
 * question brings the streets round the one asked for too, and panning on
 * seldom waits.
 */
export const streetBlock = 4;
/** The block a tile is in, by its first tile. */
export const blockOf = (x: number, y: number) => ({ x: x - (x % streetBlock), y: y - (y % streetBlock) });

/** A block's edges, in degrees. */
export function blockBounds(x: number, y: number) {
  const lat = (row: number) => (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / tiles)));
  const lng = (column: number) => (column / tiles) * 360 - 180;
  return { south: lat(y + streetBlock), west: lng(x), north: lat(y), east: lng(x + streetBlock) };
}

/** Every tile a straight line passes, a corner cut too: those between the places it crosses from one to the next. */
function tilesBetween(from: { x: number; y: number }, to: { x: number; y: number }) {
  const [a, b] = [
    [from.x * tiles, from.y * tiles],
    [to.x * tiles, to.y * tiles],
  ];
  const stops = [0, 1];
  for (const i of [0, 1]) for (let edge = Math.floor(Math.min(a[i], b[i])) + 1; edge < Math.max(a[i], b[i]); edge++) stops.push((edge - a[i]) / (b[i] - a[i]));
  stops.sort((x, y) => x - y);
  return stops.slice(1).map((stop, k) => {
    const middle = (stops[k] + stop) / 2;
    return `${Math.floor(a[0] + (b[0] - a[0]) * middle)}/${Math.floor(a[1] + (b[1] - a[1]) * middle)}`;
  });
}

/**
 * A block's ways and trees shared out to its tiles, by `x/y`: a way whole
 * in each tile its line passes through, a tree in the one it stands in. A
 * tile with nothing in it is there too, empty.
 */
export function shareOut(block: { x: number; y: number }, content: StreetContent): Map<string, StreetContent> {
  const out = new Map<string, StreetContent>();
  for (let x = block.x; x < block.x + streetBlock; x++)
    for (let y = block.y; y < block.y + streetBlock; y++) out.set(`${x}/${y}`, { ways: [], trees: [] });
  for (const way of content.ways) {
    const through = new Set<string>();
    let before: { x: number; y: number } | undefined;
    for (let i = 0; i + 1 < way.line.length; i += 2) {
      const at = mercator([way.line[i], way.line[i + 1]]);
      for (const key of tilesBetween(before ?? at, at)) through.add(key);
      before = at;
    }
    for (const key of through) out.get(key)?.ways.push(way);
  }
  for (let i = 0; i + 1 < content.trees.length; i += 2) {
    const { x, y } = streetTileOf([content.trees[i], content.trees[i + 1]]);
    out.get(`${x}/${y}`)?.trees.push(content.trees[i], content.trees[i + 1]);
  }
  return out;
}
