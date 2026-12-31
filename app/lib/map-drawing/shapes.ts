/**
 * What a project's map drawing has besides roads, seen from above and to
 * scale: its areas, lines and things (model.ts), drawn with street-draw.ts
 * among the streets' own strips, in the ground's colours (street-look.ts).
 * Flat, as the map is: nothing casts a shadow. In a tile only what lies
 * there is drawn, cut at its edge (`within`), whatever else a project has.
 * Pure: the tiles' worker, the page and the tests share it.
 */
import { type Box, type Ground, type Shape, MeshBuilder, arrowOf, band, bar, bicycle, dashes, disc, guardHalf, kerbWidth, layTeeth, rails, scaled, shape } from "../street-draw";
import { clip, clipRing, extentOf, holds, layArea, ringArea } from "../street-geometry";
import { type GroundLine, type Run, type W, distinct, groundLine, heading, lengthOf, metresPerWorld, normals, placeAt, rightOf, slice, smoothed, stretchesWhere, worldOf } from "../street-line";
import { type ElementTier, type StreetPaint, edgePaints, elementOrder, elementOrderOnPlan, layerFloor } from "../street-look";
import type { StreetMesh } from "../street-mesh";
import { type DrawnArea, type DrawnLine, type DrawnThing, type MapDrawing, type Surface, type ThingKind, lineInfo, liesOver, thingInfo } from "./model";

export type Elements = Pick<MapDrawing, "areas" | "lines" | "things">;
/** One of them on the ground: how far it reaches, west, north, east and south in world pixels, and on which plane. */
export type Placed = { box: Box; level: number; perMetre: number } & (
  | { area: DrawnArea; ring: W[] }
  | { line: DrawnLine; ground: GroundLine }
  | { thing: DrawnThing; at: W }
);

/** How far past its own points one's drawn, in metres: crowns, and a crossing's bars. */
const past = ({ width, kind }: DrawnLine) => (kind === "trees" ? 4 : (width ?? lineInfo[kind].width ?? 1) / 2 + 0.6);
/** Elements ready to be drawn in many tiles, those with nothing to draw left out. */
export function placed({ areas = [], lines = [], things = [] }: Elements): Placed[] {
  const grown = ([west, north, east, south]: Box, by: number): Box => [west - by, north - by, east + by, south + by];
  return [
    ...areas.flatMap((area): Placed[] => {
      if (area.ring.length < 3) return [];
      const ring = area.ring.map(worldOf);
      return [{ area, ring, box: extentOf(ring), level: area.level ?? 0, perMetre: 1 / metresPerWorld(area.ring[0][0]) }];
    }),
    ...lines.flatMap((line): Placed[] => {
      const points = distinct(line.line);
      if (points.length < 2) return [];
      const ground = groundLine(points);
      return [{ line, ground, box: grown(extentOf(ground.points), past(line) * ground.perMetre), level: line.level ?? 0, perMetre: ground.perMetre }];
    }),
    ...things.map((thing): Placed => {
      const [at, perMetre] = [worldOf(thing.at), 1 / metresPerWorld(thing.at[0])];
      const size = thing.size ?? thingInfo[thing.kind].size;
      return { thing, at, box: grown([...at, ...at], (size / 2 + 1) * perMetre), level: thing.level ?? 0, perMetre };
    }),
  ];
}
export const meets = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

