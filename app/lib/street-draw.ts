/**
 * How a street is drawn from above, to scale: each strip (lib/street.ts)
 * laid along its line at its width in metres, with what's painted on it
 * (lane lines, the yellow line between the two ways, cycle and bus lanes'
 * colours, arrows, tram rails) and trees. On the map as triangles in world
 * space, so a lane is as wide as on the ground at every zoom and the map
 * only moves the mesh; on a page as paths. OpenStreetMap's streets
 * (street-geometry.ts) and projects' plans (street-plan.ts) are both drawn
 * with it. Pure: specs and the page share it.
 */
import { Indices } from "./line-strip";
import type { Turns } from "./osm-lanes";
import { type Lane, type LaneDirection, kindInfo, laneOffsets, lineBetween } from "./street";
import { type Run, type Stretch, type W, denser, lengthOf, normals, outside, placeAt, rightOf, slice, stretchesWhere } from "./street-line";
import { type StreetPaint, type StreetPhase, edgePaints, orderOf, streetPaints } from "./street-look";
import { type Box, packPlaces, spreadBytes, type StreetMesh } from "./street-mesh";
import type { Gaps, LaneMark, SideGaps } from "./street-net";

/** How broad a kerb is drawn, in metres. */
export const kerbWidth = 0.2;
/** How broad an outline is on the ground, in metres; the map draws it broader (`StreetMesh.spread`). */
export const outlineWidth = 0.3;
export type { Box, StreetMesh };
const paintId = Object.fromEntries(streetPaints.map((paint, index) => [paint, index])) as Record<StreetPaint, number>;

// ---------------------------------------------------------------------------
// Building meshes

/**
 * What streets are drawn on: a mesh for the map (`MeshBuilder`), or paths
 * for a drawing on a page (`PathBuilder`). Places are in world pixels, or
 * for a page in metres; `order` is `orderOf`'s.
 */
export type Ground = {
  /** Between two edges of as many points each. */
  strip: (order: number, left: readonly W[], right: readonly W[], paint: StreetPaint) => void;
  /** A shape every point of which is in sight of its first. */
  fan: (order: number, points: readonly W[], paint: StreetPaint) => void;
  /** What's round, or a tree's crown, not quite (`crownShape`): where it isn't told of them itself, a fan. */
  round?: (order: number, at: W, reach: number, crown: { turn: number } | undefined, paint: StreetPaint) => void;
};

/** Numbers as they come, in a buffer that grows. */
class Floats {
  array = new Float64Array(512);
  length = 0;
  push(a: number, b: number) {
    if (this.length + 2 > this.array.length) {
      const next = new Float64Array(this.array.length * 2);
      next.set(this.array);
      this.array = next;
    }
    this.array[this.length++] = a;
    this.array[this.length++] = b;
  }
}

export class MeshBuilder implements Ground {
  /** Each corner's place, from the first's, in units: 64-bit, packed as the mesh is built. */
  private places = new Floats();
  private paints: number[] = [];
  /** The outline's corners' ways out, by corner. */
  private spread: [corner: number, x: number, y: number][] = [];
  /** Indices by draw order. */
  private parts = new Map<number, Indices>();
  private crowns: { order: number; x: number; y: number; reach: number; turn: number; paint: number }[] = [];
  private origin: W | undefined;
  private unit = 2 ** 16;

  private vertex(x: number, y: number, paint: number) {
    const [x0, y0] = (this.origin ??= [x, y]);
    this.places.push((x - x0) * this.unit, (y - y0) * this.unit);
    return this.paints.push(paint) - 1;
  }

  private part(order: number) {
    let part = this.parts.get(order);
    if (!part) this.parts.set(order, (part = new Indices(256)));
    return part;
  }

  strip(order: number, left: readonly W[], right: readonly W[], paint: StreetPaint) {
    const part = this.part(order);
    const id = paintId[paint];
    let before = -1;
    for (let i = 0; i < left.length; i++) {
      const a = this.vertex(left[i][0], left[i][1], id);
      const b = this.vertex(right[i][0], right[i][1], id);
      if (edgePaints.has(paint)) {
        const [dx, dy] = [right[i][0] - left[i][0], right[i][1] - left[i][1]];
        const by = 127 / (Math.hypot(dx, dy) || 1);
        this.spread.push([a, -dx * by, -dy * by], [b, dx * by, dy * by]);
      }
      if (before >= 0) {
        part.triangle(before, before + 1, a);
        part.triangle(a, before + 1, a + 1);
      }
      before = a;
    }
  }

  fan(order: number, points: readonly W[], paint: StreetPaint) {
    const part = this.part(order);
    const id = paintId[paint];
    let first = 0;
    for (let i = 0; i < points.length; i++) {
      const now = this.vertex(points[i][0], points[i][1], id);
      if (!i) first = now;
      else if (i > 1) part.triangle(first, now - 1, now);
    }
  }

  round(order: number, [x, y]: W, reach: number, crown: { turn: number } | undefined, paint: StreetPaint) {
    const [x0, y0] = (this.origin ??= [x, y]);
    this.crowns.push({ order, x: (x - x0) * this.unit, y: (y - y0) * this.unit, reach: reach * this.unit * (crown ? -1 : 1), turn: crown?.turn ?? 0, paint: paintId[paint] });
  }

  get empty() {
    return !this.origin;
  }

  build(key: string): StreetMesh {
    const { origin = [0, 0], unit, paints } = this;
    const count = paints.length;
    const ranges: StreetMesh["ranges"] = [];
    let first = 0;
    const orders = [...this.parts].sort(([a], [b]) => a - b);
    for (const [order, { length }] of orders) {
      ranges.push({ order, first, count: length });
      first += length;
    }
    const indices = count <= 2 ** 16 ? new Uint16Array(first) : new Uint32Array(first);
    for (const [i, [, part]] of orders.entries()) indices.set(part.array.subarray(0, part.length), ranges[i].first);

    const crowns = this.crowns.sort((a, b) => a.order - b.order);
    const roundRanges: StreetMesh["ranges"] = [];
    for (const [i, { order }] of crowns.entries()) {
      const last = roundRanges.at(-1);
      if (last?.order === order) last.count++;
      else roundRanges.push({ order, first: i, count: 1 });
    }
    const { places, rounds } = packPlaces(
      { at: this.places.array, count, origin, unit, paints },
      { at: crowns.flatMap(({ x, y }) => [x, y]), count: crowns.length, origin, unit, paints: crowns.map(({ paint }) => paint), reaches: crowns.map(({ reach }) => reach), turns: crowns.map(({ turn }) => turn) },
    );
    const spread = this.spread.length ? new Int8Array(count * spreadBytes) : undefined;
    for (const [corner, x, y] of this.spread) spread!.set([Math.round(x), Math.round(y)], corner * spreadBytes);
    return { key, ...places, indices, ranges, ...(rounds && { rounds: { bytes: rounds, ranges: roundRanges } }), ...(spread && { spread }) };
  }
}

