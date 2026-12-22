/**
 * The ground round the streets, read from the base map's own deepest tiles
 * for Gatebilde: its houses and what grows, as meshes the streets' painter
 * draws (streets.ts, lib/ground-look.ts), and as shapes the streets' own
 * meshes are laid by (lib/street-fill.ts: a sidewalk paved out to a wall,
 * no grass laid on a lawn). Made in the streets' worker (street-worker.ts).
 */
import earcut from "earcut";
import type { Box, StreetMesh } from "../../../lib/street-draw";
import type { GroundShape } from "../../../lib/street-geometry";
import { type GroundPaint, groundOrder, groundPaints, groundZoom } from "../../../lib/ground-look";
import { metresPerWorld, pointOf, type W } from "../../../lib/street-line";
import { streetPaints } from "../../../lib/street-look";
import { simplify, type XY } from "./geometry";
import { type Part, partsOf, readVectorTile } from "./mvt";

const tileSpan = 256 / 2 ** groundZoom;

/** A streets' mesh whose vertices may reach out past where they stand, by as much at every zoom: `out`, x and y in 63rds, then two of padding. */
export type GroundMesh = StreetMesh & { out: Int8Array };
export type BoxedShape = { box: Box; rings: GroundShape };
export type TileGround = { meshes: GroundMesh[]; walls: BoxedShape[]; lawns: BoxedShape[] };

type Properties = Record<string, unknown>;
const beds = new Set(["flowerbed", "shrubbery", "scrub"]);
type Green = "lawn" | "wood" | "pitch" | "bed";
/** What grows there, by the source's layers. */
const greens: Record<string, (properties: Properties) => Green | undefined> = {
  landcover: ({ class: kind, subclass }) => (kind === "wood" ? "wood" : kind === "grass" ? (beds.has(String(subclass)) ? "bed" : "lawn") : undefined),
  landuse: ({ class: kind }) => (kind === "pitch" || kind === "track" ? "pitch" : kind === "cemetery" ? "lawn" : undefined),
};

/** Points keep to within about a decimetre of where the tile has them, as the base map's own shapes under these do. */
const tolerance = 0.45;
/** A shadow falls this far to the south-east, in metres. */
const shadowReach = 2.2;
/** A shape is cut a unit past the tile's edge, so no seam shows between it and the next tile's. */
const over = 1;

const area = (ring: readonly XY[]) => {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += (ring[j].x - ring[i].x) * (ring[i].y + ring[j].y);
  return sum;
};
/**
 * A feature's polygons by their rings: each outer ring followed by its
 * holes, outer rings turning the way the first does; open (a ring closes on
 * its first point), and those with no area left out.
 */
function ringsOf(rings: XY[][]): XY[][][] {
  const all = rings.filter((ring) => ring.length >= 3 && Math.abs(area(ring)) > 0.5);
  const polygons: XY[][][] = [];
  for (const ring of all) {
    const [first, last] = [ring[0], ring[ring.length - 1]];
    const open = first.x === last.x && first.y === last.y ? ring.slice(0, -1) : ring;
    if (Math.sign(area(ring)) === Math.sign(area(all[0]))) polygons.push([open]);
    else polygons[polygons.length - 1].push(open);
  }
  return polygons;
}
/** The same with their triangles, indices into the rings' points in turn. */
function polygonsOf(rings: XY[][]): { rings: XY[][]; triangles: number[] }[] {
  return ringsOf(rings).map((open) => {
    const holes: number[] = [];
    let count = 0;
    for (const ring of open) {
      if (count) holes.push(count);
      count += ring.length;
    }
    return { rings: open, triangles: earcut(open.flat().flatMap(({ x, y }) => [x, y]), holes, 2) };
  });
}
const pointsOf = (part: Part): XY[] => Array.from({ length: part.length / 2 }, (_, i) => ({ x: part[i * 2], y: part[i * 2 + 1] }));

