/**
 * Stamps: what's drawn often, made in one go of a map drawing's plain
 * elements (model.ts): a roundabout, a junction's crossings and stop lines, an
 * interchange, a ramp, a stop, rows of trees, parking bays, a kerb built out,
 * a square. Each is given a place and what sort it's to be, and gives
 * elements, which are then like any others: nothing remembers a stamp made
 * them. The editor lays them on the map, and a recipe (recipe.ts) names them.
 *
 * `laidIn` puts one in a drawing: where it opens a hole in the roads there (a
 * roundabout), they're cut at its edge and meet it. Widths and radii are what
 * Statens vegvesen's N100 has for such ones where nothing's said. Pure.
 */
import type { Point } from "../data";
import { type Lane, laneOffsets, shortId } from "../street";
import { type GroundLine, type W, bearingOf, heading, lengthOf, nearest, placeAt, rightOf } from "../street-line";
import { curvedThrough } from "./edit";
import { type Ground, beside, between, groundAt, moved, outOf, pointedAt, runOf, stretchOf, wayOf } from "./ground";
import { edgesOf, lineWithin } from "./lines";
import { type DrawnArea, type DrawnLine, type DrawnRoad, type DrawnThing, type LineKind, type MapDrawing, type RoadKind, type Surface, type ThingKind, isPaved, motor, samePlace, usualLanes } from "./model";
import { rampBetween } from "./plane";

/** What a stamp makes. */
export type Stamped = Required<Pick<MapDrawing, "roads" | "areas" | "lines" | "things">> & {
  /** Where the roads there already are cut away, for its own to meet their ends. */
  opening?: { at: Point; radius: number; level: number; /** Those alone, by id; all that run there where it isn't said. */ roads?: readonly string[] };
};
/** An element's id by its sort and what it is of the stamp ("ring", "arm-2"); one that's nothing in particular where none is given. */
export type Naming = (letter: "r" | "f" | "l" | "t", part: string) => string;
/** What a stamp's parts are called, so those of one laid again are known. */
export const stampParts = ["ring", "arm", "throat", "crossing", "stop", "signal", "main", "cross", "ramp", "loop", "platform", "shelter", "bench", "trees", "tree", "bays", "mark", "car", "kerb", "floor", "fountain"] as const;
type Part = (typeof stampParts)[number];

/** A road out from where a stamp stands: its line from there outwards, its strips as seen going out. */
export type StampArm = { line: Point[]; lanes: Lane[]; kind?: RoadKind; name?: string; /** Drawn already, or today's: only what's painted on it is made. */ there?: true };
/** An arm straight out. */
export const armOut = (at: Point, bearing: number, lanes: Lane[], length = 45, more: Partial<StampArm> = {}): StampArm => {
  const ground = groundAt(at);
  return { line: [at, ground.from(moved([0, 0], wayOf(bearing), length))], lanes, ...more };
};

/** A sheet to draw a stamp on: places in metres to the right of its middle and ahead of it, and its elements. */
class Sheet {
  readonly ground: Ground;
  readonly out: Stamped = { roads: [], areas: [], lines: [], things: [] };
  private counts = new Map<string, number>();
  private ahead: W;
  private aside: W;
  /** The road it's laid along, and how far along that its middle is: what lies ahead bends as it does. */
  private along?: { run: GroundLine; middle: number };
  constructor(at: Point, bearing: number, private name: Naming = (letter) => shortId(letter), across = bearing + 90, private level = 0, line?: readonly Point[]) {
    this.ground = groundAt(at);
    [this.ahead, this.aside] = [wayOf(bearing), wayOf(across)];
    if (!line || line.length < 2) return;
    const run = runOf(line.map(this.ground.to));
    this.along = { run, middle: nearest(run, [0, 0]).along };
  }
  at = ([right, ahead]: W): W => {
    if (!this.along) return moved(moved([0, 0], this.aside, right), this.ahead, ahead);
    const { run, middle } = this.along;
    const along = middle + ahead;
    const on = Math.max(0, Math.min(lengthOf(run), along));
    const dir = headingRound(run, on, 20);
    // The way across lies as it does in the middle, turned as the road has.
    const [sin, cos] = [this.ahead[0] * this.aside[1] - this.ahead[1] * this.aside[0], this.ahead[0] * this.aside[0] + this.ahead[1] * this.aside[1]];
    const aside: W = [dir[0] * cos - dir[1] * sin, dir[1] * cos + dir[0] * sin];
    return moved(moved(placeAt(run, on).at, dir, along - on), aside, right);
  };
  private id(letter: Parameters<Naming>[0], part: Part) {
    const count = (this.counts.get(letter + part) ?? 0) + 1;
    this.counts.set(letter + part, count);
    return this.name(letter, `${part}-${count}`);
  }
  private get plane() {
    return this.level ? { level: this.level } : {};
  }
  road(part: Part, line: readonly W[], lanes: readonly Lane[], more: Partial<DrawnRoad> = {}) {
    const road: DrawnRoad = { id: this.id("r", part), kind: "street", line: line.map(this.ground.from), lanes: lanes.map((lane) => ({ ...lane })), level: this.level, ...more };
    this.out.roads.push(road);
    return road;
  }
  area(part: Part, surface: Surface, ring: readonly W[], more: Partial<DrawnArea> = {}) {
    this.out.areas.push({ id: this.id("f", part), surface, ring: ring.map(this.ground.from), ...this.plane, ...more });
  }
  line(part: Part, kind: LineKind, line: readonly W[], more: Partial<DrawnLine> = {}) {
    this.out.lines.push({ id: this.id("l", part), kind, line: line.map(this.ground.from), ...this.plane, ...more });
  }
  thing(part: Part, kind: ThingKind, at: W, way?: W, more: Partial<DrawnThing> = {}) {
    this.out.things.push({ id: this.id("t", part), kind, at: this.ground.from(at), ...(way && { bearing: Math.round(bearingOf(way)) }), ...this.plane, ...more });
  }
}