/** The same drawn on a page: one path for each paint in each order, lowest first, places as they're given. */
export class PathBuilder implements Ground {
  private parts = new Map<string, { order: number; paint: StreetPaint; d: string[] }>();

  /** Shapes in one path may overlap: all turned the same way, none cuts a hole in another. */
  private add(order: number, points: readonly W[], paint: StreetPaint) {
    let area = 0;
    for (const [i, [x, y]] of points.entries()) {
      const [nx, ny] = points[(i + 1) % points.length];
      area += x * ny - nx * y;
    }
    const key = `${order}/${paint}`;
    let part = this.parts.get(key);
    if (!part) this.parts.set(key, (part = { order, paint, d: [] }));
    part.d.push(`M${(area < 0 ? [...points].reverse() : points).map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join("L")}Z`);
  }

  strip(order: number, left: readonly W[], right: readonly W[], paint: StreetPaint) {
    this.add(order, [...left, ...[...right].reverse()], paint);
  }

  fan(order: number, points: readonly W[], paint: StreetPaint) {
    this.add(order, points, paint);
  }

  paths() {
    return [...this.parts.values()].sort((a, b) => a.order - b.order).map(({ order, paint, d }) => ({ key: `${order}/${paint}`, paint, d: d.join("") }));
  }
}

/**
 * The way right of a line at its end, as a unit vector, and how much further
 * along it an edge lies for being cut aslant. Kept in part for `until`
 * metres, where the line swings out of another: its strips lie as that one's
 * do at first, and come round to its own.
 */
export type Turn = { n: W; scale: number; until?: number };
/**
 * How a street's strips lie along its line: how far right of it what's
 * `offset` metres right of it lies at a place, where its kerbs swing out or
 * in, and how its ends are cut, to lie flush with the way it goes on in.
 */
export type Course = { shift?: (at: number, offset: number) => number; start?: Turn; end?: Turn; length: number };

/** A strip along a run, `from` to `to` metres right of it (negative: left). */
export function band(ground: Ground, order: number, run: Run, perMetre: number, from: number, to: number, paint: StreetPaint, course?: Course) {
  if (to - from <= 0) return;
  const shift = course?.shift;
  ribbon(ground, order, run, perMetre, shift ? (i) => [shift(run.at[i], from), shift(run.at[i], to)] : () => [from, to], paint, course);
}

/** A cut some of the way (0–1) from an end's to the line's own there. */
function between(turn: Turn, own: Turn, t: number): Turn {
  const [x, y] = [turn.n[0] + (own.n[0] - turn.n[0]) * t, turn.n[1] + (own.n[1] - turn.n[1]) * t];
  const length = Math.hypot(x, y) || 1;
  return { n: [x / length, y / length], scale: turn.scale + (own.scale - turn.scale) * t };
}

/** Two edges along a run, metres right of it at each of its points, its ends cut as its course has them. */
export function edgesAlong(run: Run, perMetre: number, edges: (index: number) => readonly [number, number], course?: Course): [left: W[], right: W[]] {
  const turns = normals(run.points);
  for (const [turn, far] of [
    [course?.start, (at: number) => at],
    [course?.end, (at: number) => course!.length - at],
  ] as const) {
    if (!turn) continue;
    for (const [i, at] of run.at.entries()) {
      const past = far(at);
      if (past <= 1e-3) turns[i] = turn;
      else if (turn.until && past < turn.until) turns[i] = between(turn, turns[i], past / turn.until);
    }
  }
  const left: W[] = [];
  const right: W[] = [];
  for (let i = 0; i < run.points.length; i++) {
    const point = run.points[i];
    const { n, scale } = turns[i];
    const edge = edges(i);
    const a = edge[0] * perMetre * scale;
    const b = edge[1] * perMetre * scale;
    left.push([point[0] + n[0] * a, point[1] + n[1] * a]);
    right.push([point[0] + n[0] * b, point[1] + n[1] * b]);
  }
  return [left, right];
}
/** A strip along a run whose edges, metres right of it, may differ from point to point. */
export function ribbon(ground: Ground, order: number, run: Run, perMetre: number, edges: (index: number) => readonly [number, number], paint: StreetPaint, course?: Course) {
  ground.strip(order, ...edgesAlong(run, perMetre, edges, course), paint);
}

/**
 * A line of dashes along a run, measured from the street's start so they
 * carry on across tiles; or along a stretch of it, as many whole ones as
 * there's room for, a gap's half before the first and after the last.
 */
export function dashes(
  ground: Ground,
  order: number,
  run: Run,
  perMetre: number,
  [from, to]: readonly [number, number],
  [dash, gap]: readonly [number, number],
  paint: StreetPaint,
  course?: Course,
  along?: Stretch,
  /** Dashes left out, by how far along their middle lies. */
  skips?: (at: number) => boolean,
) {
  const start = run.at[0];
  const end = lengthOf(run);
  const count = along ? Math.floor((along[1] - along[0]) / (dash + gap)) : Infinity;
  const first = along ? along[0] + (along[1] - along[0] - count * (dash + gap) + gap) / 2 : 0;
  for (let k = Math.max(0, Math.floor((start - first) / (dash + gap))); k < count; k++) {
    const d = first + k * (dash + gap);
    if (d >= end) break;
    if (skips?.(d + dash / 2)) continue;
    const piece = slice(run, Math.max(start, d), Math.min(end, d + dash));
    if (piece) band(ground, order, piece, perMetre, from, to, paint, course);
  }
}

/** A convex shape in metres: `u` ahead, `v` to the right. */
export type Shape = [u: number, v: number][];

/** Shapes in metres, set down at a place. */
export function shape(ground: Ground, order: number, at: W, dir: W, perMetre: number, shapes: readonly Shape[], paint: StreetPaint) {
  const right = rightOf(dir);
  for (const one of shapes)
    ground.fan(
      order,
      one.map(([u, v]): W => [at[0] + (dir[0] * u + right[0] * v) * perMetre, at[1] + (dir[1] * u + right[1] * v) * perMetre]),
      paint,
    );
}