const mixed = (a: W, b: W, t: number): W => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const middle = (a: W, b: W) => mixed(a, b, 0.5);
/** Between which shares of the way from one place to another it's in a box. */
function shareIn([a, b]: readonly [W, W], [west, north, east, south]: Box): [from: number, to: number] {
  let [from, to] = [0, 1];
  for (const [at, by, low, high] of [[a[0], b[0] - a[0], west, east], [a[1], b[1] - a[1], north, south]]) {
    if (!by) { if (at < low || at > high) return [0, 0]; continue; }
    const [one, other] = [(low - at) / by, (high - at) / by];
    from = Math.max(from, Math.min(one, other));
    to = Math.min(to, Math.max(one, other));
  }
  return [from, to];
}
/** The ground inside a box alone: what's drawn over its edge is cut there, and what's round is whole where its middle is, so tiles side by side each have their part. */
export function within(ground: Ground, box: Box): Ground {
  const [west, north, east, south] = box;
  const inside = ([x, y]: W) => x >= west && x <= east && y >= north && y <= south;
  const cut = (order: number, points: readonly W[], paint: StreetPaint) => {
    const left = clipRing(points, box);
    if (left.length > 2) ground.fan(order, left, paint);
  };
  return {
    strip(order, left, right, paint) {
      if (left.every(inside) && right.every(inside)) return ground.strip(order, left, right, paint);
      for (let i = 1; i < left.length; i++) {
        // An outline is as broad on screen at every zoom, which a strip of it tells and a piece cut out of one doesn't: cut across, where its middle leaves the box.
        if (edgePaints.has(paint)) {
          const [from, to] = shareIn([middle(left[i - 1], right[i - 1]), middle(left[i], right[i])], box);
          if (to > from) ground.strip(order, [mixed(left[i - 1], left[i], from), mixed(left[i - 1], left[i], to)], [mixed(right[i - 1], right[i], from), mixed(right[i - 1], right[i], to)], paint);
        } else cut(order, [left[i - 1], right[i - 1], right[i], left[i]], paint);
      }
    },
    fan(order, points, paint) {
      if (points.every(inside)) ground.fan(order, points, paint);
      else cut(order, points, paint);
    },
    round(order, at, reach, crown, paint) {
      if (at[0] >= west && at[0] < east && at[1] >= north && at[1] < south) ground.round?.(order, at, reach, crown, paint);
    },
  };
}

/** Where in the draw order a tier is on a plane; and what's over what within it, by its step. */
type OrderOn = (level: number, tier: ElementTier) => number;
type OrderOf = (tier: ElementTier, step?: number) => number;
/** Among today's streets, in the layer a drawn road of that plane has (lines.ts). */
const inTiles: OrderOn = (level, tier) => elementOrder(Math.max(layerFloor, Math.min(3, level)), tier);

/** How elements are laid: in a tile (`box`), those alone that lie in it; `paved`: whether a place is on a carriageway of a plane, which what's raised has its kerb by. */
type Laying = { box?: Box; order?: OrderOn; paved?: (at: W, level: number) => boolean };
export function layElements(ground: Ground, all: readonly Placed[], { box, order: on = inTiles, paved = () => true }: Laying = {}) {
  const inside = box ? within(ground, box) : ground;
  for (const one of all) {
    if (box && !meets(one.box, box)) continue;
    const order: OrderOf = (tier, step = 0) => on(one.level, tier) + step / 64;
    if ("area" in one) layDrawnArea(inside, order, one, (at) => paved(at, one.level), box);
    else if ("line" in one) layLine(inside, order, one, box);
    else layThing(inside, order, one.thing, one.at, one.perMetre);
  }
}
/** Elements on a street that's laid out over the tiles, as a mesh of their own. */
export function elementsMesh(key: string, all: readonly Placed[], paved?: Laying["paved"]): StreetMesh | undefined {
  const mesh = new MeshBuilder();
  layElements(mesh, all, { order: elementOrderOnPlan, paved });
  return mesh.empty ? undefined : mesh.build(key);
}

// ---------------------------------------------------------------------------
// Areas

const surfacePaint: Record<Surface, StreetPaint> = {
  paving: "plaza",
  walk: "walk",
  asphalt: "asphalt",
  grass: "green",
  planting: "planting",
  gravel: "gravel",
  water: "water",
  building: "building",
  island: "median",
  platform: "plaza",
  cycle: "cycle",
  sand: "sand",
};
/** What a surface has along its edge, how broad and inside it: a house's wall, a shore, and a kerb where it's raised; `byRoad`: only by a carriageway, not where a sidewalk goes on. */
function rimOf(area: DrawnArea): { paint: StreetPaint; width: number; byRoad?: true } | undefined {
  const { surface } = area;
  if (surface === "building") return { paint: "building-edge", width: 0.3 };
  if (surface === "water") return { paint: "shore", width: 0.3 };
  if (surface === "platform") return { paint: "kerb", width: 0.35 };
  if (surface === "island") return { paint: "kerb", width: kerbWidth };
  if (surface === "asphalt") return undefined;
  return liesOver(area) && surface !== "cycle" ? { paint: "kerb", width: kerbWidth, byRoad: true } : undefined;
}

