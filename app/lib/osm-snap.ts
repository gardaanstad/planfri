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
import { douglasPeucker } from "./geometry";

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
export const simplifyWorld = (line: XY[], tolerance: number) =>
  douglasPeucker(line, tolerance, (point, a, b) => span(point, closest(point, a, b).at));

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
/** A shape on the map a spot lies in: a building's, a park's, water's. */
export type MapArea = { kind: "building" | "ground" | "water"; /** What sort of ground, as OpenMapTiles has it: `park`, `school`. */ sort?: string; ring: XY[] };

const crossOf = (a: XY, b: XY) => a[0] * b[1] - a[1] * b[0];
/** Whether a spot lies in a ring (ray casting). */
function within([x, y]: XY, ring: readonly XY[]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
    if (ring[i][1] > y !== ring[j][1] > y && x < ((ring[j][0] - ring[i][0]) * (y - ring[i][1])) / (ring[j][1] - ring[i][1]) + ring[i][0]) inside = !inside;
  return inside;
}

export class SnapNetwork {
  private areas: (MapArea & { box: [XY, XY]; size: number })[] = [];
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

  /** Adds a shape spots may lie in: a building, a park. */
  addArea({ kind, sort, ring }: MapArea) {
    const [xs, ys] = [ring.map(([x]) => x), ring.map(([, y]) => y)];
    const size = Math.abs(ring.reduce((sum, point, i) => sum + crossOf(point, ring[(i + 1) % ring.length]), 0) / 2);
    if (ring.length > 2 && size > 0) this.areas.push({ kind, sort, ring, box: [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], size });
  }
  /** The shapes a spot lies in, the smallest first. */
  areasAt(at: XY): MapArea[] {
    return this.areas
      .filter(({ box: [min, max], ring }) => at[0] >= min[0] && at[0] <= max[0] && at[1] >= min[1] && at[1] <= max[1] && within(at, ring))
      .sort((a, b) => a.size - b.size);
  }

  /** The way the nearest line within `radius` runs: what a building there most likely stands along. A footpath has little to say of it. */
  heading(at: XY, radius: number, families: ReadonlySet<SnapFamily>): XY | null {
    let best: { way: XY; distance: number } | null = null;
    this.cells([at[0] - radius, at[1] - radius], [at[0] + radius, at[1] + radius], (key) => {
      for (const index of this.grid.get(key) ?? []) {
        const { a, b, family, rank, dead } = this.segments[index];
        if (dead || !families.has(family)) continue;
        const [pa, pb] = [this.point(a), this.point(b)];
        const off = span(at, closest(at, pa, pb).at);
        const distance = family === "road" && !rank ? off * 4 : off;
        const length = span(pa, pb);
        if (off > radius || !length || (best && distance >= best.distance)) continue;
        best = { way: [(pb[0] - pa[0]) / length, (pb[1] - pa[1]) / length], distance };
      }
    });
    return (best as { way: XY } | null)?.way ?? null;
  }