/** A bar from one place to another, `half` metres either side of the line between them. */
export function bar([u0, v0]: readonly [number, number], [u1, v1]: readonly [number, number], half: number): Shape[] {
  const length = Math.hypot(u1 - u0, v1 - v0) || 1;
  const [nu, nv] = [(-(v1 - v0) / length) * half, ((u1 - u0) / length) * half];
  return [
    [
      [u0 - nu, v0 - nv],
      [u0 + nu, v0 + nv],
      [u1 + nu, v1 + nv],
      [u1 - nu, v1 - nv],
    ],
  ];
}
/** An arrow's head: from the middle of its base the way it points, `size` long. */
function tip([u, v]: readonly [number, number], [du, dv]: readonly [number, number], size: number): Shape[] {
  const half = size * 0.42;
  return [
    [
      [u - dv * half, v + du * half],
      [u + dv * half, v - du * half],
      [u + du * size, v + dv * size],
    ],
  ];
}

/** An arrow as painted in a lane, some 4 m long, for the ways on from it (`turn:lanes`' names). */
function arrowFor(turns: readonly string[]): Shape[] {
  const ways = turns.map((turn) => turn.replace("merge_to_", "slight_").replace("sharp_", ""));
  const ahead = ways.includes("through") || !ways.some((way) => /left|right/.test(way));
  const out = bar([-2, 0], [ahead ? 0.9 : 0.15, 0], 0.09);
  if (ahead) out.push(...tip([0.8, 0], [1, 0], 1.3));
  for (const way of new Set(ways)) {
    const side = way.endsWith("left") ? -1 : way.endsWith("right") ? 1 : 0;
    if (!side) continue;
    if (way.startsWith("slight")) out.push(...bar([0.1, 0], [0.7, 0.35 * side], 0.09), ...tip([0.65, 0.32 * side], [0.86, 0.5 * side], 1));
    else out.push(...bar([0.1, -0.09 * side], [0.1, 0.5 * side], 0.13), ...tip([0.1, 0.45 * side], [0, side], 0.95));
  }
  return out;
}
const arrows = new Map<string, Shape[]>();
export function arrowOf(turns: string) {
  let made = arrows.get(turns);
  if (!made) arrows.set(turns, (made = arrowFor(turns.split(";"))));
  return made;
}
/** A cyclist's bicycle as painted in a cycle lane, some 2 m long, seen by who rides over it: its wheels to the left and right, its bars ahead. */
export const bicycle: Shape[] = (() => {
  const ring = (v: number): Shape[] =>
    Array.from({ length: 10 }, (_, k) => {
      const [a, b] = [(k / 10) * Math.PI * 2, ((k + 1) / 10) * Math.PI * 2];
      const at = (angle: number, reach: number): [number, number] => [-0.35 + Math.sin(angle) * reach * 1.35, v + Math.cos(angle) * reach];
      return [at(a, 0.2), at(b, 0.2), at(b, 0.3), at(a, 0.3)];
    });
  const [back, front, seat, head, crank]: [number, number][] = [
    [-0.35, -0.42],
    [-0.35, 0.42],
    [0.35, -0.16],
    [0.42, 0.26],
    [-0.32, -0.02],
  ];
  return [
    ...ring(back[1]),
    ...ring(front[1]),
    ...[
      [back, seat],
      [seat, crank],
      [crank, head],
      [seat, head],
      [back, crank],
      [front, [0.72, 0.2]],
      [[0.72, 0.2], [0.72, 0.42]],
      [[0.5, -0.28], [0.5, -0.06]],
    ].flatMap(([a, b]) => bar(a as [number, number], b as [number, number], 0.055)),
  ];
})();
/** "BUSS" as painted in a bus lane, its letters drawn out along it to be read from a driver's seat. */
const bus: Shape[] = (() => {
  const letters: Record<string, [number, number, number, number][]> = {
    B: [[0, 0, 1, 0], [1, 0, 1, 0.85], [0.52, 0, 0.52, 0.9], [0, 0, 0, 0.9], [1, 0.85, 0.52, 0.85], [0.52, 0.92, 0, 0.92]],
    U: [[0, 0, 1, 0], [0, 1, 1, 1], [0, 0, 0, 1]],
    S: [[1, 0, 1, 1], [0.52, 0, 1, 0], [0.52, 0, 0.52, 1], [0, 1, 0.52, 1], [0, 0, 0, 1]],
  };
  const [tall, wide, step] = [3.2, 0.42, 0.7];
  return [..."BUSS"].flatMap((letter, i) =>
    letters[letter].flatMap(([u0, v0, u1, v1]) => {
      const at = (u: number, v: number): [number, number] => [(u - 0.5) * tall, (i - 1.5) * step + (v - 0.5) * wide];
      const [a, b] = [at(u0, v0), at(u1, v1)];
      // Strokes across it broader, drawn out as the letters are.
      return u0 === u1 ? bar([a[0], a[1] - 0.06], [b[0], b[1] + 0.05], 0.12) : bar(a, b, 0.05);
    }),
  );
})();
export const scaled = (shapes: readonly Shape[], k: number): Shape[] => shapes.map((one) => one.map(([u, v]) => [u * k, v * k]));

/** A round, `radius` metres about a place. */
export function disc(ground: Ground, order: number, [x, y]: W, perMetre: number, radius: number, sides: number, paint: StreetPaint) {
  ground.fan(
    order,
    Array.from({ length: sides }, (_, i): W => {
      const angle = (i / sides) * Math.PI * 2;
      return [x + Math.cos(angle) * radius * perMetre, y + Math.sin(angle) * radius * perMetre];
    }),
    paint,
  );
}
const crowns = [2, 2.7, 2.2, 3, 2.4, 2.8, 2.1];
/** How far out a crown reaches one way, as a share of its reach: its boughs in fives and in sevens, so it's never a five-sided thing. */
export const crownAt = (angle: number, turn: number) => 1 + 0.016 * Math.sin(angle * 5 + turn) + 0.014 * Math.sin(angle * 7 + turn * 2);
/** A crown seen from above: nearly round, as its boughs are, and turned its own way. The map draws the same in its shader (gl-map/streets.ts). */
function crownShape([x, y]: W, reach: number, sides: number, turn: number): W[] {
  return Array.from({ length: sides }, (_, i): W => {
    const angle = (i / sides) * Math.PI * 2;
    const out = reach * crownAt(angle, turn);
    return [x + Math.cos(angle) * out, y + Math.sin(angle) * out];
  });
}
export function plant(ground: Ground, layer: number, at: W, perMetre: number, seed: number, grown = 1) {
  const spun = Math.abs(Math.round(seed));
  const crown = crowns[spun % crowns.length] * grown;
  if (ground.round) ground.round(orderOf(layer, "trees"), at, crown * perMetre, { turn: spun }, "tree");
  else ground.fan(orderOf(layer, "trees"), crownShape(at, crown * perMetre, 24, spun), "tree");
}

