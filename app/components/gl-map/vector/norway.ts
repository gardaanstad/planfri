/**
 * What the base map knows of Norway that its tiles don't say
 * (assets/norway.json, made by scripts/names.py), added to each tile as
 * it's read, in the bake and the tile worker alike: the names its land goes
 * by, as a source layer of its own (`norway`), each a line to write it
 * along; and what lies beyond the border, marked `abroad`, for the style to
 * draw it fainter.
 */
import type { Part, SourceFeature, SourceLayer } from "./mvt";
import { partsOf } from "./mvt";

export type Norway = {
  /** Round the country and the sea off it, longitude and latitude in turn. */
  border: number[];
  names: {
    name: string;
    kind: "sea" | "fjord" | "mountain" | "ice" | "valley" | "isle" | "county";
    /** The first of the app's whole zooms it shows at. */
    from: number;
    /** Longitude and latitude in turn. */
    line: number[];
  }[];
};

type TileId = { z: number; x: number; y: number };

/** Tile units across, and pixels (MapLibre's). */
const extent = 4096;
const size = 512;

/** On the world, 0 to 1 across. */
function worldOf(degrees: readonly number[]) {
  const out: number[] = [];
  for (let i = 0; i < degrees.length; i += 2) {
    const s = Math.sin((degrees[i + 1] * Math.PI) / 180);
    out.push((degrees[i] + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI));
  }
  return out;
}

// ---------------------------------------------------------------------------
// The names.

/** Pixels between a line's points as it's written along, and how many points to either side each is softened over. */
const step = 6;
const softness = 7;
/** A line longer than this is named again along it. */
const longest = 800;
/** No line has more points, and past this zoom none is named (overview-style.ts). */
const mostPoints = 1500;
const deepestNamed = 12;

/** A line's points evenly spaced and softened, so letters along it don't jitter: a fjord's own bends are finer than its name. */
function softened(line: readonly number[]): Part[] {
  const lengths = [0];
  for (let i = 2; i < line.length; i += 2) lengths.push(lengths[lengths.length - 1] + Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]));
  const total = lengths[lengths.length - 1];
  const count = Math.max(2, Math.min(mostPoints, Math.round(total / step)));
  const even: number[] = [];
  for (let k = 0, i = 0; k <= count; k++) {
    const at = (total * k) / count;
    while (i < lengths.length - 2 && lengths[i + 1] < at) i++;
    const t = (at - lengths[i]) / (lengths[i + 1] - lengths[i] || 1);
    even.push(line[i * 2] + (line[i * 2 + 2] - line[i * 2]) * t, line[i * 2 + 1] + (line[i * 2 + 3] - line[i * 2 + 1]) * t);
  }
  let soft = even;
  for (let pass = 0; pass < 2; pass++) {
    const from = soft;
    soft = from.map((_, at) => {
      const i = at >> 1;
      // As far to both sides, so its ends stay where they are.
      const reach = Math.min(softness, i, count - i);
      let sum = 0;
      for (let k = i - reach; k <= i + reach; k++) sum += from[k * 2 + (at & 1)];
      return sum / (reach * 2 + 1);
    });
  }
  const pieces = Math.max(1, Math.round(total / longest));
  const each = Math.floor(count / pieces);
  return Array.from({ length: pieces }, (_, i) => soft.slice(i * each * 2, ((i + 1) * each + 1) * 2));
}

/** The names of a zoom's tiles, on the world in its pixels: worked out once. */
const named = new WeakMap<Norway, Map<number, { name: string; kind: string; line: Part; tile: string }[]>>();
function namesAt(norway: Norway, z: number) {
  if (z > deepestNamed) return [];
  let zooms = named.get(norway);
  if (!zooms) named.set(norway, (zooms = new Map()));
  let names = zooms.get(z);
  if (!names) {
    const across = size * 2 ** z;
    names = norway.names
      .filter(({ from }) => from <= z + 1)
      .flatMap(({ name, kind, line }) =>
        softened(worldOf(line).map((value) => value * across)).map((part) => {
          // The tile it's in, as tile.ts tells: its middle point's.
          const middle = Math.floor(part.length / 4) * 2;
          return { name, kind, line: part, tile: `${Math.floor(part[middle] / size)}/${Math.floor(part[middle + 1] / size)}` };
        }),
      );
    zooms.set(z, names);
  }
  return names;
}

const feature = (type: SourceFeature["type"], properties: SourceFeature["properties"], parts: Part[]): SourceFeature => ({ type, id: undefined, properties, geometry: 0, parts });

// ---------------------------------------------------------------------------
// What's abroad.

/** The source layers marked: what the style draws fainter there. */
const marked = ["place", "transportation", "landuse", "aerodrome_label"];