  /**
   * The streets round a place as a plan of their own, where every two that
   * cross or touch share a corner: a tile leaves some of those out, and what
   * runs over another on a bridge has none. Kept until lines come in, for
   * the places near it.
   */
  private streetPlan(at: XY, reach: number) {
    const [cx, cy] = [Math.round(at[0] / reach), Math.round(at[1] / reach)];
    const key = `${cx},${cy},${reach},${this.segments.length}`;
    if (this.plan?.key === key) return this.plan;
    const from: XY = [cx * reach - reach * 1.6, cy * reach - reach * 1.6];
    const to: XY = [cx * reach + reach * 1.6, cy * reach + reach * 1.6];
    type Side = { a: number; b: number; rank: number; cuts: { t: number; node: number }[] };
    const sides: Side[] = [];
    const cells = new Map<string, number[]>();
    const seen = new Set<number>();
    const touch = this.weld * 3;
    const cellsOf = (a: XY, b: XY, visit: (cell: string) => void) => {
      const low = (k: 0 | 1) => Math.floor((Math.min(a[k], b[k]) - touch) / this.cell);
      const high = (k: 0 | 1) => Math.floor((Math.max(a[k], b[k]) + touch) / this.cell);
      for (let x = low(0); x <= high(0); x++) for (let y = low(1); y <= high(1); y++) visit(`${x},${y}`);
    };
    for (let x = Math.floor(from[0] / this.cell); x <= Math.floor(to[0] / this.cell); x++)
      for (let y = Math.floor(from[1] / this.cell); y <= Math.floor(to[1] / this.cell); y++)
        for (const index of this.grid.get(`${x},${y}`) ?? []) {
          const { a, b, family, rank, dead } = this.segments[index];
          if (dead || seen.has(index) || !((family === "road" && rank >= 1) || (family === "rail" && rank >= 2))) continue;
          seen.add(index);
          const at_ = sides.push({ a, b, rank, cuts: [] }) - 1;
          cellsOf(this.point(a), this.point(b), (cell) => {
            const list = cells.get(cell);
            if (list) list.push(at_);
            else cells.set(cell, [at_]);
          });
        }
    // Corners of the plan's own, past the network's, one to a spot.
    const points = new Map<number, XY>();
    const place = (id: number) => points.get(id) ?? this.point(id);
    const made = new Map<string, number>();
    const corner = (spot: XY) => {
      const key_ = `${Math.round(spot[0] / touch)},${Math.round(spot[1] / touch)}`;
      const id = made.get(key_) ?? -1 - made.size;
      if (!made.has(key_)) {
        made.set(key_, id);
        points.set(id, spot);
      }
      return id;
    };
    const paired = new Set<string>();
    for (const list of cells.values())
      for (const [k, i] of list.entries())
        for (const j of list.slice(k + 1)) {
          const pair = i < j ? `${i},${j}` : `${j},${i}`;
          if (paired.has(pair)) continue;
          paired.add(pair);
          const [one, other] = [sides[i], sides[j]];
          if (one.a === other.a || one.a === other.b || one.b === other.a || one.b === other.b) continue;
          const [p, q, r, s] = [place(one.a), place(one.b), place(other.a), place(other.b)];
          // An end of one on the other.
          let ends = false;
          for (const [side, a, b, ids, spots] of [[one, p, q, [other.a, other.b], [r, s]], [other, r, s, [one.a, one.b], [p, q]]] as const)
            spots.forEach((spot, e) => {
              const { at: foot, t } = closest(spot, a, b);
              if (span(spot, foot) > touch) return;
              ends = true;
              if (t > 0 && t < 1) side.cuts.push({ t, node: ids[e] });
            });
          if (ends) continue;
          const [u, v] = [[q[0] - p[0], q[1] - p[1]] as XY, [s[0] - r[0], s[1] - r[1]] as XY];
          const across = crossOf(u, v);
          if (!across) continue;
          const w: XY = [r[0] - p[0], r[1] - p[1]];
          const [t, l] = [crossOf(w, v) / across, crossOf(w, u) / across];
          if (t <= 0 || t >= 1 || l <= 0 || l >= 1) continue;
          const node = corner([p[0] + u[0] * t, p[1] + u[1] * t]);
          one.cuts.push({ t, node });
          other.cuts.push({ t: l, node });
        }
    const ways = new Map<number, Map<number, number>>();
    const link = (a: number, b: number, rank: number) => {
      if (a === b) return;
      for (const [x, y] of [[a, b], [b, a]]) {
        const on = ways.get(x) ?? ways.set(x, new Map()).get(x)!;
        on.set(y, Math.max(rank, on.get(y) ?? 0));
      }
    };
    const pieces: { a: number; b: number }[] = [];
    for (const { a, b, rank, cuts } of sides) {
      let last = a;
      for (const { node } of [...cuts.sort((x, y) => x.t - y.t), { node: b }]) {
        if (node !== last) pieces.push({ a: last, b: node });
        link(last, node, rank);
        last = node;
      }
    }
    this.plan = { key, ways, pieces, place };
    return this.plan;
  }
  private plan: { key: string; ways: Map<number, Map<number, number>>; pieces: { a: number; b: number }[]; place: (id: number) => XY } | null = null;