const raisedPaint: Partial<Record<Lane["kind"], StreetPaint>> = {
  walk: "walk",
  plaza: "plaza",
  platform: "plaza",
  edge: "edge",
  green: "green",
  median: "median",
  buffer: "median",
  cycleway: "cycleway",
  noise: "wall",
  unknown: "unknown",
};
export const raisedPaintOf = (lane: Lane) => (lane.kind === "cycleway" && lane.shared ? "shared" : raisedPaint[lane.kind]);
const carriagePaint: Partial<Record<Lane["kind"], StreetPaint>> = {
  cycle: "cycle",
  bus: "bus",
  parking: "parking",
  tram: "track",
};
const motor = new Set<Lane["kind"]>(["car", "bus"]);
const traffic = new Set<Lane["kind"]>(["car", "bus", "cycle", "tram"]);
export const raised = (lane: Lane) => !kindInfo[lane.kind].carriageway;

/**
 * Which of a street's lanes take an arrow for their way: where it isn't
 * told by the side they're on. All of them on a one-way street; on a
 * two-way one, only a lane that runs against its side's traffic.
 */
export function needsArrow(lanes: readonly Lane[]): boolean[] {
  // A motorway has none painted.
  if (lanes.some((lane) => lane.kind === "shoulder")) return lanes.map(() => false);
  const ways = new Set(lanes.flatMap((lane) => (motor.has(lane.kind) && lane.dir ? [lane.dir] : [])));
  const oneWay = ways.size === 1 && !ways.has("both");
  // Where the traffic one way gives over to the other's: at the yellow line.
  const divide = lanes.findIndex((lane) => motor.has(lane.kind) && lane.dir === "forward");
  return lanes.map((lane, index) => {
    if (!traffic.has(lane.kind) || lane.kind === "tram" || !lane.dir || lane.dir === "both") return false;
    if (oneWay) return true;
    if (!ways.size || divide < 0) return !motor.has(lane.kind);
    return lane.dir !== (index < divide ? "backward" : "forward");
  });
}

/** A street's strips to lay along a run, and what's left out where. */
export type Laid = {
  layer: number;
  run: Run;
  perMetre: number;
  lanes: readonly Lane[];
  /** Where on the strips the run lies, from their left edge. */
  centre: number;
  gaps: Gaps;
  /** A kerb runs along its carriageway. */
  kerbed: boolean;
  /** Its lanes are painted: the yellow line, and those between lanes. */
  painted: boolean;
  turns?: Turns;
  /** How far the whole street goes, of which the run is a part. */
  length: number;
  /** How far past its end each way the street goes on in others before it comes to a junction. */
  toJunction?: { forward: number; backward: number };
  /** How its strips lie along it, where they're led aside or its ends are cut aslant. */
  course?: Course;
  /** A driveway: quieter, and level with the sidewalk that runs on over it. */
  low?: boolean;
  /** Its rails are drawn already, as tracks of their own. */
  tracked?: boolean;
  /** Driven fast: its dashes are longer and farther apart, its arrows larger, and its shoulders told from its lanes. */
  fast?: boolean;
  /** How much broader its lines are than painted, in a drawing too small for them. */
  bold?: number;
  /** One of a project's drawn roads: a street that comes in on one side breaks the edge line and the shoulder there alone, and what opens along it does so with a round end, no line painted by it till it's broad enough. */
  drawn?: boolean;
  /** Where a lane has so little left of it, or turns, that no line's painted along it, by its place among the strips. */
  shut?: ReadonlyMap<number, readonly Stretch[]>;
};

/** Over how many metres a shoulder comes in to its kerb where it stops. */
const shoulderEnd = 6;
/** Half a guard rail's width as it's drawn, in metres: broader than it is, to be seen. */
export const guardHalf = 0.17;
type EdgeCut = NonNullable<Gaps["cuts"]>["left"];
/** The parts of a run outside its gaps, too short ones left out. */
export const parts = (run: Run, gaps: readonly Stretch[]) =>
  outside(run, gaps).flatMap(([from, to]) => (to - from > 0.3 ? (slice(run, from, to) ?? []) : []));

/** The least of a lane's paint left between two junctions, or from one to where the way ends, in metres: less is a scrap. */
const [scrap, stub, busStub] = [8, 4, 15];
/** The same for an edge line past a crossing. */
const edgeStub = 14;
/** `parts` without scraps: what's left of the whole street between two gaps, too short to tell what it is. */
const painted = (run: Run, gaps: readonly Stretch[], length: number, shortest?: number) =>
  outside({ points: [], at: [0, length] }, gaps).flatMap(([from, to]): Painted[] => {
    const least = shortest ?? (from > 0 && to < length ? scrap : from > 0 || to < length ? stub : 0.3);
    const piece = to - from >= least && slice(run, from, to);
    return piece ? [{ ...piece, whole: [from, to] }] : [];
  });
/** A piece of a run, and the stretch of the whole street it's of. */
type Painted = Run & { whole: Stretch };