const borders = new WeakMap<Norway, number[]>();
/** The border beside a tile, in its units: its stretches as high up as the tile is, each both its ends, for `inside` to read; and whether it crosses the tile. */
function borderIn({ z, x, y }: TileId, norway: Norway): { border: number[]; crossed: boolean } {
  let world = borders.get(norway);
  if (!world) borders.set(norway, (world = worldOf(norway.border)));
  const across = 2 ** z;
  const at = (i: number) => (world[i] * across - (i % 2 ? y : x)) * extent;
  // Past the tile's edges too, where its lines go on a little.
  const [low, high] = [-extent / 8, extent * 1.125];
  const border: number[] = [];
  for (let i = 0, j = world.length - 2; i < world.length; j = i, i += 2) {
    const [ay, by] = [at(i + 1), at(j + 1)];
    if (Math.max(ay, by) >= low && Math.min(ay, by) <= high) border.push(at(i), ay, at(j), by);
  }
  return { border, crossed: crosses(border, low, low, high, high) };
}

/** Whether any of the border's stretches may run through a box: the box round it does. */
function crosses(border: readonly number[], x0: number, y0: number, x1: number, y1: number) {
  for (let i = 0; i < border.length; i += 4) {
    const [ax, ay, bx, by] = [border[i], border[i + 1], border[i + 2], border[i + 3]];
    if ((ax < x0 && bx < x0) || (ax > x1 && bx > x1) || (ay < y0 && by < y0) || (ay > y1 && by > y1)) continue;
    return true;
  }
  return false;
}

/** Whether a point is in Norway: the border's crossed an odd number of times on the way east from it. */
function inside(border: readonly number[], x: number, y: number) {
  let within = false;
  for (let i = 0; i < border.length; i += 4) {
    const [ay, by] = [border[i + 1], border[i + 3]];
    if (ay > y !== by > y && x < ((border[i + 2] - border[i]) * (y - ay)) / (by - ay) + border[i]) within = !within;
  }
  return within;
}

/** Whether the border comes near a line: into the box round it. */
function nears(line: Part, border: readonly number[]) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < line.length; i += 2) {
    if (line[i] < x0) x0 = line[i];
    if (line[i] > x1) x1 = line[i];
    if (line[i + 1] < y0) y0 = line[i + 1];
    if (line[i + 1] > y1) y1 = line[i + 1];
  }
  return crosses(border, x0, y0, x1, y1);
}

/** A line cut where it crosses the border: its pieces at home, and those abroad. */
function cut(line: Part, border: readonly number[]) {
  const home: Part[] = [];
  const abroad: Part[] = [];
  let now = inside(border, line[0], line[1]);
  if (!nears(line, border)) return now ? { home: [line], abroad } : { home, abroad: [line] };
  let piece: Part = [line[0], line[1]];
  for (let i = 2; i < line.length; i += 2) {
    const next = inside(border, line[i], line[i + 1]);
    if (next !== now) {
      let [low, high] = [0, 1];
      const at = (t: number, k: number) => line[i - 2 + k] + (line[i + k] - line[i - 2 + k]) * t;
      while (high - low > 0.02) {
        const middle = (low + high) / 2;
        if (inside(border, at(middle, 0), at(middle, 1)) === now) low = middle;
        else high = middle;
      }
      piece.push(at(high, 0), at(high, 1));
      (now ? home : abroad).push(piece);
      piece = [at(high, 0), at(high, 1)];
      now = next;
    }
    piece.push(line[i], line[i + 1]);
  }
  (now ? home : abroad).push(piece);
  return { home, abroad };
}

function markAbroad(layer: SourceLayer, border: readonly number[], crossed: boolean) {
  const scale = extent / layer.extent;
  const scaled = scale === 1 ? border : border.map((value) => value / scale);
  if (!crossed) {
    if (!inside(border, extent / 2, extent / 2)) for (const { properties } of layer.features) properties.abroad = 1;
    return;
  }
  layer.features = layer.features.flatMap((one) => {
    const parts = partsOf(layer, one);
    // A town's outline, or a point, lies where it starts.
    const { home, abroad } =
      one.type === 2
        ? parts.map((part) => cut(part, scaled)).reduce((all, each) => ({ home: [...all.home, ...each.home], abroad: [...all.abroad, ...each.abroad] }), { home: [] as Part[], abroad: [] as Part[] })
        : { home: parts.filter((part) => inside(scaled, part[0], part[1])), abroad: parts.filter((part) => !inside(scaled, part[0], part[1])) };
    return [
      ...(home.length ? [feature(one.type, one.properties, home)] : []),
      ...(abroad.length ? [feature(one.type, { ...one.properties, abroad: 1 }, abroad)] : []),
    ];
  });
}

/** Adds what's known of Norway to a tile's layers. */
export function knownOfNorway(tile: Map<string, SourceLayer>, id: TileId, norway: Norway) {
  const names = namesAt(norway, id.z).filter((name) => name.tile === `${id.x}/${id.y}`);
  if (names.length)
    tile.set("norway", {
      extent,
      bytes: new Uint8Array(0),
      features: names.map(({ name, kind, line }) => feature(2, { name, class: kind }, [line.map((value, i) => ((value / size - (i % 2 ? id.y : id.x)) * extent))])),
    });
  const { border, crossed } = borderIn(id, norway);
  for (const name of marked) {
    const layer = tile.get(name);
    if (layer) markAbroad(layer, border, crossed);
  }
}