// ---------------------------------------------------------------------------
// Junctions

/** A road's carriageway across, in metres right of its line: all of it, or the lanes that run one way with the cycle lanes beside them. */
export function carriageOf(lanes: readonly Lane[], way?: "forward" | "backward"): [left: number, right: number] | undefined {
  const strips = laneOffsets(lanes, lineWithin(lanes)).filter(({ lane }) => (way ? (motor(lane) || lane.kind === "cycle") && (lane.dir === way || lane.dir === "both") : isPaved(lane)));
  return strips.length ? [Math.min(...strips.map(({ from }) => from)), Math.max(...strips.map(({ to }) => to))] : undefined;
}
/** The way a line heads round a place on it, over some metres to each side: a line bends a little through a junction. */
export const headingRound = (run: GroundLine, along: number, before = 4, after = before): W => heading(placeAt(run, Math.max(0, along - before)).at, placeAt(run, Math.min(lengthOf(run), along + after)).at);
/** Straight across a line at a distance along it, from one offset to another. */
export function acrossAt(run: GroundLine, along: number, [left, right]: readonly [number, number]): [W, W] {
  const [{ at }, dir] = [placeAt(run, along), headingRound(run, along, 1, 10)];
  return [moved(at, rightOf(dir), left), moved(at, rightOf(dir), right)];
}