function layDrawnArea(ground: Ground, order: OrderOf, { area, ring, perMetre }: Extract<Placed, { area: DrawnArea }>, paved: (at: W) => boolean, box?: Box) {
  const { surface } = area;
  const tier = surface === "building" ? "building" : liesOver(area) ? "over" : "under";
  layArea(ground, order(tier), box ? clipRing(ring, box) : ring, surfacePaint[surface]);
  const rim = rimOf(area);
  if (rim) layRim(ground, order(tier), ring, perMetre, rim.width, rim.paint, rim.byRoad && paved);
  // A bay or a lane beside a road is one with it: no kerb between the two.
  if (surface === "asphalt") {
    layRim(ground, order("cleared"), ring, perMetre, 0.3, "asphalt", paved);
    layRim(ground, order("cleared"), ring, perMetre, -0.65, "asphalt", paved);
  }
  if (surface === "planting") scatter(ground, order("standing"), ring, perMetre, box);
}

/** Along a ring's edge, on the inside, its corners as they're drawn; `by`: only where that's so just outside it. */
export function layRim(ground: Ground, order: number, ring: readonly W[], perMetre: number, width: number, paint: StreetPaint, by?: ((at: W) => boolean) | false) {
  // Round once more past where it begins, so that corner is one like the others.
  const round = [ring[ring.length - 1], ...ring, ring[0], ring[1]];
  const turns = normals(round).slice(1, -1);
  const edge = round.slice(1, -1);
  const inwards = (ringArea(ring) > 0 ? 1 : -1) * perMetre;
  const inner = edge.map(([x, y], i): W => [x + turns[i].n[0] * turns[i].scale * width * inwards, y + turns[i].n[1] * turns[i].scale * width * inwards]);
  if (!by) return ground.strip(order, edge, inner, paint);
  for (let i = 1; i < edge.length; i++) {
    const [a, b] = [edge[i - 1], edge[i]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) / perMetre;
    if (!length) continue;
    const out = rightOf(heading(a, b)).map((part) => -part * 0.6 * inwards);
    const at = ([ax, ay]: W, [bx, by]: W, far: number): W => [ax + ((bx - ax) * far) / length, ay + ((by - ay) * far) / length];
    for (const [from, to] of stretchesWhere(length, 0.5, 0.05, (far) => { const [x, y] = at(a, b, far); return by([x + out[0], y + out[1]]); }))
      ground.strip(order, [at(a, b, from), at(a, b, to)], [at(inner[i - 1], inner[i], from), at(inner[i - 1], inner[i], to)], paint);
  }
}