  /**
   * The ground between the streets round a spot, along their middles, and
   * how major the street on each side is: from the nearest street due east,
   * round by the street that turns off most to the same side at each
   * crossing, as one walks round a block. Streets that end in it are left
   * out. None where the walk doesn't close round the spot within `reach`.
   */
  enclosing(at: XY, reach: number): { ring: XY[]; ranks: number[] } | null {
    const { ways, pieces, place } = this.streetPlan(at, reach);
    let start: { a: number; b: number; x: number } | null = null;
    for (const { a, b } of pieces) {
      const [pa, pb] = [place(a), place(b)];
      if (pa[1] > at[1] === pb[1] > at[1]) continue;
      const x = pa[0] + ((at[1] - pa[1]) / (pb[1] - pa[1])) * (pb[0] - pa[0]);
      if (x <= at[0] || (start && x >= start.x)) continue;
      // Down the map (y grows down), the spot to its west: on the right hand of one walking.
      start = pb[1] > pa[1] ? { a, b, x } : { a: b, b: a, x };
    }
    if (!start) return null;
    const ring: { id: number; rank: number }[] = [];
    let [from, node] = [start.a, start.b];
    do {
      ring.push({ id: from, rank: ways.get(from)?.get(node) ?? 1 });
      const here = place(node);
      if (span(here, at) > reach || ring.length > 3000) return null;
      const back = place(from);
      const incoming = Math.atan2(back[1] - here[1], back[0] - here[0]);
      let next: { to: number; turn: number } | null = null;
      for (const to of ways.get(node)?.keys() ?? []) {
        const there = place(to);
        // How far round from where it came, keeping the block at hand; back again last.
        let turn = incoming - Math.atan2(there[1] - here[1], there[0] - here[0]);
        while (turn <= 1e-9) turn += 2 * Math.PI;
        if (to === from) turn = 2 * Math.PI;
        if (!next || turn < next.turn) next = { to, turn };
      }
      if (!next) return null;
      [from, node] = [node, next.to];
    } while (from !== start.a || node !== start.b);
    // Streets that end in the block were walked there and back.
    for (let again = true; again; ) {
      again = false;
      for (let i = 0; i < ring.length && ring.length > 3; i++) {
        const [before, after] = [(i - 1 + ring.length) % ring.length, (i + 1) % ring.length];
        if (ring[before].id !== ring[after].id) continue;
        ring[before].rank = ring[after].rank;
        const gone = new Set([i, after]);
        ring.splice(0, ring.length, ...ring.filter((_, k) => !gone.has(k)));
        again = true;
        break;
      }
    }
    if (ring.length < 3) return null;
    const line = ring.map(({ id }) => place(id));
    return within(at, line) ? { ring: line, ranks: ring.map(({ rank }) => rank) } : null;
  }

  /**
   * What was traced by hand, in pieces: those that ran along a line for a
   * way, following it exactly, and the rest as drawn. `reach` is how far off
   * the line a hand may be.
   */
  traced(stroke: readonly XY[], reach: number, families: ReadonlySet<SnapFamily>): { points: XY[]; along: boolean }[] {
    // A spot every so often, near enough that a line can't be taken for the next.
    const spots: { at: XY; spot: Spot | null }[] = [];
    let last: Spot | null = null;
    let since = Infinity;
    stroke.forEach((point, i) => {
      since += i ? span(stroke[i - 1], point) : 0;
      if (since < reach * 1.5 && i !== stroke.length - 1) return;
      since = 0;
      const spot = this.nearest(point, reach, { families, prefer: last, cornerRadius: reach * 0.25 });
      if (spot) last = spot;
      spots.push({ at: point, spot });
    });
    const pieces: { points: XY[]; along: boolean }[] = [];
    let free: XY[] = [];
    for (let i = 0; i < spots.length; ) {
      // As far along lines as it can be followed, a spot off the way passed over.
      const path: XY[] = [];
      let from = spots[i].spot;
      let [end, kept] = [i, 1];
      if (from) {
        path.push(from.at);
        for (let k = i + 1; k < spots.length && k <= end + 3; k++) {
          const to = spots[k].spot;
          if (!to) continue;
          const straight = span(from.at, to.at);
          const way: XY[] | null = straight < reach * 0.2 ? [] : this.route(from, to, straight * 1.35 + reach);
          if (!way) continue;
          path.push(...way);
          if (way.length) from = to;
          end = k;
          kept++;
        }
      }
      if (kept >= 4) {
        if (free.length) pieces.push({ points: [...free, path[0]], along: false });
        pieces.push({ points: path, along: true });
        free = end < spots.length - 1 ? [path[path.length - 1]] : [];
        i = end + 1;
        continue;
      }
      free.push(spots[i].at);
      i++;
    }
    if (free.length > 1 || !pieces.length) pieces.push({ points: free, along: false });
    return pieces;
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