const endsRound = new Set<Lane["kind"]>(["green", "median", "buffer"]);
/** Lays a street's strips along a run, with all that's on them. */
export function layStreet(ground: Ground, { layer, run, perMetre, lanes, centre, gaps, kerbed, painted: marked, turns, length, toJunction, course, low, tracked, fast, bold = 1, shut: told, drawn }: Laid) {
  if (!lanes.length) return;
  const strips = laneOffsets(lanes, centre);
  /** A motorway's edge lines are broader than a ramp's or a two-way road's. */
  const broad = lanes.some((lane) => lane.kind === "shoulder" && lane.width >= 1.75);
  const order = (phase: StreetPhase) => orderOf(layer, phase);
  const lay = (phase: StreetPhase, piece: Run, from: number, to: number, paint: StreetPaint) => band(ground, order(phase), piece, perMetre, from, to, paint, course);
  const dashed = (phase: StreetPhase, piece: Painted, at: number, half: number, pattern: readonly [number, number], paint: StreetPaint) =>
    dashes(ground, order(phase), piece, perMetre, [at - half, at + half], pattern, paint, course, piece.whole);

  // Raised strips, and under all that's on it the carriageway's asphalt,
  // whole; those within it, a median, over its asphalt, a kerb round them.
  const whole = gaps.ground.length ? parts(run, gaps.ground) : [run];
  const carriage = strips.filter(({ lane }) => !raised(lane));
  const { cuts, marks } = gaps;
  const clear = painted(run, cuts ? [...gaps.paint, ...cuts.merged] : gaps.paint, length);
  /** What's left of its middle: on its right, or on its left. */
  const across = carriage.length ? (carriage[0].from + carriage[carriage.length - 1].to) / 2 : 0;
  for (const { lane, from, to } of strips) {
    const paint = raisedPaintOf(lane);
    if (!paint) continue;
    const within = carriage.length > 0 && from >= carriage[0].from && to <= carriage[carriage.length - 1].to;
    // What grows along one of a project's streets, and what's no one's to walk on, ends round short of a street that comes in, paving on past it.
    if (drawn && !within && endsRound.has(lane.kind)) {
      const mouths = ((from + to) / 2 < across ? gaps.left : gaps.right)?.lines ?? [];
      for (const piece of whole) lay("ground", piece, from, to, "walk");
      for (const piece of parts(run, mouths.map(([a, b]): Stretch => [a - 3, b + 3]))) layEnded(piece, from, to, paint);
      continue;
    }
    const own = gaps.feet && !within ? parts(run, [...gaps.ground, ...((from + to) / 2 < across ? gaps.feet.left : gaps.feet.right)]) : whole;
    // A drawn street's green or path between its lanes stops for what comes in on its own side alone, the one down its middle for all, its ends round.
    if (drawn && within && to - from > 1.2) {
      const off = (from + to) / 2 - across;
      const sided = Math.abs(off) < (to - from) / 2 ? undefined : off < 0 ? gaps.left : gaps.right;
      const atEnds = gaps.paint.filter(([a, b]) => a < 1 || b > length - 1);
      for (const piece of parts(run, sided ? [...sided.lines, ...atEnds] : gaps.paint)) {
        if ([piece.at[0], lengthOf(piece)].some((at) => aside(at, to) - aside(at, from) < 1.2)) layOpening(piece, from, to, paint);
        else {
          layEnded(piece, from, to, "kerb", "paint");
          layEnded(piece, from, to, paint, "paint", kerbWidth);
        }
      }
      continue;
    }
    for (const piece of within ? clear : own) {
      if (!within) {
        lay("ground", piece, from, to, paint);
        continue;
      }
      lay("paint", piece, from, to, "kerb");
      // Its kerb as broad however broad it is there.
      ribbon(ground, order("paint"), piece, perMetre, (i) => {
        const [a, b] = [aside(piece.at[i], from), aside(piece.at[i], to)];
        const inset = Math.min(kerbWidth, (b - a) / 4);
        return [a + inset, b - inset];
      }, paint, course);
    }
  }
  if (carriage.length) {
    const [from, to] = [carriage[0].from, carriage[carriage.length - 1].to];
    if (kerbed && gaps.feet) {
      for (const piece of parts(run, gaps.feet.left)) lay("kerb", piece, from - kerbWidth, across, "kerb");
      for (const piece of parts(run, gaps.feet.right)) lay("kerb", piece, across, to + kerbWidth, "kerb");
    } else if (kerbed) for (const piece of whole) lay("kerb", piece, from - kerbWidth, to + kerbWidth, "kerb");
    lay(low ? "ground" : "asphalt", run, from, to, low ? "drive" : "asphalt");
  }

  // What each side's strips stop for, where a street comes in on one alone;
  // a street of buses alone is one colour, and stops whole.
  const busesAlone = carriage.length > 0 && carriage.every(({ lane }) => lane.kind === "bus" || lane.kind === "tram" || raised(lane));
  /** Where a drawn road's lane has too little left of it for a line by it. */
  const shut = drawn && course?.shift ? new Map(strips.flatMap(({ lane, from, to }, i): [number, readonly Stretch[]][] => {
    const closed = raised(lane) || to - from < 2 ? [] : stretchesWhere(lengthOf(run) - run.at[0], 2, 0.3, (far) => aside(run.at[0] + far, to) - aside(run.at[0] + far, from) < 1.6).map(([a, b]): Stretch => [a + run.at[0], b + run.at[0]]);
    return closed.length ? [[i, closed]] : [];
  })) : told;
  /** An edge line isn't painted on past a crossing for the few metres to the junction it's at. */
  const pastCrossing = ({ whole: [from, to] }: Painted) => to - from < edgeStub && (gaps.zebras ?? []).some((zebra) => Math.abs(zebra[1] - from) < 0.6 || Math.abs(zebra[0] - to) < 0.6);
  const sideOf = (side: SideGaps | undefined, cut?: EdgeCut) => ({
    halts: side?.strips ?? gaps.paint,
    strips: cuts?.merged.length ? painted(run, [...(side?.strips ?? []), ...cuts.merged], length) : side ? painted(run, busesAlone ? [...(gaps.left?.strips ?? []), ...(gaps.right?.strips ?? [])] : side.strips, length) : clear,
    lines: side ? painted(run, side.lines, length) : clear,
    bays: painted(run, side?.bays ?? gaps.bays, length),
    // On past a side street, but not over a crossing's stripes.
    broken: side ? painted(run, [...side.strips, ...(gaps.zebras ?? [])], length) : [],
    // Its edge line, and where a slip road joins over it, dashed.
    edge: (drawn || side?.joins.length || cuts ? painted(run, [...((drawn && side?.lines) || gaps.paint), ...(side?.joins ?? []), ...(cut?.none ?? []), ...(cut?.dashed ?? [])], length, 0.3) : clear).filter((piece) => !pastCrossing(piece)),
    joins: [...(side?.joins ?? []), ...(cut?.dashed ?? [])].flatMap(([from, to]) => slice(run, from, to) ?? []),
    /** Where its shoulder is one, not another road's lanes. */
    shoulder: (drawn || cuts ? painted(run, [...((drawn && side?.lines) || gaps.paint), ...(cut?.plain ?? [])], length, 0.3) : clear).filter((piece) => !pastCrossing(piece)),
  });
  const [left, right] = [sideOf(gaps.left, cuts?.left), sideOf(gaps.right, cuts?.right)];
  const arrowed = needsArrow(lanes);
  /** A cycle lane against a one-way street's traffic keeps its arrow; one along it has the bicycle alone. */
  const against = (one: Lane) => !lanes.some((lane) => motor.has(lane.kind) && (lane.dir === one.dir || lane.dir === "both"));
  for (const [index, { lane, from, to }] of strips.entries()) {
    const middle = (from + to) / 2;
    const side = middle < across ? left : right;
    const paint = carriagePaint[lane.kind];
    const halts = gaps.stops?.get(index);
    /** Where it's painted in its colour. */
    const coloured = paint ? (lane.kind === "parking" ? side.bays : drawn && lane.kind === "tram" ? [{ ...run, whole: [0, length] as Stretch }] : halts ? painted(run, [...side.halts, ...halts], length) : side.strips).filter((piece) => lane.kind !== "bus" || fast || piece.whole[1] - piece.whole[0] >= busStub || length < busStub) : [];
    if (paint) for (const piece of coloured) lay("paint", piece, from, to, paint);

    if (lane.kind === "shoulder") for (const piece of side.shoulder) layShoulder(piece, from, to, middle < across);

    // A guard rail down a median.
    if (lane.barrier) for (const piece of clear) ribbon(ground, order("lines"), piece, perMetre, (i) => [aside(piece.at[i], middle) - guardHalf * bold, aside(piece.at[i], middle) + guardHalf * bold], "guard", course);

    const next = strips[index + 1];
    const closed = [...(shut?.get(index) ?? []), ...(shut?.get(index + 1) ?? [])];
    /** What's painted between it and the next, but where there's little left of either. */
    const painting = (pieces: readonly Painted[]) => (closed.length ? pieces.flatMap((piece) => parts(piece, closed).map((part): Painted => ({ ...part, whole: piece.whole }))) : pieces);
    // A motorway's lanes end at a solid line, yellow on the driver's left.
    const edge = next && marked && (lane.kind === "shoulder" || next.lane.kind === "shoulder") ? lineBetween(lane, next.lane) : undefined;
    if (edge) {
      const along = to < across ? left : right;
      const half = (broad ? 0.13 : 0.09) * bold;
      for (const piece of painting(along.edge)) lay("lines", piece, to - half, to + half, edge === "yellow" ? "centre" : "line");
      for (const piece of along.joins) dashes(ground, order("lines"), piece, perMetre, [to - 0.13 * bold, to + 0.13 * bold], [1, 1], "line", course);
    }
    // Lines between lanes: yellow between the two ways (as Norway marks
    // them), white between lanes the same way, a solid one by a cycle lane
    // and a broad one by a bus lane, broken past a side street.
    if (next && traffic.has(lane.kind) && traffic.has(next.lane.kind)) {
      const beside = (kind: Lane["kind"]) => lane.kind === kind || next.lane.kind === kind;
      const opposite = lane.dir && next.lane.dir && lane.dir !== "both" && next.lane.dir !== "both" && lane.dir !== next.lane.dir;
      const along = to < across ? left : right;
      // One by a lane that ends there ends with it.
      const ending = [...(gaps.stops?.get(index) ?? []), ...(gaps.stops?.get(index + 1) ?? [])];
      const till = (all: readonly Painted[]) => {
        const pieces = painting(all);
        return ending.length ? pieces.flatMap((piece) => parts(piece, ending).map((part): Painted => ({ ...part, whole: piece.whole }))) : pieces;
      };
      if (beside("cycle")) {
        for (const piece of till(along.lines)) lay("lines", piece, to - 0.1, to + 0.1, "line");
        for (const piece of till(along.broken)) dashed("lines", piece, to, 0.1, [1, 1], "line");
      } else if (!marked) {
        // Nothing painted between them.
      } else if (opposite) for (const piece of painting(clear)) dashed("lines", piece, to, 0.11 * bold, fast ? [3 * bold, 9 * bold] : [3 * bold, 3 * bold], "centre");
      else if (marks?.get(index)) markLane(marks.get(index)!, to);
      else if (fast && beside("bus") && lane.kind !== next.lane.kind) for (const piece of till(along.lines)) dashed("lines", piece, to, 0.13, [2, 2], "line");
      else if (beside("bus") && lane.kind !== next.lane.kind) for (const piece of till(along.lines)) lay("lines", piece, to - 0.15, to + 0.15, "line");
      else if (motor.has(lane.kind) && motor.has(next.lane.kind)) for (const piece of painting(clear)) dashed("lines", piece, to, 0.09 * bold, [3 * bold, (fast ? 9 : 6) * bold], "line");
    }
    // A two-way cycleway's middle line.
    if (lane.kind === "cycleway" && lane.dir === "both" && !lane.shared && to - from >= 2.2) for (const piece of clear) dashed("lines", piece, middle, 0.05, [1, 1], "line");
    // Parking bays: a car's length apart along the street, its width where they stand across it.
    if (lane.kind === "parking")
      for (const piece of side.bays) {
        const step = to - from > 3.5 ? 2.5 : 5.5;
        for (let d = Math.ceil(piece.at[0] / step) * step; d < lengthOf(piece); d += step) {
          const { at, dir } = placeAt(piece, d);
          shape(ground, order("detail"), at, dir, perMetre, bar([0, aside(d, from)], [0, aside(d, to)], 0.06), "line");
        }
      }
    // An arrow every 40 m where the way isn't told by the side, nor by those painted for its turns.
    if (arrowed[index] && (lane.kind !== "cycle" || against(lane)) && to - from >= 1.2 && !(motor.has(lane.kind) && lane.dir !== "both" && turns?.[lane.dir!]))
      for (const piece of motor.has(lane.kind) ? clear : side.lines)
        for (let d = Math.ceil((piece.at[0] - 12) / 40) * 40 + 15; d < lengthOf(piece) - 3; d += 40) {
          if (d < piece.at[0] + 3 || !open(d, from, to)) continue;
          put(piece, d, middle, lane.dir!, scaled(arrowOf("through"), lane.kind === "cycle" ? 0.55 : 0.85));
        }
    // What a lane is for: a bicycle in a cycle lane, "BUSS" in a bus lane,
    // every 40 m, between the arrows; the other way's half way between.
    if ((lane.kind === "cycle" || (lane.kind === "bus" && !lane.rails)) && to - from >= (lane.kind === "bus" ? 2.75 : 1))
      for (const piece of side.lines)
        for (let d = Math.ceil((piece.at[0] - 32) / 40) * 40 + (lane.dir === "backward" ? 15 : 35); d < lengthOf(piece) - 3; d += 40) {
          if (d < piece.at[0] + 3 || !open(d, from, to) || !coloured.some((one) => d > one.at[0] && d < lengthOf(one))) continue;
          put(piece, d, middle, lane.dir === "backward" ? "backward" : "forward", lane.kind === "bus" ? bus : bicycle, "marks");
        }
    // The tram's rails, in its own track or a lane it shares.
    if ((lane.kind === "tram" || lane.rails) && !tracked) rails(ground, order("detail"), run, perMetre, middle, course);
    // Trees down a green strip.
    if (lane.kind === "green" && lane.trees)
      for (const piece of drawn ? parts(run, ((from < across ? gaps.left : gaps.right)?.lines ?? []).map(([a, b]): Stretch => [a - 6, b + 6])) : whole)
        for (let d = Math.ceil((piece.at[0] - 1) / 9) * 9 + 4; d < lengthOf(piece) - 2; d += 9) {
          const { at, dir } = placeAt(piece, d);
          const out = rightOf(dir);
          plant(ground, layer, [at[0] + out[0] * aside(d, middle) * perMetre, at[1] + out[1] * aside(d, middle) * perMetre], perMetre, d / 9);
        }
  }

  // The arrows painted before a junction, in each lane that way, again
  // some way back where the street is long enough, from way to way of it.
  for (const way of ["forward", "backward"] as const) {
    const told = turns?.[way];
    if (!told) continue;
    const lanesThatWay = strips.filter(({ lane }) => motor.has(lane.kind) && lane.dir === way);
    if (way === "backward") lanesThatWay.reverse();
    if (told.length !== lanesThatWay.length) continue;
    const stop = outside({ points: [], at: [0, length] }, gaps.paint)
      .filter(([from, to]) => to - from > 6)
      .at(way === "forward" ? -1 : 0);
    if (!stop) continue;
    const past = toJunction?.[way] ?? 0;
    for (const back of fast ? [30, 90, 150] : [5, 25, 60]) {
      // From where it stops for the junction, or as far short of it past the way's end as another stops.
      const before = past ? back + (fast ? 0 : 8) - past : back;
      if (before < 0) continue;
      const d = way === "forward" ? stop[1] - before : stop[0] + before;
      if (d < run.at[0] || d >= lengthOf(run) || d < stop[0] + 3 || d > stop[1] - 3) continue;
      for (const [i, { from, to }] of lanesThatWay.entries())
        if (told[i] && told[i] !== "none" && open(d, from, to)) put(run, d, (from + to) / 2, way, fast ? scaled(arrowOf(told[i]), 1.5) : arrowOf(told[i]));
    }
  }

  /** A strip whose ends are round where it's cut short. */
  function layEnded(piece: Run, from: number, to: number, paint: StreetPaint, phase: StreetPhase = "ground", within = 0) {
    const [start, end] = [piece.at[0], lengthOf(piece)];
    const [cutAtStart, cutAtEnd] = [start > run.at[0] + 0.01, end < lengthOf(run) - 0.01];
    const reach = Math.max(0.05, Math.min((to - from) / 2, 2.5, (end - start) / 2));
    const steps = [0.04, 0.15, 0.32, 0.55, 0.8, 1].map((share) => share * reach);
    const round = denser(piece, [...(cutAtStart ? steps.map((far) => start + far) : []), ...(cutAtEnd ? steps.map((far) => end - far) : [])]);
    ribbon(ground, order(phase), round, perMetre, (i) => {
      const far = Math.min(cutAtStart ? round.at[i] - start : Infinity, cutAtEnd ? end - round.at[i] : Infinity) - within;
      const inset = within + (far >= reach ? 0 : reach - Math.sqrt(Math.max(0, reach * reach - (reach - Math.max(0, far)) ** 2)));
      const [a, b] = [aside(round.at[i], from), aside(round.at[i], to)];
      return [Math.min((a + b) / 2, a + inset), Math.max((a + b) / 2, b - inset)];
    }, paint, course);
  }
  /** What parts a road's ways where it opens from nothing or runs out: within its kerb, its end round. */
  function layOpening(piece: Run, from: number, to: number, paint: StreetPaint) {
    const least = 0.5;
    const half = (at: number, inset: number) => {
      const wide = (aside(at, to) - aside(at, from)) / 2;
      return wide > least ? Math.max(0, Math.sqrt(wide * wide - least * least) - inset) : 0;
    };
    const turns = stretchesWhere(lengthOf(piece) - piece.at[0], 1, 0.05, (far) => half(piece.at[0] + far, 0) > 0).map(([a, b]): Stretch => [a + piece.at[0], b + piece.at[0]]);
    for (const [a, b] of turns) {
      // Closest where it turns most.
      const round = [0.05, 0.15, 0.35, 0.7, 1.2, 2, 3, 4.5, 6.5];
      const run = slice(denser(piece, [...round.map((far) => a + far), ...round.map((far) => b - far)].filter((at) => at > a && at < b)), a, b);
      if (!run) continue;
      for (const [inset, one] of [[0, "kerb"], [kerbWidth, paint]] as const)
        ribbon(ground, order("paint"), run, perMetre, (i) => {
          const [middle, by] = [(aside(run.at[i], from) + aside(run.at[i], to)) / 2, half(run.at[i], inset)];
          return [middle - by, middle + by];
        }, one, course);
    }
  }
  /** A shoulder, drawn in to its kerb where it stops for a junction or another road, rather than cut across. */
  function layShoulder(piece: Run, from: number, to: number, left: boolean) {
    const [start, end] = [piece.at[0], lengthOf(piece)];
    const [cutAtStart, cutAtEnd] = [start > run.at[0] + 0.01, end < lengthOf(run) - 0.01];
    if (!cutAtStart && !cutAtEnd) return lay("paint", piece, from, to, "shoulder");
    // Between a junction and the next close by, all of it coming in: none.
    if (end - start < shoulderEnd * 2) return;
    const over = Math.min(shoulderEnd, (end - start) / 2);
    const whole = denser(piece, [...(cutAtStart ? [start + over] : []), ...(cutAtEnd ? [end - over] : [])]);
    const share = (at: number) => Math.min(1, cutAtStart ? (at - start) / over : 1, cutAtEnd ? (end - at) / over : 1);
    const edges = (i: number): [number, number] => {
      const at = whole.at[i];
      const [a, b] = [aside(at, from), aside(at, to)];
      const by = (b - a) * (1 - share(at));
      return left ? [a, b - by] : [a + by, b];
    };
    ribbon(ground, order("paint"), whole, perMetre, edges, "shoulder", course);
  }
  /** The line that parts a lane for leaving a fast road, or coming in on it, from the others: whole by where they part, broad and dashed before that. */
  function markLane({ solid, broad: dashedAt }: LaneMark, at: number) {
    for (const [from, to] of solid) for (const piece of parts(run, [...gaps.paint, [-Infinity, from], [to, Infinity]])) lay("lines", piece, at - 0.13 * bold, at + 0.13 * bold, "line");
    const taken = [...solid, ...dashedAt];
    for (const [from, to] of dashedAt) for (const piece of painted(run, [...gaps.paint, [-Infinity, from], [to, Infinity]], length)) dashed("lines", piece, at, 0.13 * bold, [2 * bold, 2 * bold], "line");
    for (const piece of painted(run, [...gaps.paint, ...taken], length)) dashed("lines", piece, at, 0.09 * bold, [3 * bold, 9 * bold], "line");
  }
  /** Whether a lane's as good as whole there, not still opening or closing. */
  function open(d: number, from: number, to: number) {
    return aside(d, to) - aside(d, from) > (to - from) * 0.75;
  }
  /** How far right of the line what's `offset` right of it lies there. */
  function aside(d: number, offset: number) {
    return course?.shift ? course.shift(d, offset) : offset;
  }
  function put(piece: Run, d: number, offset: number, way: LaneDirection, arrow: readonly Shape[], phase: StreetPhase = "detail") {
    const { at, dir } = placeAt(piece, d);
    const out = rightOf(dir);
    const by = aside(d, offset) * perMetre;
    const spot: W = [at[0] + out[0] * by, at[1] + out[1] * by];
    shape(ground, order(phase), spot, way === "forward" ? dir : [-dir[0], -dir[1]], perMetre, arrow, "line");
  }
}