/** A number from 0 to 1 that looks like none in particular, the same each time for the same. */
function chance(...of: readonly number[]) {
  let h = 2166136261;
  for (const one of of) h = Math.imul(h ^ (one + 0x9e3779b9), 16777619) ^ (h >>> 13);
  return ((Math.imul(h ^ (h >>> 16), 0x5bd1e995) >>> 0) % 1000) / 1000;
}
/** How far apart shrubs stand, in metres, and about how many a bed has at most. */
const [shrubs, mostShrubs] = [1.9, 500];
/** Shrubs in a bed, scattered from its own first corner on, so tiles side by side agree where. */
function scatter(ground: Ground, order: number, ring: readonly W[], perMetre: number, box?: Box) {
  const [west, north, east, south] = extentOf(ring);
  const step = Math.max(shrubs * perMetre, Math.sqrt(((east - west) * (south - north)) / mostShrubs));
  const [x0, y0, x1, y1] = box ? [Math.max(west, box[0]), Math.max(north, box[1]), Math.min(east, box[2]), Math.min(south, box[3])] : [west, north, east, south];
  for (let row = Math.floor((y0 - north) / step) - 1; north + row * step < y1 + step; row++)
    for (let i = Math.floor((x0 - west) / step) - 1; west + i * step < x1 + step; i++) {
      const [x, y, size] = [chance(row, i, 1), chance(row, i, 2), chance(row, i, 3)];
      if (size > 0.8) continue;
      const at: W = [west + (i + (row % 2 ? 0.5 : 0) + x * 0.6) * step, north + (row + y * 0.6) * step];
      const reach = (0.45 + size * 0.6) * perMetre;
      // Whole within its bed.
      if ([[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => holds(ring, [at[0] + dx * reach, at[1] + dy * reach]))) blob(ground, order, at, reach, Math.round(x * 100), "hedge");
    }
}
/** Something that grows, not quite round. */
function blob(ground: Ground, order: number, at: W, reach: number, turn: number, paint: StreetPaint) {
  if (ground.round) ground.round(order, at, reach, { turn }, paint);
  else disc(ground, order, at, reach, 1, 16, paint);
}

// ---------------------------------------------------------------------------
// Lines

/** A crossing's bars, and the gaps between them, in metres. */
const zebra = 0.5;
/** How broad what's painted along a road is, in metres. */
const painted = 0.12;

function layLine(ground: Ground, order: OrderOf, { line, ground: whole }: Extract<Placed, { line: DrawnLine }>, box?: Box) {
  const { kind } = line;
  const { perMetre } = whole;
  const width = line.width ?? lineInfo[kind].width ?? 0;
  const length = lengthOf(whole);
  // Of a long one only what's by the tile.
  const margin = 5 * perMetre;
  const near = (run: Run): Run[] => (box ? clip(run, [box[0] - margin, box[1] - margin, box[2] + margin, box[3] + margin]) : [run]);
  const along = (tier: ElementTier, half: number, paint: StreetPaint, step = 0) => {
    for (const run of near(whole)) band(ground, order(tier, step), run, perMetre, -half, half, paint);
  };
  /** Each place along it, `every` metres apart, as many as there's room for, middled. */
  const each = (every: number, put: (at: W, dir: W, index: number) => void) => {
    const count = Math.max(1, Math.floor(length / every + 1e-6) + 1);
    const first = (length - (count - 1) * every) / 2;
    for (let i = 0; i < count; i++) {
      const { at, dir } = placeAt(whole, first + i * every);
      if (!box || (at[0] > box[0] - margin && at[0] < box[2] + margin && at[1] > box[1] - margin && at[1] < box[3] + margin)) put(at, dir, i);
    }
  };
  const posts = (every: number, half: number, paint: StreetPaint) => each(every, (at, dir) => shape(ground, order("standing", 1), at, dir, perMetre, bar([-half, 0], [half, 0], half), paint));

  // No lane's lines run on under a crossing.
  const clear = (kind === "crossing" || kind === "cyclecrossing") && slice(whole, 0.3, length - 0.3);
  if (clear) band(ground, order("cleared"), clear, perMetre, -width / 2 - 0.4, width / 2 + 0.4, "asphalt");
  if (kind === "crossing") {
    // Along the traffic, from kerb to kerb.
    for (const [from, to] of barsOf(length)) {
      const { at, dir } = placeAt(whole, (from + to) / 2);
      shape(ground, order("lines"), at, dir, perMetre, bar([0, -width / 2], [0, width / 2], zebra / 2), "zebra");
    }
  } else if (kind === "cyclecrossing") for (const side of [-width / 2, width / 2 - zebra]) for (const run of near(whole)) dashes(ground, order("lines"), run, perMetre, [side, side + zebra], [zebra, zebra], "line", undefined, [0, length]);
  else if (kind === "stop") along("lines", 0.2, "line");
  else if (kind === "yield") {
    // Seen from left to right by who gives way: the teeth point at them.
    const { at, dir } = placeAt(whole, length / 2);
    layTeeth(ground, order("lines"), at, [dir[1], -dir[0]], perMetre, [-length / 2, length / 2]);
  } else if (kind === "solid") along("lines", painted / 2, "line");
  else if (kind === "yellow") along("lines", painted / 2, "centre");
  else if (kind === "dashed") for (const run of near(whole)) dashes(ground, order("lines"), run, perMetre, [-painted / 2, painted / 2], [3, 3], "line", undefined, [0, length]);
  else if (kind === "rails") for (const run of near(smoothed(whole, 1, undefined, [], undefined, 20))) rails(ground, order("lines"), run, perMetre, 0);
  else if (kind === "kerb") along("rim", kerbWidth / 2, "kerb");
  else if (kind === "guard") along("standing", guardHalf, "guard");
  else if (kind === "noise") {
    along("standing", 0.2, "wall");
    posts(4, 0.35, "wall");
  } else if (kind === "wall") along("standing", width / 2, "wall");
  else if (kind === "fence") {
    along("standing", 0.07, "guard");
    posts(3, 0.16, "guard");
  } else if (kind === "hedge") {
    along("standing", width * 0.42, "hedge");
    // Leafy along its sides.
    each(width * 0.7, (at, _, i) => blob(ground, order("standing"), at, width * (0.5 + 0.08 * chance(i, 7)) * perMetre, i, "hedge"));
  } else each(line.every ?? lineInfo.trees.every!, (at, _, i) => layTree(ground, order, at, perMetre, 2.5 + 0.6 * chance(i, 3), i));
}
/** Where a crossing's bars lie along it, middled, as many as there's room for. */
export function barsOf(length: number): [from: number, to: number][] {
  const count = Math.max(1, Math.floor((length + zebra) / (2 * zebra) + 0.05));
  const first = (length - (2 * count - 1) * zebra) / 2;
  return Array.from({ length: count }, (_, i) => [first + 2 * i * zebra, first + (2 * i + 1) * zebra]);
}

// ---------------------------------------------------------------------------
// Things

/** How far today's crowns reach at most, in metres. */
const broad = 3.1;
function layTree(ground: Ground, order: OrderOf, at: W, perMetre: number, metres: number, turn: number) {
  const reach = metres * perMetre;
  // Broad ones by themselves, which take more corners to look round.
  blob(ground, order("trees", reach > broad * perMetre ? 1 : 0), at, reach, turn, "tree");
}
/** A rectangle, `u` ahead and `v` to the right, its corners cut by `round`. */
function plate(u0: number, u1: number, v0: number, v1: number, round = 0): Shape[] {
  if (!round) return [[[u0, v0], [u1, v0], [u1, v1], [u0, v1]]];
  const cut = round * 0.29;
  const corner = (u: number, v: number, du: number, dv: number): Shape => [[u, v + dv * round], [u + du * cut, v + dv * cut], [u + du * round, v]];
  const turned = (one: Shape): Shape => [...one].reverse() as Shape;
  return [[...corner(u0, v0, 1, 1), ...turned(corner(u1, v0, -1, 1)), ...corner(u1, v1, -1, -1), ...turned(corner(u0, v1, 1, -1))]];
}
/** A thing's parts, lowest first: at its usual size, facing ahead. */
type Part = { shapes: Shape[]; paint: StreetPaint };
const times = <T,>(count: number, make: (index: number) => T[]) => Array.from({ length: count }, (_, i) => make(i)).flat();
/** A bicycle in a rack: its frame, and its bars across it. */
const parked = (v: number): Shape[] => [...plate(-0.8, 0.8, v - 0.05, v + 0.05), ...plate(0.4, 0.5, v - 0.24, v + 0.24)];
/** A vehicle's body, `half` its length to each side of `u` ahead, with an edge to be seen by on any ground. */
const body = (u: number, half: number, wide: number, round: number): Part[] => [
  { shapes: plate(u - half, u + half, -wide, wide, round), paint: "metal" },
  { shapes: plate(u - half + 0.1, u + half - 0.1, -wide + 0.1, wide - 0.1, round * 0.85), paint: "vehicle" },
];
const together = (...all: Part[][]): Part[] => all[0].map(({ paint }, i) => ({ paint, shapes: all.flatMap((parts) => parts[i].shapes) }));
const car: Part[] = [
  ...body(0, 2.3, 0.92, 0.55),
  { shapes: [[[0.35, -0.66], [0.95, -0.74], [0.95, 0.74], [0.35, 0.66]], [[-1.75, -0.68], [-1.3, -0.62], [-1.3, 0.62], [-1.75, 0.68]]], paint: "window" },
];
const bus: Part[] = [
  ...body(0, 6, 1.27, 0.4),
  { shapes: plate(5.25, 5.75, -1.05, 1.05, 0.2), paint: "window" },
  { shapes: [...plate(1.4, 3.2, -0.6, 0.6, 0.1), ...plate(-3.8, -2, -0.6, 0.6, 0.1)], paint: "shoulder" },
];
/** Five parts, jointed, their ends drawn in to a nose. */
const tram: Part[] = [
  { shapes: plate(-14, 14, -0.85, 0.85), paint: "window" },
  ...together(...[-13.7, -6.85, 0, 6.85, 13.7].map((u) => body(u, 3.3, 1.3, Math.abs(u) > 13 ? 0.9 : 0.2))),
  { shapes: [...plate(15.7, 16.5, -0.85, 0.85, 0.35), ...plate(-16.5, -15.7, -0.85, 0.85, 0.35)], paint: "window" },
  { shapes: times(5, (i) => plate(-14.7 + i * 6.85, -12.7 + i * 6.85, -0.55, 0.55, 0.1)), paint: "shoulder" },
];
const arrow = (turns: string): Part[] => [{ shapes: scaled(arrowOf(turns), 1.22), paint: "line" }];
const partsOf: Partial<Record<ThingKind, Part[]>> = {
  // Its slats, and its back behind who sits there.
  bench: [
    { shapes: [...plate(-0.12, 0.02, -0.9, 0.9), ...plate(0.08, 0.22, -0.9, 0.9)], paint: "wood" },
    { shapes: plate(-0.3, -0.2, -0.9, 0.9), paint: "metal" },
  ],
  signal: [
    { shapes: plate(-0.3, 0.3, -0.75, 0.75, 0.25), paint: "metal" },
    ...(["stop-light", "centre", "go-light"] as const).map((paint, i): Part => ({ shapes: round(0, (i - 1) * 0.46, 0.17), paint })),
  ],
  // Open the way it faces, a bench along its back.
  shelter: [
    { shapes: plate(-0.35, -0.05, -1.5, 1.5), paint: "wood" },
    { shapes: plate(-0.8, 0.8, -2, 2), paint: "glass" },
    { shapes: [...plate(-0.8, -0.66, -2, 2), ...plate(-0.8, 0.4, -2, -1.88), ...plate(-0.8, 0.4, 1.88, 2)], paint: "metal" },
  ],
  car,
  bus,
  tram,
  ahead: arrow("through"),
  left: arrow("left"),
  right: arrow("right"),
  "ahead-left": arrow("through;left"),
  "ahead-right": arrow("through;right"),
  cycle: [{ shapes: bicycle, paint: "line" }],
};
/** A round in metres, `u` ahead and `v` to the right. */
function round(u: number, v: number, reach: number): Shape[] {
  return [Array.from({ length: 12 }, (_, i): [number, number] => [u + Math.cos((i / 6) * Math.PI) * reach, v + Math.sin((i / 6) * Math.PI) * reach])];
}

function layThing(ground: Ground, order: OrderOf, { kind, bearing = 0, size }: DrawnThing, at: W, perMetre: number) {
  const { size: usual, group } = thingInfo[kind];
  const across = size ?? usual;
  const turn = Math.round(at[0] * 1e5) % 97;
  const rounds = (...all: [reach: number, paint: StreetPaint][]) => {
    for (const [i, [reach, paint]] of all.entries()) disc(ground, order("standing", i), at, perMetre, reach, 32, paint);
  };
  if (kind === "tree") return layTree(ground, order, at, perMetre, across / 2, turn);
  if (kind === "bush") return blob(ground, order("standing"), at, (across / 2) * perMetre, turn, "hedge");
  if (kind === "lamp") return rounds([across / 2, "metal"], [across * 0.27, "vehicle"]);
  if (kind === "fountain") return rounds([across / 2, "kerb"], [across / 2 - Math.min(0.35, across / 8), "water"], [across * 0.14, "kerb"], [across * 0.08, "shore"]);
  const angle = (bearing * Math.PI) / 180;
  const ahead: W = [Math.sin(angle), -Math.cos(angle)];
  // A shelter and a rack are longer, not larger.
  if (kind === "bikes") {
    const count = Math.max(1, Math.round((across + 0.2) / 0.6));
    return shape(ground, order("standing"), at, ahead, perMetre, times(count, (i) => parked((i - (count - 1) / 2) * 0.6)), "metal");
  }
  if (kind === "shelter") {
    for (const [i, { shapes, paint }] of partsOf.shelter!.entries()) shape(ground, order("standing", i), at, ahead, perMetre, shapes.map((one) => one.map(([u, v]): [number, number] => [u, (v * across) / usual])), paint);
    return;
  }
  const tier = kind === "cycle" ? "marks" : group === "arrow" ? "lines" : "standing";
  for (const [i, { shapes, paint }] of (partsOf[kind] ?? []).entries()) shape(ground, order(tier, tier === "standing" ? Math.min(i, 7) : 0), at, ahead, perMetre * (across / usual), shapes, paint);
}