/** A ring's part inside the tile. */
function cut(ring: XY[], extent: number): XY[] {
  const [low, high] = [-over, extent + over];
  if (ring.every(({ x, y }) => x >= low && x <= high && y >= low && y <= high)) return ring;
  let points = ring;
  for (const [axis, at, sign] of [
    ["x", low, 1],
    ["x", high, -1],
    ["y", low, 1],
    ["y", high, -1],
  ] as const) {
    const next: XY[] = [];
    for (let i = 0, before = points[points.length - 1]; i < points.length; before = points[i++]) {
      const point = points[i];
      const [was, is] = [(before[axis] - at) * sign >= 0, (point[axis] - at) * sign >= 0];
      if (was !== is) {
        const share = (at - before[axis]) / (point[axis] - before[axis]);
        const met = { x: before.x + (point.x - before.x) * share, y: before.y + (point.y - before.y) * share };
        next.push({ ...met, [axis]: at });
      }
      if (is) next.push(point);
    }
    points = next;
    if (!points.length) return points;
  }
  return points;
}

/** Whether a point lies in a shape, by all its rings. */
function within(rings: readonly XY[][], { x, y }: XY) {
  let inside = false;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
      if (ring[i].y > y !== ring[j].y > y && x < ((ring[j].x - ring[i].x) * (y - ring[i].y)) / (ring[j].y - ring[i].y) + ring[i].x) inside = !inside;
  return inside;
}

type Polygon = ReturnType<typeof polygonsOf>[number];

/** A quarter of the tile's meshes as they're made, so a view close in draws no more of the tile than it need. */
class GroundBuilder {
  private vertices: number[] = [];
  private out: number[] = [];
  private parts = new Map<number, number[]>();
  private box: Box = [Infinity, Infinity, -Infinity, -Infinity];

  vertex(x: number, y: number, paint: GroundPaint, outX = 0, outY = 0) {
    this.vertices.push(x, y, streetPaints.length + groundPaints.indexOf(paint));
    this.out.push(outX, outY, 0, 0);
    const { box } = this;
    if (x < box[0]) box[0] = x;
    if (y < box[1]) box[1] = y;
    if (x > box[2]) box[2] = x;
    if (y > box[3]) box[3] = y;
    return this.vertices.length / 3 - 1;
  }
  part(paint: Exclude<GroundPaint, "land">) {
    const order = groundOrder[paint];
    let part = this.parts.get(order);
    if (!part) this.parts.set(order, (part = []));
    return part;
  }

  /** A polygon filled, its points moved as `at` says. */
  fill(polygon: Polygon, paint: Exclude<GroundPaint, "land">, at: (point: XY) => W = ({ x, y }) => [x, y]) {
    const first = this.vertices.length / 3;
    for (const ring of polygon.rings) for (const point of ring) this.vertex(...at(point), paint);
    const part = this.part(paint);
    for (const index of polygon.triangles) part.push(first + index);
  }