/** A track's two rails, standard gauge, about `middle`. */
export function rails(ground: Ground, order: number, run: Run, perMetre: number, middle: number, course?: Course) {
  for (const side of [-0.72, 0.72]) band(ground, order, run, perMetre, middle + side - 0.07, middle + side + 0.07, "rail", course);
}

/**
 * A road under the ground, seen through it: its width faintly, its edges
 * dashed, but `inside` another it runs into, and a wall across it at a portal.
 */
export function layTunnel(
  ground: Ground,
  run: Run,
  perMetre: number,
  [from, to]: readonly [number, number],
  { fill, edges, portals, inside, edge = "portal" }: { /** The orders its faint width and its edges are drawn in. */ fill: number; edges: number; portals: readonly number[]; inside: (at: W) => boolean; /** What its edges are painted as. */ edge?: StreetPaint },
) {
  band(ground, fill, run, perMetre, from, to, "tunnel");
  for (const side of [from, to]) {
    const skips = (d: number) => {
      const { at, dir } = placeAt(run, d);
      const out = rightOf(dir);
      return inside([at[0] + out[0] * side * perMetre, at[1] + out[1] * side * perMetre]);
    };
    const half = edge === "portal" ? 0.35 : 0.15;
    dashes(ground, edges, run, perMetre, [side - half, side + half], [5, 3.5], edge, undefined, undefined, skips);
  }
  for (const at of portals) {
    const spot = placeAt(run, at);
    shape(ground, edges, spot.at, spot.dir, perMetre, bar([0, from - 1], [0, to + 1], 0.7), "wall");
  }
}