export type RoundaboutOptions = {
  /** Out to its outer kerb, in metres: half of what a plan calls ytre diameter. */
  radius?: number;
  /** How many lanes go round, and how wide all of them are together. */
  lanes?: number;
  width?: number;
  arms: StampArm[];
  /** How far out its arms are its own, in metres past its kerb. */
  reach?: number;
  /** Traffic islands where they come in, and crossings over them. */
  islands?: boolean;
  crossings?: boolean;
  /** What its middle is. */
  surface?: Surface;
  kind?: RoadKind;
  name?: string;
  level?: number;
  /** The drawn roads its arms are, by id: the ones it cuts. */
  cuts?: readonly string[];
};
/** The lanes of an arm where it comes in to a roundabout: broader, and parted by an island. */
function splayed(lanes: readonly Lane[]): Lane[] | undefined {
  const at = lanes.findIndex((lane, i) => motor(lane) && lane.dir === "backward" && motor(lanes[i + 1] ?? lane) && lanes[i + 1]?.dir === "forward");
  if (at < 0) return undefined;
  const wider = (lane: Lane): Lane => ({ ...lane, width: Math.max(lane.width, 4) });
  return [...lanes.slice(0, at), wider(lanes[at]), { kind: "median", width: 2 }, wider(lanes[at + 1]), ...lanes.slice(at + 2)];
}
/** A roundabout: its ring, driven against the clock, and its arms' ends; the roads there are cut where those begin. */
export function roundabout(at: Point, { radius = 17, lanes = 1, width = lanes > 1 ? lanes * 4.5 : 6, arms, reach = 24, islands = true, crossings = false, surface = "grass", kind = "street", name, level = 0, cuts }: RoundaboutOptions, ids?: Naming): Stamped {
  const sheet = new Sheet(at, 0, ids, undefined, level);
  const middle = radius - width / 2;
  const met: { at: W; angle: number }[] = [];
  const angleOf = ([x, y]: W) => (Math.atan2(-y, x) + 2 * Math.PI) % (2 * Math.PI);
  const onRing = (angle: number): W => [Math.cos(angle) * middle, -Math.sin(angle) * middle];
  for (const arm of arms) {
    const run = runOf(arm.line.map(sheet.ground.to));
    // From where it's clear of the ring for good.
    let from = 0;
    for (let next = outOf(run, [0, 0], middle); next !== undefined; next = outOf(run, [0, 0], middle, next + 0.5)) from = next;
    const start = onRing(angleOf(placeAt(run, from).at));
    met.push({ at: start, angle: angleOf(start) });
    const end = outOf(run, [0, 0], radius + reach, from) ?? lengthOf(run);
    const more = { kind: arm.kind ?? kind, ...(arm.name && { name: arm.name }) };
    const wide = islands ? splayed(arm.lanes) : undefined;
    // All of a short arm, where there's no room for more.
    const throat = end - from < width / 2 + 9 ? end : Math.min(from + width / 2 + 14, end - 4);
    const piece = (a: number, b: number) => stretchOf(run, a, b)?.points ?? [];
    if (wide && throat > from + width / 2 + 1.5) {
      const inner = piece(from, throat);
      sheet.road("throat", [start, ...inner.slice(1)], wide, more);
      if (end > throat) sheet.road("arm", [inner[inner.length - 1], ...piece(throat, end).slice(1)], arm.lanes, more);
    } else sheet.road("arm", [start, ...piece(from, end).slice(1)], arm.lanes, more);
    const edges = crossings && carriageOf(wide ?? arm.lanes);
    if (edges) sheet.line("crossing", "crossing", acrossAt(run, from + width / 2 + 7, edges));
  }
  const round = Array.from({ length: 28 }, (_, i) => (i / 28) * 2 * Math.PI)
    .filter((angle) => met.every((one) => Math.abs(((one.angle - angle + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) * middle > 1.6))
    .map((angle) => ({ angle, at: onRing(angle) }));
  const ring = [...round, ...met].sort((a, b) => a.angle - b.angle).map((one) => one.at);
  const strips = Array.from({ length: lanes }, (): Lane => ({ kind: "car", width: Math.round((width / lanes) * 100) / 100, dir: "forward" }));
  sheet.road("ring", [...ring, ring[0]], strips, { kind, ...(name && { name }) });
  // Its middle, over what runs through there today.
  const inner = radius - width - 0.2;
  if (inner > 1) sheet.area("floor", surface, Array.from({ length: 24 }, (_, i): W => [Math.cos((i / 12) * Math.PI) * inner, Math.sin((i / 12) * Math.PI) * inner]), { over: true });
  return { ...sheet.out, opening: { at, radius: radius + reach, level, ...(cuts && { roads: cuts }) } };
}

export type CrossroadsOptions = {
  arms: StampArm[];
  /** On which arms, by their place in the list; all of them where it's `true`. */
  crossings?: boolean | readonly number[];
  /** Lines to stop at, or to give way at. */
  stop?: boolean | readonly number[];
  yields?: readonly number[];
  signals?: boolean;
  /** The corners', in metres. */
  corner?: number;
  level?: number;
};
/** A junction of streets: its arms where they aren't drawn, and its crossings, stop lines and signals. */
export function crossroads(at: Point, { arms, crossings = true, signals = false, stop = signals, yields = [], corner = 5, level = 0 }: CrossroadsOptions, ids?: Naming): Stamped {
  const sheet = new Sheet(at, 0, ids, undefined, level);
  const has = (which: boolean | readonly number[], i: number) => (typeof which === "boolean" ? which : which.includes(i));
  const runs = arms.map((arm) => runOf(arm.line.map(sheet.ground.to)));
  const half = (arm: StampArm) => Math.max(...(carriageOf(arm.lanes) ?? [0]).map(Math.abs));
  for (const [i, arm] of arms.entries()) {
    const run = runs[i];
    if (!arm.there) sheet.road("arm", [[0, 0], ...run.points.slice(1)], arm.lanes, { kind: arm.kind ?? "street", ...(arm.name && { name: arm.name }) });
    // Clear of the broadest that runs across it, and of the corner into it.
    const dir = placeAt(run, 5).dir;
    const clear = Math.max(0, ...arms.flatMap((other, k) => {
      const way = placeAt(runs[k], 5).dir;
      const sine = Math.abs(way[0] * dir[1] - way[1] * dir[0]);
      return k === i || sine < 0.35 ? [] : [half(other) / sine];
    })) + corner;
    const [edges, into] = [carriageOf(arm.lanes), carriageOf(arm.lanes, "backward")];
    if (!edges || clear + 6 > lengthOf(run)) continue;
    const crossed = has(crossings, i);
    if (crossed) sheet.line("crossing", "crossing", acrossAt(run, clear + 1.5, edges));
    const line = clear + (crossed ? 5 : 0);
    if (into && (has(stop, i) || yields.includes(i))) sheet.line("stop", yields.includes(i) ? "yield" : "stop", acrossAt(run, line, into));
    // To the right of those who come, facing them.
    if (into && signals) {
      const { at: here, dir: out } = placeAt(run, line);
      sheet.thing("signal", "signal", moved(here, rightOf(out), into[0] - 0.8), out);
    }
  }
  return sheet.out;
}

// ---------------------------------------------------------------------------
// Ramps and interchanges

/** A ramp off one road at a place and onto another, running on from the way each heads there. */
export function ramp(from: { road: Pick<DrawnRoad, "line" | "lanes">; at?: Point }, to: { road: Pick<DrawnRoad, "line" | "lanes">; at?: Point }, { lanes = usualLanes("main", true), kind = "main", level = 0 }: { lanes?: Lane[]; kind?: RoadKind; level?: number } = {}, ids?: Naming): Stamped {
  const sheet = new Sheet(from.at ?? from.road.line[0], 0, ids, undefined, level);
  const [a, b] = [from, to].map(({ road }) => ({ line: road.line.map(sheet.ground.to), lanes: road.lanes }));
  const end = (road: string, at?: Point) => ({ road, ...(at && { at: sheet.ground.to(at) }) });
  const line = rampBetween(a, b, end("a", from.at), end("b", to.at));
  if (line) sheet.road("ramp", [...(from.at ? [sheet.ground.to(from.at)] : [line[0]]), ...line.slice(1, -1), ...(to.at ? [sheet.ground.to(to.at)] : [line[line.length - 1]])], lanes, { kind, ramp: true });
  return sheet.out;
}

export const interchangeKinds = ["diamond", "rounds", "clover", "trumpet"] as const;
export type InterchangeKind = (typeof interchangeKinds)[number];
export const interchangeNames: Record<InterchangeKind, string> = { diamond: "Ruterkryss", rounds: "Ruterkryss med rundkjøringer", clover: "Kløverbladkryss", trumpet: "Trompetkryss" };
export type InterchangeOptions = {
  /** The way the main road runs, and the other across it: at a right angle to its right where it isn't said. */
  bearing: number;
  across?: number;
  /** The main road's own line, for it to bend as that does. */
  line?: Point[];
  /** One of the main road's carriageways, driven ahead, and the strips of the other road. */
  main?: Lane[];
  cross?: Lane[];
  ramp?: Lane[];
  kind?: RoadKind;
  /** Between the main road's carriageways, in metres. */
  median?: number;
  /** The loops', or the roundabouts' out to their kerb, in metres. */
  radius?: number;
  /** From the main road's middle to where ramps meet the other road, in metres. */
  apart?: number;
  /** How far each road goes on from the middle: the main road, and the other. */
  reach?: number;
  crossReach?: number;
  /** The road on top. */
  over?: "main" | "cross";
};
/** A curve through some places from the right of the middle and ahead of it. */
const swept = (places: readonly W[]) => curvedThrough(places) as W[];
/** An interchange of a common kind; a trumpet's other road comes in from the right. */
export function interchange(at: Point, form: InterchangeKind, { bearing, across: way = bearing + 90, line, main = usualLanes("motorway"), cross = usualLanes("main"), ramp: slip = usualLanes("main", true), kind = "motorway", median = 2, radius, apart, reach = 300, crossReach = 190, over = "cross" }: InterchangeOptions, ids?: Naming): Stamped {
  const sheet = new Sheet(at, bearing, ids, way, 0, line);
  /** From the main road's middle to the line of each carriageway. */
  const side = median / 2 - edgesOf(main)[0];
  const [crossKind, up, down] = ["main" as const, over === "cross" ? 1 : 0, over === "main" ? 1 : 0];
  /** How far from the middle the road on top is a bridge. */
  const span = over === "cross" ? side + edgesOf(main)[1] + 8 : Math.max(...edgesOf(cross).map(Math.abs)) + 8;
  type Turn = (place: W) => W;
  const turns: Turn[] = [(place) => place, ([right, ahead]) => [-right, -ahead]];
  const slipRoad = (part: "ramp" | "loop", line: readonly W[], turn: Turn) => sheet.road(part, line.map(turn).map(sheet.at), slip, { kind, ramp: true });
  /** A road in pieces: over the other where it's between the two places it's a bridge. */
  const bridged = (part: "main" | "cross", line: readonly W[], axis: 0 | 1, lanes: readonly Lane[], on: number, sort: RoadKind) => {
    const cuts = on ? [-span, span] : [];
    const at = (value: number) => (axis ? [line[0][0], value] : [value, line[0][1]]) as W;
    const forth = line[line.length - 1][axis] > line[0][axis] ? 1 : -1;
    const all = [...line, ...cuts.filter((cut) => line.every((one) => Math.abs(one[axis] - cut) > 0.5) && Math.min(line[0][axis], line[line.length - 1][axis]) < cut && Math.max(line[0][axis], line[line.length - 1][axis]) > cut).map(at)].sort((a, b) => (a[axis] - b[axis]) * forth);
    for (const [low, high] of on ? [[-Infinity, -span], [-span, span], [span, Infinity]] : [[-Infinity, Infinity]]) {
      const piece = all.filter((one) => one[axis] > low - 0.01 && one[axis] < high + 0.01);
      if (piece.length > 1) sheet.road(part, piece.map(sheet.at), lanes, { kind: sort, level: on && low === -span ? on : 0 });
    }
  };

  const loop = Math.max(radius ?? 36, 20);
  const terminal = apart ?? (form === "clover" ? side + loop : 62);
  const off = Math.min(reach - 40, form === "clover" ? 215 : 205);
  // Each carriageway, with a point where ramps leave it and come in.
  for (const [k, turn] of turns.entries()) {
    const nodes = form === "clover" ? [-off, -terminal, terminal, off] : form === "trumpet" && k ? [loop, loop * 2 + 150] : [-off, off];
    const bends = line ? Array.from({ length: Math.floor((2 * reach) / 25) - 1 }, (_, i) => -reach + (i + 1) * 25).filter((one) => nodes.every((node) => Math.abs(node - one) > 8)) : [];
    bridged("main", [-reach, ...[...nodes, ...bends].sort((a, b) => a - b), reach].map((ahead): W => turn([side, ahead])), 1, main, down, kind);
  }

  if (form === "trumpet") {
    const joint = crossReach - 30;
    const inner: W = [-side - loop, 0];
    bridged("cross", [inner, [joint, 0], [crossReach, 0]], 0, cross, up, crossKind);
    const straight = turns[0];
    slipRoad("ramp", swept([[side, -off], [side + 9, -150], [66, -56], [joint - 30, -10], [joint, 0]]), straight);
    slipRoad("ramp", swept([[joint, 0], [joint - 30, 10], [66, 56], [side + 9, 150], [side, off]]), straight);
    // Off the far carriageway past the bridge and three quarters round, up onto it.
    const round = (angle: number, by: number): W => [-side - loop + Math.cos(angle) * by, -loop + Math.sin(angle) * by];
    slipRoad("loop", Array.from({ length: 19 }, (_, i) => (i === 18 ? inner : round(-(i / 18) * 1.5 * Math.PI, loop))), straight);
    // And from it round outside that, onto the far carriageway.
    const wide = (share: number) => loop + 15 * Math.min(1, share * 2);
    slipRoad("ramp", swept([inner, ...[0.2, 0.4, 0.6, 0.8, 1].map((share) => round((0.5 + share * 0.72) * Math.PI, wide(share))), [-side - 12, -loop * 2 - 70], [-side, -loop * 2 - 150]]), straight);
    return sheet.out;
  }

  const ring = radius ?? 20;
  const ends = form === "clover" ? [terminal, crossReach - 25] : [terminal];
  if (form !== "rounds") bridged("cross", [-crossReach, ...ends.map((one) => -one), ...ends, crossReach].sort((a, b) => a - b).map((right): W => [right, 0]), 0, cross, up, crossKind);
  else {
    bridged("cross", [[-terminal + ring - 3, 0], [terminal - ring + 3, 0]], 0, cross, up, crossKind);
    for (const turn of turns) sheet.road("cross", [[terminal + ring - 3, 0], [crossReach, 0]].map((one) => sheet.at(turn(one as W))), cross, { kind: crossKind });
  }
  for (const turn of turns) {
    if (form === "clover") {
      const bend = terminal - side;
      const round = (from: W, to: W, make: (sin: number, cos: number) => W) => Array.from({ length: 19 }, (_, i): W => (i === 0 ? from : i === 18 ? to : make(Math.sin((i / 18) * 1.5 * Math.PI), Math.cos((i / 18) * 1.5 * Math.PI))));
      // Left by the right: past the crossing three quarters round, off the main road and onto it.
      slipRoad("loop", round([side, terminal], [terminal, 0], (sin, cos) => [terminal - bend * cos, terminal + bend * sin]), turn);
      slipRoad("loop", round([terminal, 0], [side, -terminal], (sin, cos) => [terminal + bend * sin, -terminal + bend * cos]), turn);
      const end = crossReach - 25;
      const clear = terminal * 1.72;
      slipRoad("ramp", swept([[side, -off], [side + 9, -150], [clear, -clear], [end - 30, -14], [end, 0]]), turn);
      slipRoad("ramp", swept([[end, 0], [end - 30, 14], [clear, clear], [side + 9, 150], [side, off]]), turn);
      continue;
    }
    const aside = form === "rounds" ? 6 : 0;
    const drop = form === "rounds" ? Math.sqrt((ring - 3) ** 2 - aside ** 2) : 0;
    const [down, on]: W[] = [[terminal - aside, -drop], [terminal - aside, drop]];
    slipRoad("ramp", swept([[side, -off], [side + 7, -off + 55], [terminal * 0.52, -80], down]), turn);
    slipRoad("ramp", swept([on, [terminal * 0.52, 80], [side + 7, off - 55], [side, off]]), turn);
    if (form !== "rounds") continue;
    // Round it against the clock, through every road that meets it.
    const middle = turn([terminal, 0]);
    const met = [down, [terminal + ring - 3, 0] as W, on, [terminal - ring + 3, 0] as W].map(turn);
    const angleOf = ([x, y]: W) => (Math.atan2(y - middle[1], x - middle[0]) + 2 * Math.PI) % (2 * Math.PI);
    const all = [...met, ...Array.from({ length: 24 }, (_, i): W => [middle[0] + Math.cos((i / 12) * Math.PI) * (ring - 3), middle[1] + Math.sin((i / 12) * Math.PI) * (ring - 3)]).filter((one) => met.every((other) => between(one, other) > 2))].sort((a, b) => angleOf(a) - angleOf(b));
    sheet.road("ring", [...all, all[0]].map(sheet.at), [{ kind: "car", width: 6, dir: "forward" }], { kind: crossKind });
  }
  return sheet.out;
}

// ---------------------------------------------------------------------------
// Along a street

/** Along a line, on its right (`offset` metres from it to the nearest edge) or its left where that's negative; `from` and `to` how far along it. */
export type Alongside = { line: Point[]; from?: number; to?: number; offset?: number };
function laidAlong({ line, from = 0, to, offset = 0 }: Alongside, ids?: Naming, level?: number) {
  const sheet = new Sheet(line[0], 0, ids, undefined, level);
  const whole = runOf(line.map(sheet.ground.to));
  const run = stretchOf(whole, Math.min(from, to ?? Infinity), Math.max(from, to ?? lengthOf(whole))) ?? whole;
  const side = offset < 0 ? -1 : 1;
  /** Places at a distance out from the edge, along it. */
  const out = (by: number, piece: GroundLine = run) => beside(piece, () => offset + side * by);
  /** One such place and the way out from the street there. */
  const spot = (along: number, by: number): { at: W; away: W; dir: W } => {
    const { at, dir } = placeAt(run, along);
    const away = moved([0, 0], rightOf(dir), side);
    return { at: moved(at, rightOf(dir), offset + side * by), away, dir };
  };
  return { sheet, run, side, length: lengthOf(run), out, spot };
}

/** A stop: its platform by the kerb (`offset`), with a shelter, for a tram or a bus. */
export function stopAt(where: Alongside, { width = 3, shelter = true, bench = false, surface = "platform", level }: { width?: number; shelter?: boolean; bench?: boolean; surface?: Surface; level?: number } = {}, ids?: Naming): Stamped {
  const { sheet, length, out, spot } = laidAlong(where, ids, level);
  sheet.area("platform", surface, [...out(0), ...out(width).reverse()]);
  // Its back to the street's outside, open to the kerb.
  const back = spot(length / 2, Math.max(width - 0.9, width / 2));
  if (shelter) sheet.thing("shelter", "shelter", back.at, moved([0, 0], back.away, -1));
  if (bench) sheet.thing("bench", "bench", spot(length / 2 + 5, width - 0.6).at, moved([0, 0], back.away, -1));
  return sheet.out;
}

/** Rows of trees along a line, one at each offset, clear of `gaps`: side streets, crossings and gates. */
export function treeRows({ line, from, to, offsets, every = 8, gaps = [] }: { line: Point[]; from?: number; to?: number; offsets: readonly number[]; every?: number; gaps?: readonly { at: Point; reach: number }[] }, ids?: Naming): Stamped {
  const { sheet, run, length } = laidAlong({ line, from, to }, ids);
  const shut = gaps.flatMap(({ at, reach }): [number, number][] => {
    const { along, distance } = nearest(run, sheet.ground.to(at));
    return distance > reach + 15 ? [] : [[along - reach, along + reach]];
  }).sort((a, b) => a[0] - b[0]);
  const open: [number, number][] = [];
  let start = 0;
  for (const [low, high] of [...shut, [length, length] as const]) {
    if (low - start > 1) open.push([start, low]);
    start = Math.max(start, high);
  }
  for (const offset of offsets)
    for (const [low, high] of open) {
      const piece = stretchOf(run, low, high);
      if (piece) sheet.line("trees", "trees", beside(piece, () => offset), { every });
    }
  return sheet.out;
}

/** Parking by the kerb: along it, or nose in (`angle` 90), a bay marked off from the next. */
export function parkingBays(where: Alongside, { angle = 0, depth = angle ? 5 : 2.2, every = angle ? 2.5 : 6, cars = false, surface = "asphalt" }: { angle?: 0 | 90; depth?: number; every?: number; cars?: boolean; surface?: Surface } = {}, ids?: Naming): Stamped {
  const { sheet, length, out, spot } = laidAlong(where, ids);
  sheet.area("bays", surface, [...out(0), ...out(depth).reverse()], { over: true });
  const count = Math.max(1, Math.floor(length / every));
  for (let i = 0; i <= count; i++) sheet.line("mark", "solid", [spot((length * i) / count, 0).at, spot((length * i) / count, depth).at]);
  // Every bay but a few, the same ones each time.
  if (cars) for (let i = 0; i < count; i++) if ((i * 7) % 5) {
    const { at, dir, away } = spot((length * (i + 0.5)) / count, depth / 2);
    sheet.thing("car", "car", at, angle ? moved([0, 0], away, -1) : dir);
  }
  return sheet.out;
}

/** A bay off the carriageway for a bus, deliveries or a taxi (busslomme): its bottom as long as the stretch, led in and out over `taper` more at each end. */
export function bay(where: Alongside, { depth = 3, taper = 10, surface = "asphalt", bus = false }: { depth?: number; taper?: number; surface?: Surface; bus?: boolean } = {}, ids?: Naming): Stamped {
  const whole = groundAt(where.line[0]);
  const length = lengthOf(runOf(where.line.map(whole.to)));
  const [from, to] = [where.from ?? 0, where.to ?? length];
  const [start, end] = [Math.max(0, from - taper), Math.min(length, to + taper)];
  const { sheet, run, spot, out, side } = laidAlong({ ...where, from: start, to: end }, ids);
  const bottom = stretchOf(run, from - start, to - start) ?? run;
  sheet.area("bays", surface, [...out(-0.05), ...out(depth, bottom).reverse()], { over: true });
  if (bus) {
    const { at, dir } = spot((from + to) / 2 - start, depth / 2);
    sheet.thing("car", "bus", at, moved([0, 0], dir, side));
  }
  return sheet.out;
}

/** A kerb built out over the carriageway, its ends led in at a slant: at a corner, or for a crossing. */
export function builtOut(where: Alongside, { depth = 2.2, slant = 1.5, surface = "walk", tree = false }: { depth?: number; slant?: number; surface?: Surface; tree?: boolean } = {}, ids?: Naming): Stamped {
  const { sheet, run, length, out, spot, side } = laidAlong(where, ids);
  const lead = Math.min(slant, length / 3);
  const inner = stretchOf(run, lead, length - lead) ?? run;
  // In over the street from the kerb: the other way from where the rest lies.
  sheet.area("kerb", surface, [...out(0.05), ...beside(inner, () => (where.offset ?? 0) - side * depth).reverse()], { over: true });
  if (tree) sheet.thing("tree", "tree", spot(length / 2, -depth / 2).at, undefined, { size: 4 });
  return sheet.out;
}

/** A square: its floor, with trees `trees` metres apart in from its edge, benches along that and a fountain in its middle, each where it's asked for. */
export function square(ring: Point[], { surface = "paving", name, trees = 0, benches = 0, fountain = false, inset = 4, level }: { surface?: Surface; name?: string; trees?: number; benches?: number; fountain?: boolean; inset?: number; level?: number } = {}, ids?: Naming): Stamped {
  const sheet = new Sheet(ring[0], 0, ids, undefined, level);
  const corners = ring.map(sheet.ground.to);
  sheet.area("floor", surface, corners, name ? { name } : {});
  const round = runOf([...corners, corners[0]]);
  const inside = ([x, y]: W) => corners.reduce((odd, [ax, ay], i) => {
    const [bx, by] = corners[(i + 1) % corners.length];
    return ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !odd : odd;
  }, false);
  const clear = (at: W, by: number) => inside(at) && nearest(round, at).distance >= by - 0.05;
  const area = corners.reduce((sum, [ax, ay], i) => sum + ax * corners[(i + 1) % corners.length][1] - corners[(i + 1) % corners.length][0] * ay, 0) / 2;
  const middle: W = [corners.reduce((sum, [x]) => sum + x, 0) / corners.length, corners.reduce((sum, [, y]) => sum + y, 0) / corners.length];
  if (fountain && inside(middle)) sheet.thing("fountain", "fountain", middle);
  // In rows along its longest side.
  const longest = corners.map((at, i) => ({ at, to: corners[(i + 1) % corners.length] })).sort((a, b) => between(b.at, b.to) - between(a.at, a.to))[0];
  const run = runOf([longest.at, longest.to]);
  if (trees > 0 && lengthOf(run) > 1) {
    const { dir } = placeAt(run, 0);
    // The side of it the square's on.
    const inward = moved([0, 0], rightOf(dir), area > 0 ? 1 : -1);
    const wide = Math.max(...corners.map((at) => (at[0] - longest.at[0]) * inward[0] + (at[1] - longest.at[1]) * inward[1]));
    const rows = (room: number) => Math.max(1, Math.floor((room - 2 * inset) / trees) + 1);
    const [along, deep] = [rows(lengthOf(run)), rows(wide)];
    for (let k = 0; k < deep; k++)
      for (let i = 0; i < along; i++) {
        const [a, d] = [(lengthOf(run) - (along - 1) * trees) / 2 + i * trees, (wide - (deep - 1) * trees) / 2 + k * trees];
        const place = moved(moved(longest.at, dir, a), inward, d);
        if (clear(place, inset) && !(fountain && between(place, middle) < 5)) sheet.thing("tree", "tree", place);
      }
  }
  for (let i = 0; i < benches; i++) {
    const { at, dir } = placeAt(round, (lengthOf(round) * (i + 0.5)) / benches);
    const inward = moved([0, 0], rightOf(dir), area > 0 ? 1 : -1);
    const place = moved(at, inward, 1.4);
    if (inside(place)) sheet.thing("bench", "bench", place, inward);
  }
  return sheet.out;
}

/** The stamps by what a recipe and the editor's menu call them. */
export const stampNames = {
  roundabout: "Rundkjøring",
  crossroads: "Kryss",
  ramp: "Rampe",
  ...interchangeNames,
  stop: "Holdeplass",
  trees: "Trerekker",
  parking: "Parkering",
  bay: "Busslomme",
  buildout: "Fortausutvidelse",
  square: "Plass",
} as const;
export type StampKind = keyof typeof stampNames;

// ---------------------------------------------------------------------------
// In a drawing

/** A stamp laid in a drawing: the roads there cut where it opens them, the first piece of each keeping its id, and what's cut set to meet the stamp's own. */
export function laidIn(drawing: MapDrawing, { opening, ...made }: Stamped, id: (road: DrawnRoad, piece: number) => string = () => shortId("r")): MapDrawing {
  const roads = opening
    ? drawing.roads.flatMap((road): DrawnRoad[] => {
        if (road.level !== opening.level || (opening.roads && !opening.roads.includes(road.id))) return [road];
        const ground = groundAt(opening.at);
        const run = runOf(road.line.map(ground.to));
        const ends = made.roads.flatMap(({ line }) => [line[0], line[line.length - 1]]).map((point) => ({ point, at: ground.to(point) }));
        const cuts: number[] = [];
        for (let next = outOf(run, [0, 0], opening.radius); next !== undefined; next = outOf(run, [0, 0], opening.radius, next + 0.5)) cuts.push(next);
        if (!cuts.length) return between(run.points[0], [0, 0]) < opening.radius ? [] : [road];
        const stops = [0, ...cuts, lengthOf(run)];
        const pieces = stops.slice(1).flatMap((to, i) => {
          const from = stops[i];
          const piece = between(placeAt(run, (from + to) / 2).at, [0, 0]) > opening.radius ? stretchOf(run, from, to) : undefined;
          return piece && lengthOf(piece) > 1 ? [piece.points] : [];
        });
        return pieces.map((points, i) => {
          const line = points.map(ground.from).map((point, k) => (k && k < points.length - 1 ? point : (ends.find(({ at }) => between(at, points[k]) < 1)?.point ?? point)));
          return { ...road, line, ...(i && { id: id(road, i + 1), lanes: road.lanes.map((lane) => ({ ...lane })) }) };
        });
      })
    : drawing.roads;
  const all = { ...drawing, roads: [...roads, ...made.roads] };
  for (const list of ["areas", "lines", "things"] as const) if (made[list].length) Object.assign(all, { [list]: [...(drawing[list] ?? []), ...made[list]] });
  return { ...all, roads: metAt(all.roads, made.roads.flatMap(({ line }) => [line[0], line[line.length - 1]])) };
}
/** Roads with a point at each of some places that lies on them, so what ends there meets them. */
export function metAt(roads: readonly DrawnRoad[], places: readonly Point[]): DrawnRoad[] {
  if (!places.length) return [...roads];
  const ground = groundAt(places[0]);
  const spots = places.map((point) => ({ point, at: ground.to(point) }));
  return roads.map((road) => {
    let points = road.line.map(ground.to);
    const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
    const box = [Math.min(...xs) - 1, Math.min(...ys) - 1, Math.max(...xs) + 1, Math.max(...ys) + 1];
    let line = road.line;
    for (const { point, at } of spots) {
      if (at[0] < box[0] || at[0] > box[2] || at[1] < box[1] || at[1] > box[3]) continue;
      // One as good as there already is that place itself: they meet where their points are the same.
      const there = points.findIndex((one) => between(one, at) < 0.16);
      if (there >= 0) {
        if (!samePlace(line[there], point)) line = line.with(there, point);
        continue;
      }
      const next = pointedAt(points, at);
      if (!next) continue;
      const i = next.findIndex((one) => one === at);
      points = next;
      line = [...line.slice(0, i), point, ...line.slice(i)];
    }
    return line === road.line ? road : { ...road, line };
  });
}