  /** A ring's walls as a line as wide at every zoom, but for those the tile's edge makes. */
  walls(ring: XY[], extent: number) {
    const count = ring.length;
    const onEdge = (a: XY, b: XY) => (a.x === b.x && (a.x <= -over || a.x >= extent + over)) || (a.y === b.y && (a.y <= -over || a.y >= extent + over));
    const sides = ring.map((a, i) => {
      const b = ring[(i + 1) % count];
      const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return { x: (b.y - a.y) / length, y: (a.x - b.x) / length, drawn: !onEdge(a, b) };
    });
    // Each corner's two vertices, on the line between its sides.
    const corners = ring.map((point, i) => {
      const [before, after] = [sides[(i + count - 1) % count], sides[i]];
      const [from, to] = [before.drawn ? before : after, after.drawn ? after : before];
      const [x, y] = [from.x + to.x, from.y + to.y];
      const square = x * x + y * y;
      // As far out as the two sides' own edges meet, and no further than twice the line's half.
      const reach = square > 1e-6 ? Math.min(2 / square, 2 / Math.sqrt(square)) : 0;
      const [outX, outY] = [Math.round(x * reach * 63), Math.round(y * reach * 63)];
      const vertex = this.vertex(point.x, point.y, "wall", outX, outY);
      this.vertex(point.x, point.y, "wall", -outX, -outY);
      return vertex;
    });
    const part = this.part("wall");
    for (const [i, a] of corners.entries()) {
      const b = corners[(i + 1) % count];
      if (sides[i].drawn) part.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }

  build(key: string, origin: W, extent: number): GroundMesh | undefined {
    if (!this.vertices.length) return undefined;
    const orders = [...this.parts.keys()].sort((a, b) => a - b);
    const ranges: GroundMesh["ranges"] = [];
    let first = 0;
    for (const order of orders) {
      const { length } = this.parts.get(order)!;
      ranges.push({ order, first, count: length });
      first += length;
    }
    const indices = new Uint32Array(first);
    for (const { order, first } of ranges) indices.set(this.parts.get(order)!, first);
    const perUnit = tileSpan / extent;
    const [west, north, east, south] = this.box;
    return {
      key,
      origin,
      unit: 1 / perUnit,
      vertices: new Float32Array(this.vertices),
      out: new Int8Array(this.out),
      indices,
      ranges,
      box: [origin[0] + west * perUnit, origin[1] + north * perUnit, origin[0] + east * perUnit, origin[1] + south * perUnit],
    };
  }
}

/** A tile's ground: its houses' and lawns' shapes, in world pixels, and its meshes, a quarter each. */
export function tileGround(key: string, x: number, y: number, bytes: Uint8Array): TileGround {
  const origin: W = [x * tileSpan, y * tileSpan];
  const tile = readVectorTile(bytes, new Set(["building", ...Object.keys(greens)]));
  const extent = (tile.get("building") ?? tile.get("landcover"))?.extent ?? 4096;
  const perUnit = tileSpan / extent;
  const quarters = [0, 1, 2, 3].map(() => new GroundBuilder());
  /** The quarter a shape's first point lies in has all of it. */
  const quarterOf = ({ rings: [[at]] }: Polygon) => quarters[(at.x >= extent / 2 ? 1 : 0) + (at.y >= extent / 2 ? 2 : 0)];
  const shapeOf = (rings: readonly XY[][]): BoxedShape => {
    const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const point of rings[0]) {
      box[0] = Math.min(box[0], origin[0] + point.x * perUnit);
      box[1] = Math.min(box[1], origin[1] + point.y * perUnit);
      box[2] = Math.max(box[2], origin[0] + point.x * perUnit);
      box[3] = Math.max(box[3], origin[1] + point.y * perUnit);
    }
    return { box, rings: rings.map((ring) => ring.map((point): W => [origin[0] + point.x * perUnit, origin[1] + point.y * perUnit])) };
  };
  const inTile = (parts: Part[]) => polygonsOf(parts.map((ring) => cut(pointsOf(simplify(ring, tolerance)), extent)));

  const lawns: BoxedShape[] = [];
  for (const [name, kindOf] of Object.entries(greens)) {
    const layer = tile.get(name);
    for (const feature of layer?.features ?? []) {
      const kind = feature.type === 3 && feature.geometry >= 0 ? kindOf(feature.properties) : undefined;
      if (!kind) continue;
      const rings = partsOf(layer!, feature);
      if (name === "landcover") lawns.push(...ringsOf(rings.map(pointsOf)).map(shapeOf));
      for (const polygon of inTile(rings)) quarterOf(polygon).fill(polygon, kind);
    }
  }

  // A house drawn part by part has its outline too, and is that alone: a
  // plan shows its walls, not its storeys, and one shadow.
  const walls: BoxedShape[] = [];
  const outlines: Polygon[] = [];
  const houses: Polygon[] = [];
  const buildings = tile.get("building");
  for (const feature of buildings?.features ?? []) {
    if (feature.type !== 3 || feature.geometry < 0) continue;
    const rings = partsOf(buildings!, feature);
    walls.push(...ringsOf(rings.map(pointsOf)).map(shapeOf));
    (feature.properties.hide_3d ? outlines : houses).push(...inTile(rings));
  }
  const partOf = ({ rings: [ring], triangles }: Polygon) => {
    const [a, b, c] = triangles.map((index) => ring[index]);
    if (!a || !b || !c) return false;
    const middle = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 };
    return outlines.some(({ rings }) => within(rings, middle));
  };
  const shadow = (shadowReach / Math.SQRT2 / metresPerWorld(pointOf([origin[0], origin[1] + tileSpan / 2])[0]) / tileSpan) * extent;
  // A shadow, seen through, stops at the tile's edge where the next tile's begins.
  const held = (v: number) => Math.max(0, Math.min(extent, v));
  for (const house of [...outlines, ...houses.filter((house) => !partOf(house))]) {
    const quarter = quarterOf(house);
    for (const reach of [shadow, shadow / 2]) quarter.fill(house, "shadow", ({ x, y }) => [held(x) + reach, held(y) + reach]);
    quarter.fill(house, "house");
    for (const ring of house.rings) quarter.walls(ring, extent);
  }
  return { meshes: quarters.flatMap((quarter, i) => quarter.build(`${key}:${i}`, origin, extent) ?? []), walls, lawns };
}