/** How far out of a tunnel's mouth it darkens, layer by layer, closer in to it, for no step of it to be seen; and how far the walls to each side of it reach, in metres. */
export const darkness = Array.from({ length: 16 }, (_, i) => 19 * (1 - i / 16) ** 1.7);
const wings = 16;
/** A tunnel's mouth, on the road out of it (`at`: where along that it is, `ahead`: the way out, `before`: how far it is to a junction's corners): the road grows dark in towards it between two walls, a lintel across it over all. */
export function layMouth(ground: Ground, order: (phase: StreetPhase) => number, road: { run: Run; perMetre: number; kerbs: readonly [number, number]; course?: Course }, at: number, ahead: 1 | -1, open: (at: W) => boolean, before = Infinity) {
  const { run, perMetre, kerbs, course } = road;
  const out = (far: number) => slice(run, ahead === 1 ? at : at - far, ahead === 1 ? at + far : at);
  // A short way in under a lid, right by a junction, has less room for it.
  const room = Math.min(1, lengthOf(run) / 30, before / darkness[0]);
  for (const far of darkness) {
    const piece = out(far * room);
    if (piece) band(ground, order("detail"), piece, perMetre, kerbs[0], kerbs[1], "mouth", course);
  }
  for (const [i, side] of kerbs.entries()) {
    const by = i ? 1 : -1;
    // As far as there's no other road beside it.
    let far = 0;
    for (; far < Math.min(wings, before); far += 2) {
      const { at: here, dir } = placeAt(run, at + ahead * far);
      const right = rightOf(dir);
      const past = ((course?.shift ? course.shift(at + ahead * far, side) : side) + by * 0.7) * perMetre;
      if (!open([here[0] + right[0] * past, here[1] + right[1] * past])) break;
    }
    const wall = out(Math.min(far, before));
    if (!wall || far < 3) continue;
    /** Thinner the farther out, as they step down with the ground. */
    const thick = (along: number) => 0.7 - (0.4 * Math.abs(along - at)) / wings;
    const edge = (along: number) => (course?.shift ? course.shift(along, side) : side);
    ribbon(ground, order("detail"), wall, perMetre, (k) => [edge(wall.at[k]) + Math.min(0, by * thick(wall.at[k])), edge(wall.at[k]) + Math.max(0, by * thick(wall.at[k]))], "wall", course);
  }
}

