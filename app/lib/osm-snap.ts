/**
 * Snapping a drawing to OpenStreetMap: the network of railways, roads and
 * outlines near the pointer, the spot on it a point snaps to, and the way
 * along it between two snapped points, so a click further down a railway
 * follows its curves instead of cutting across.
 *
 * Everything here is in world coordinates (Web Mercator, 0–1 across and
 * down), the space vector tiles and screen pixels share: a pixel at zoom z
 * is 1 / (256 · 2^z) of the world. Pure and dependency-free, so tests can
 * build networks by hand; osm-snap-source.ts fills them from vector tiles.
 */
import type { Point } from "./data";

/** What a line is: tracing never leaves the family it starts on. */
export type SnapFamily = "rail" | "road" | "area";
/** World coordinates: Web Mercator, 0–1 across and down. */
export type XY = [number, number];

export function toWorld([lat, lng]: Point): XY {
  const sin = Math.sin((lat * Math.PI) / 180);
  return [
    (lng + 180) / 360,
    0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI),
  ];
}
export function toLatLng([x, y]: XY): Point {
  const n = Math.PI - 2 * Math.PI * y;
  return [
    (180 / Math.PI) * Math.atan(Math.sinh(n)),
    x * 360 - 180,
  ];
}
/** The size of a screen pixel at a map zoom, in world units. */
export const pixel = (zoom: number) => 1 / (256 * 2 ** zoom);