/** The teeth across the lanes that come to a place where they give way, pointing at them: how broad and long each is, and how far apart, in metres. */
const [tooth, toothLong, toothGap] = [0.5, 0.65, 0.3];
export function layTeeth(ground: Ground, order: number, at: W, dir: W, perMetre: number, [from, to]: readonly [number, number]) {
  const count = Math.floor((to - from - 0.2 + toothGap) / (tooth + toothGap));
  const first = (from + to) / 2 - (count * (tooth + toothGap) - toothGap) / 2;
  shape(
    ground,
    order,
    at,
    dir,
    perMetre,
    Array.from({ length: Math.max(0, count) }, (_, k): Shape => {
      const v = first + k * (tooth + toothGap);
      return [[0, v], [0, v + tooth], [-toothLong, v + tooth / 2]];
    }),
    "line",
  );
}

/** How far a bridge's shadow falls to the south-east for each layer it's up, in metres, how far from its ends it's all of that, and how its edge fades: each layer's share of the way. */
const [fall, rise, soft] = [2, 14, [0.4, 0.75, 1.1, 1.45]];
/** The shadow a bridge casts on all that's under it, as a tree's falls: softer farther out, and none where it comes down to the ground (`ends`). */
export function layCast(ground: Ground, order: number, whole: Run, perMetre: number, [from, to]: readonly [number, number], height: number, ends: { start: boolean; end: boolean; length: number }, course?: Course) {
  // A short one gets as high in the way there is.
  const climb = Math.min(rise, ends.length / 3);
  const steps = [climb * 0.5, climb];
  const run = denser(whole, [...(ends.start ? steps : []), ...(ends.end ? steps.map((far) => ends.length - far) : [])]);
  const up = (at: number) => Math.max(0, Math.min(1, ends.start ? at / climb : 1, ends.end ? (ends.length - at) / climb : 1));
  // In under the bridge itself where that comes down: no edge of it beside a parapet that leaves off there.
  const under = (at: number) => 0.8 * (1 - up(at));
  const edges = edgesAlong(run, perMetre, (i) => { const at = run.at[i]; const [a, b] = course?.shift ? [course.shift(at, from), course.shift(at, to)] : [from, to]; return [a + under(at), b - under(at)]; }, course);
  for (const share of soft) {
    const by = run.at.map((at) => up(at) * height * fall * share * Math.SQRT1_2 * perMetre);
    const [left, right] = edges.map((edge) => edge.map(([x, y], i): W => [x + by[i], y + by[i]]));
    ground.strip(order, left, right, "cast");
  }
}