const span = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export function lengthOf(line: XY[]) {
  let total = 0;
  for (let i = 1; i < line.length; i++) total += span(line[i - 1], line[i]);
  return total;
}
function closest(p: XY, a: XY, b: XY): { at: XY; t: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t =
    dx || dy
      ? Math.max(
          0,
          Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)),
        )
      : 0;
  return { at: [a[0] + t * dx, a[1] + t * dy], t };
}
/** Douglas–Peucker, ends kept. */
export function simplifyWorld(line: XY[], tolerance: number): XY[] {
  if (line.length < 3) return line;
  const keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const stack: [number, number][] = [[0, line.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    let worst = 0;
    let index = 0;
    for (let i = first + 1; i < last; i++) {
      const d = span(line[i], closest(line[i], line[first], line[last]).at);
      if (d > worst) {
        worst = d;
        index = i;
      }
    }
    if (worst > tolerance) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return line.filter((_, i) => keep[i]);
}

/**
 * Where a point snapped: a node of the network (a junction, an end, a
 * corner), or a spot along a segment between nodes `a` and `b`.
 */
export type Spot = {
  at: XY;
  family: SnapFamily;
  /** How major the line is; see `rankOf` in osm-snap-source.ts. */
  rank: number;
  node?: number;
  edge?: { a: number; b: number };
};

type Edge = { to: number; family: SnapFamily; rank: number };
type Segment = { a: number; b: number; family: SnapFamily; rank: number; dead?: boolean };

/** Families a drawing snaps to: routes to what's travelled, areas to all. */
export const lineFamilies: ReadonlySet<SnapFamily> = new Set(["rail", "road"]);
export const allFamilies: ReadonlySet<SnapFamily> = new Set(["rail", "road", "area"]);

/**
 * A network of lines, joined where they share a point. Points join on a grid
 * of `weld` world units: a vector tile's own grid, so a line split between
 * tiles joins again where both tiles hold it.
 */
export class SnapNetwork {
  private xs: number[] = [];
  private ys: number[] = [];
  private keys = new Map<string, number>();
  private adjacency: Edge[][] = [];
  private segments: Segment[] = [];
  private pairs = new Set<string>();
  private grid = new Map<string, number[]>();

  constructor(
    /** Grid cells for finding segments near a point, in world units. */
    private readonly cell: number,
    private readonly weld: number,
  ) {}

  get size() {
    return this.xs.length;
  }
  point(node: number): XY {
    return [this.xs[node], this.ys[node]];
  }

  private node([x, y]: XY) {
    const key = `${Math.round(x / this.weld)},${Math.round(y / this.weld)}`;
    let id = this.keys.get(key);
    if (id === undefined) {
      id = this.xs.length;
      this.xs.push(x);
      this.ys.push(y);
      this.adjacency.push([]);
      this.keys.set(key, id);
    }
    return id;
  }

  private cells(min: XY, max: XY, visit: (key: string) => void) {
    const x0 = Math.floor(min[0] / this.cell);
    const x1 = Math.floor(max[0] / this.cell);
    const y0 = Math.floor(min[1] / this.cell);
    const y1 = Math.floor(max[1] / this.cell);
    // A segment longer than a few hundred cells is a mistake in the data.
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) return;
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) visit(`${x},${y}`);
  }

  private link(a: number, b: number, family: SnapFamily, rank: number) {
    if (a === b) return;
    const pair = a < b ? `${a}-${b}-${family}` : `${b}-${a}-${family}`;
    if (this.pairs.has(pair)) return;
    this.pairs.add(pair);
    this.adjacency[a].push({ to: b, family, rank });
    this.adjacency[b].push({ to: a, family, rank });
    const index = this.segments.length;
    this.segments.push({ a, b, family, rank });
    const pa = this.point(a);
    const pb = this.point(b);
    this.cells(
      [Math.min(pa[0], pb[0]), Math.min(pa[1], pb[1])],
      [Math.max(pa[0], pb[0]), Math.max(pa[1], pb[1])],
      (key) => {
        const list = this.grid.get(key);
        if (list) list.push(index);
        else this.grid.set(key, [index]);
      },
    );
  }

  private unlink(index: number) {
    const segment = this.segments[index];
    segment.dead = true;
    const { a, b, family } = segment;
    this.pairs.delete(a < b ? `${a}-${b}-${family}` : `${b}-${a}-${family}`);
    const drop = (from: number, to: number) => {
      const list = this.adjacency[from];
      const at = list.findIndex((edge) => edge.to === to && edge.family === family);
      if (at >= 0) list.splice(at, 1);
    };
    drop(a, b);
    drop(b, a);
  }

  /** Adds a line; returns its end nodes, for `join`. */
  addLine(line: XY[], family: SnapFamily, rank: number): number[] {
    let previous = -1;
    let first = -1;
    for (const point of line) {
      const id = this.node(point);
      if (first < 0) first = id;
      if (previous >= 0) this.link(previous, id, family, rank);
      previous = id;
    }
    return first < 0 ? [] : [first, previous];
  }

  /**
   * Joins loose ends to a line they stop on without sharing a point with
   * it: where a tile simplified the junction away, or a line runs on into
   * the next tile from a point of its own.
   */
  join(ends: Iterable<number>) {
    const reach = this.weld * 3;
    for (const end of ends) {
      const own = this.adjacency[end];
      if (own.length !== 1) continue;
      const p = this.point(end);
      let best: { index: number; distance: number } | null = null;
      this.cells([p[0] - reach, p[1] - reach], [p[0] + reach, p[1] + reach], (key) => {
        for (const index of this.grid.get(key) ?? []) {
          const segment = this.segments[index];
          if (segment.dead || segment.a === end || segment.b === end) continue;
          if (segment.family !== own[0].family) continue;
          const { at, t } = closest(p, this.point(segment.a), this.point(segment.b));
          if (t <= 0 || t >= 1) continue;
          const distance = span(p, at);
          if (distance <= reach && (!best || distance < best.distance))
            best = { index, distance };
        }
      });
      if (!best) continue;
      const { index } = best;
      const { a, b, family, rank } = this.segments[index];
      this.unlink(index);
      this.link(a, end, family, rank);
      this.link(end, b, family, rank);
    }
  }

  /**
   * A node's point counts as a corner when lines meet or end there or turn
   * sharply: a junction, a building's corner, a line's end. Points along a
   * curve don't, so a click on a curve lands where it was made.
   */
  private corner(node: number) {
    const edges = this.adjacency[node];
    if (edges.length !== 2) return true;
    const p = this.point(node);
    const a = this.point(edges[0].to);
    const b = this.point(edges[1].to);
    const u = [a[0] - p[0], a[1] - p[1]];
    const v = [b[0] - p[0], b[1] - p[1]];
    const cos =
      (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1]) || 1);
    // Straight on is -1; turning more than 30° off it is a corner.
    return cos > -Math.cos(Math.PI / 6);
  }

  /**
   * The spot `radius` or less from `at` to snap to. Corners within
   * `cornerRadius` win over the line itself; lines like the one being drawn
   * along (`prefer`) win over others nearly as close, so a road keeps to
   * itself past the footway beside it.
   */
  nearest(
    at: XY,
    radius: number,
    options: {
      families: ReadonlySet<SnapFamily>;
      cornerRadius?: number;
      prefer?: Pick<Spot, "family" | "rank"> | null;
    },
  ): Spot | null {
    const { families, prefer } = options;
    const cornerRadius = options.cornerRadius ?? radius * 0.6;
    const seen = new Set<number>();
    let best: Spot | null = null;
    let bestScore = Infinity;
    let corner: Spot | null = null;
    let cornerDistance = Infinity;
    this.cells([at[0] - radius, at[1] - radius], [at[0] + radius, at[1] + radius], (key) => {
      for (const index of this.grid.get(key) ?? []) {
        if (seen.has(index)) continue;
        seen.add(index);
        const segment = this.segments[index];
        if (segment.dead || !families.has(segment.family)) continue;
        const pa = this.point(segment.a);
        const pb = this.point(segment.b);
        const near = closest(at, pa, pb);
        const distance = span(at, near.at);
        if (distance > radius) continue;
        const score =
          distance *
          (prefer?.family === segment.family
            ? prefer.rank === segment.rank
              ? 0.55
              : 0.75
            : 1);
        if (score < bestScore) {
          bestScore = score;
          best = {
            at: near.at,
            family: segment.family,
            rank: segment.rank,
            edge: { a: segment.a, b: segment.b },
          };
        }
        for (const [node, point] of [
          [segment.a, pa],
          [segment.b, pb],
        ] as const) {
          const d = span(at, point);
          if (d <= cornerRadius && d < cornerDistance && this.corner(node)) {
            cornerDistance = d;
            corner = { at: point, family: segment.family, rank: segment.rank, node };
          }
        }
      }
    });
    if (corner) return corner;
    const spot = best as Spot | null;
    if (!spot?.edge) return spot;
    // At an end of its segment, it's that node.
    for (const node of [spot.edge.a, spot.edge.b])
      if (span(spot.at, this.point(node)) < this.weld)
        return { at: this.point(node), family: spot.family, rank: spot.rank, node };
    return spot;
  }

  /**
   * The way along the network from one spot to another, as the points after
   * `from` up to and including `to`; null when there's none shorter than
   * `limit`. It keeps to the family both spots are on, and to lines at
   * least as major as the lesser of the two: from motorway to motorway it
   * won't cut through a town's streets.
   */
  route(from: Spot, to: Spot, limit: number): XY[] | null {
    if (from.family !== to.family) return null;
    const family = from.family;
    const rank = Math.min(from.rank, to.rank);
    const sameEdge =
      from.edge &&
      to.edge &&
      ((from.edge.a === to.edge.a && from.edge.b === to.edge.b) ||
        (from.edge.a === to.edge.b && from.edge.b === to.edge.a));
    if (sameEdge) return [to.at];
    if (from.node !== undefined && from.node === to.node) return null;
    if (
      (from.node !== undefined && to.edge && (to.edge.a === from.node || to.edge.b === from.node)) ||
      (to.node !== undefined && from.edge && (from.edge.a === to.node || from.edge.b === to.node))
    )
      return [to.at];

    const distance = new Map<number, number>();
    const previous = new Map<number, number>();
    const heap = new Heap();
    const start = (node: number, cost: number) => {
      if (cost < (distance.get(node) ?? Infinity)) {
        distance.set(node, cost);
        previous.set(node, -1);
        heap.push(node, cost);
      }
    };
    if (from.node !== undefined) start(from.node, 0);
    else if (from.edge) {
      start(from.edge.a, span(from.at, this.point(from.edge.a)));
      start(from.edge.b, span(from.at, this.point(from.edge.b)));
    }
    // The cost of finishing from each node that reaches `to`.
    const finish = new Map<number, number>();
    if (to.node !== undefined) finish.set(to.node, 0);
    else if (to.edge) {
      finish.set(to.edge.a, span(to.at, this.point(to.edge.a)));
      finish.set(to.edge.b, span(to.at, this.point(to.edge.b)));
    }
    let bestCost = Infinity;
    let bestNode = -1;
    let settled = 0;
    const done = new Set<number>();
    while (heap.size) {
      const [node, cost] = heap.pop();
      if (done.has(node)) continue;
      done.add(node);
      if (cost >= bestCost || cost > limit || ++settled > 60_000) break;
      const tail = finish.get(node);
      if (tail !== undefined && cost + tail < bestCost) {
        bestCost = cost + tail;
        bestNode = node;
      }
      const p = this.point(node);
      for (const edge of this.adjacency[node]) {
        if (edge.family !== family || edge.rank < rank || done.has(edge.to)) continue;
        const next = cost + span(p, this.point(edge.to));
        if (next < (distance.get(edge.to) ?? Infinity)) {
          distance.set(edge.to, next);
          previous.set(edge.to, node);
          heap.push(edge.to, next);
        }
      }
    }
    if (bestNode < 0 || bestCost > limit) return null;
    const nodes: number[] = [];
    for (let node = bestNode; node >= 0; node = previous.get(node)!) nodes.push(node);
    nodes.reverse();
    // From a node, the way starts there; from a segment, at one of its ends.
    if (from.node !== undefined) nodes.shift();
    const path = nodes.map((node) => this.point(node));
    if (to.node === undefined) path.push(to.at);
    return path;
  }
}

/** A binary min-heap of nodes by cost. */
class Heap {
  private nodes: number[] = [];
  private costs: number[] = [];
  get size() {
    return this.nodes.length;
  }
  push(node: number, cost: number) {
    const { nodes, costs } = this;
    let i = nodes.length;
    nodes.push(node);
    costs.push(cost);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (costs[parent] <= cost) break;
      nodes[i] = nodes[parent];
      costs[i] = costs[parent];
      i = parent;
    }
    nodes[i] = node;
    costs[i] = cost;
  }
  pop(): [number, number] {
    const { nodes, costs } = this;
    const top: [number, number] = [nodes[0], costs[0]];
    const node = nodes.pop()!;
    const cost = costs.pop()!;
    if (nodes.length) {
      let i = 0;
      for (;;) {
        let child = i * 2 + 1;
        if (child >= nodes.length) break;
        if (child + 1 < nodes.length && costs[child + 1] < costs[child]) child++;
        if (costs[child] >= cost) break;
        nodes[i] = nodes[child];
        costs[i] = costs[child];
        i = child;
      }
      nodes[i] = node;
      costs[i] = cost;
    }
    return top;
  }
}
