/**
 * What one press on the map lays there by itself, set to the streets it's
 * pressed on, today's and drawn alike (`Way`): a stamp (stamps.ts) in the
 * junction or along the kerb, a crossing from kerb to kerb, an arrow or a car
 * in its lane, a bench facing the street. Pure.
 */
import type { Point } from "../data";
import { type Lane, laneOffsets, turned } from "../street";
import { type GroundLine, type W, bearingOf, bearingsApart, lengthOf, nearest, placeAt, rightOf } from "../street-line";
import { added } from "./elements";
import { type Ground, beside, between, crossingOf, groundAt, moved, runOf, stretchOf, wayOf } from "./ground";
import { type DrawnLine, type DrawnRoad, type DrawnThing, type ElementList, type LineKind, type MapDrawing, type RoadKind, type ThingKind, drawnRoadId, elementLists, isPaved, lineId, motor, thingId, thingInfo, usualLanes } from "./model";
import { type InterchangeKind, type StampArm, type Stamped, armOut, builtOut, crossroads, headingRound, interchange, interchangeKinds, laidIn, parkingBays, roundabout, square, stopAt, treeRows } from "./stamps";

/** A street at a place: its line, and its strips left to right along it, the first from `left` metres right of it. */
export type Way = { line: readonly Point[]; lanes: readonly Lane[]; left: number; kind: RoadKind; /** One of the drawing's roads, by its id. */ drawn?: string };

/** The stamps in the editor's menu, with what they're called there. */
export const placedStamps = {
  roundabout: "Rundkjøring",
  crossroads: "Kryss",
  stop: "Holdeplass",
  square: "Plass",
  trees: "Trerekker",
  parking: "Parkering",
  buildout: "Bredere fortau",
  diamond: "Ruterkryss",
  rounds: "To rundkjøringer",
  clover: "Kløverblad",
  trumpet: "Trompet",
} as const;
export type PlacedStamp = keyof typeof placedStamps;
export const placedStampKinds = Object.keys(placedStamps) as PlacedStamp[];

const strips = ({ lanes, left }: Way) => laneOffsets(lanes, -left);
const spanOf = (all: readonly { from: number; to: number }[]): [number, number] | undefined => (all.length ? [Math.min(...all.map(({ from }) => from)), Math.max(...all.map(({ to }) => to))] : undefined);
/** A street's carriageway across, in metres right of its line. */
export const kerbsOf = (way: Way) => spanOf(strips(way).filter(({ lane }) => isPaved(lane)));
/** All of it across. */
export const reachOf = (way: Way): [number, number] => [way.left, way.left + way.lanes.reduce((sum, { width }) => sum + width, 0)];

type Laid = { way: Way; run: GroundLine; along: number; offset: number; distance: number; dir: W; beyond: number };
/** The streets a place is on or by, the nearest first, on the ground round it. */
function laidRound(ground: Ground, at: Point, ways: readonly Way[], within: number): Laid[] {
  const here = ground.to(at);
  return ways
    .flatMap((way): Laid[] => {
      const run = runOf(way.line.map(ground.to));
      if (run.points.length < 2) return [];
      const { along, offset, distance, dir, beyond } = nearest(run, here);
      return distance <= within ? [{ way, run, along, offset, distance, dir, beyond }] : [];
    })
    .sort((a, b) => a.distance - b.distance);
}
/** The street a place lies on, from edge to edge and a little past. */
const streetUnder = (ground: Ground, at: Point, ways: readonly Way[], past = 1) =>
  laidRound(ground, at, ways, 40).find(({ way, offset, beyond }) => {
    const [left, right] = reachOf(way);
    return beyond <= past && offset > left - past && offset < right + past;
  });

// ---------------------------------------------------------------------------
// Junctions

/** How far off a straight line a road may run and still be drawn as one, in metres. */
const bent = 1.5;
/** How far from the press a junction is found, how far its arms are followed, and how alike two ways out are one, in metres and degrees. */
const [junctionWithin, armLength, oneArm] = [22, 60, 22];
const crossways = (a: W, b: W) => Math.abs(a[0] * b[1] - a[1] * b[0]) > Math.sin((25 * Math.PI) / 180);
/** Where streets meet by a place, and each one's way out from there. */
function junctionAt(at: Point, ways: readonly Way[]): { at: Point; bearing: number; across?: number; arms: StampArm[] } {
  const ground = groundAt(at);
  const all = laidRound(ground, at, ways, junctionWithin + 40);
  const first = all[0]?.distance <= Math.max(junctionWithin / 2, ...all.slice(0, 1).flatMap(({ way }) => reachOf(way).map(Math.abs))) ? all[0] : undefined;
  if (!first) return { at, bearing: 0, arms: [] };
  const meets = all.flatMap((other) => {
    const spot = crossways(first.dir, other.dir) ? crossingOf(first.run, other.run, 1.5, [0, 0]) : undefined;
    return spot && between(spot, [0, 0]) < junctionWithin ? [{ spot, other }] : [];
  }).sort((a, b) => between(a.spot, [0, 0]) - between(b.spot, [0, 0]))[0];
  const spot = meets?.spot ?? placeAt(first.run, first.along).at;
  const out: { arm: StampArm; bearing: number }[] = [];
  const point = ground.from(spot);
  for (const one of all) {
    const { along, distance } = nearest(one.run, spot);
    if (distance > 2.5) continue;
    for (const end of [lengthOf(one.run), 0]) {
      if (Math.abs(end - along) < 3) continue;
      const line = followed(one.run, along, end, all, armLength);
      const bearing = bearingOf(placeAt(runOf(line), Math.min(12, lengthOf(runOf(line)))).dir);
      // Two ways one way out, a street and its cycle lane say, are one: the drawn one, or the broader.
      const rival = out.findIndex((other) => bearingsApart(other.bearing, bearing) < oneArm);
      const lanes = end ? [...one.way.lanes] : turned(one.way.lanes);
      const arm = { line: [point, ...line.slice(1).map(ground.from)], lanes, kind: one.way.kind, there: true as const };
      if (rival < 0) out.push({ arm, bearing });
      else if (out[rival].arm.lanes.length < lanes.length) out[rival] = { arm, bearing };
    }
  }
  return { at: point, bearing: bearingOf(nearest(first.run, spot).dir), ...(meets && { across: bearingOf(meets.other.dir) }), arms: out.map(({ arm }) => arm) };
}
/** A street followed from a place on it past its end, on into the one that goes on there. */
function followed(run: GroundLine, along: number, end: number, all: readonly Pick<Laid, "run">[], length: number): W[] {
  let line = stretchOf(run, along, end)?.points ?? [];
  for (let turn = 0; turn < 24 && line.length > 1 && lengthOf(runOf(line)) < length; turn++) {
    const [before, last] = line.slice(-2);
    const heads: W = [last[0] - before[0], last[1] - before[1]];
    const next = all
      .filter((one) => one.run !== run)
      .flatMap(({ run: { points } }) => [points, [...points].reverse()])
      .find((points) => between(points[0], last) < 0.3 && bearingsApart(bearingOf(heads), bearingOf([points[1][0] - points[0][0], points[1][1] - points[0][1]])) < 35);
    if (!next) break;
    line = [...line, ...next.slice(1)];
  }
  return stretchOf(runOf(line), 0, length)?.points ?? line;
}
/** The road through a place, `reach` metres each way through whatever pieces it's in, the way of `bearing`; none where it's as good as straight. */
function throughAt(at: Point, bearing: number, reach: number, lines: readonly (readonly Point[])[]): Point[] | undefined {
  const ground = groundAt(at);
  const all = lines.map((line) => ({ run: runOf(line.map(ground.to)) })).filter(({ run }) => run.points.length > 1);
  const [own] = all
    .map(({ run }) => ({ run, ...nearest(run, [0, 0]) }))
    .filter(({ distance, dir }) => distance < 2 && !crossways(dir, wayOf(bearing)))
    .sort((a, b) => a.distance - b.distance);
  if (!own) return undefined;
  const [back, on] = [0, lengthOf(own.run)].map((end) => followed(own.run, own.along, end, all, reach));
  if (back.length < 2 || on.length < 2) return undefined;
  const line = [...[...back].reverse(), ...on.slice(1)];
  const whole = runOf(line);
  const [first, last] = [line[0], line[line.length - 1]];
  const straight = runOf([first, last]);
  if (line.every((point) => nearest(straight, point).distance < bent)) return undefined;
  const { dir } = nearest(whole, [0, 0]);
  return (bearingsApart(bearingOf(dir), bearing) > 90 ? [...line].reverse() : line).map(ground.from);
}
/** Roads without their part along a line, up to `reach` metres each way from a place on it, where something else takes over. */
function openedAlong(roads: readonly DrawnRoad[], line: readonly Point[], at: Point, reach: number): DrawnRoad[] {
  const ground = groundAt(at);
  const route = runOf(line.map(ground.to));
  const middle = nearest(route, [0, 0]).along;
  const ends = [middle - reach, middle + reach].filter((along) => along > 0 && along < lengthOf(route)).map((along) => placeAt(route, along).at);
  const inside = (place: W) => {
    const { along, distance, beyond } = nearest(route, place);
    return !beyond && distance < 25 && Math.abs(along - middle) < reach;
  };
  return roads.flatMap((road) => {
    const run = runOf(road.line.map(ground.to));
    const cuts = ends.map((end) => nearest(run, end)).filter(({ distance, beyond }) => distance < 25 && !beyond).map(({ along }) => along);
    const stops = [0, ...cuts.sort((a, b) => a - b), lengthOf(run)];
    return stops.slice(1).flatMap((to, i) => {
      const piece = to - stops[i] > 1 && !inside(placeAt(run, (stops[i] + to) / 2).at) ? stretchOf(run, stops[i], to) : undefined;
      return piece ? [piece.points] : [];
    }).map((points, i) => ({ ...road, line: points.map(ground.from), ...(i && { id: drawnRoadId(), lanes: road.lanes.map((lane) => ({ ...lane })) }) }));
  });
}
/** Four ways out, as where nothing is, or those lacking of them: a road's two, and one to each side. */
const armsRound = (at: Point, bearing: number, turns: readonly number[]) => turns.map((turn) => armOut(at, bearing + turn, usualLanes("street"), armLength, { kind: "street" }));

// ---------------------------------------------------------------------------
// Stamps

/** How long a stretch along a street each takes, in metres. */
const stretch = { stop: 24, parking: 30, buildout: 9, trees: 60 } as const;
/** A square's sides, in metres. */
const [squareLong, squareDeep] = [28, 18];

/** A stamp laid where it's pressed, and what it has made. */
export function stamped(drawing: MapDrawing, kind: PlacedStamp, at: Point, ways: readonly Way[]): { drawing: MapDrawing; ids: string[] } {
  const done = (made: Stamped, next = laidIn(drawing, made)) => ({ drawing: next, ids: elementLists.flatMap((list) => made[list].map(({ id }) => id)) });
  if (kind === "roundabout" || kind === "crossroads") {
    const there = junctionAt(at, ways);
    if (kind === "roundabout") {
      const large = there.arms.some((arm) => arm.kind === "main" || arm.kind === "motorway");
      return done(roundabout(there.at, { radius: large ? 17 : 14, arms: there.arms.length ? there.arms : armsRound(at, 0, [0, 90, 180, 270]), crossings: !large }));
    }
    const arms = there.arms.length > 2 ? there.arms : [...there.arms, ...armsRound(there.at, there.bearing, there.arms.length ? [90, 270] : [0, 90, 180, 270])];
    const made = crossroads(there.at, { arms });
    return done(made);
  }
  if ((interchangeKinds as readonly string[]).includes(kind)) {
    const there = junctionAt(at, ways);
    const [reach, crossReach] = [300, 190];
    // Where the main road bends, so does what's laid on it.
    const line = throughAt(there.at, there.bearing, reach + 40, [...ways.filter(({ drawn }) => !drawn), ...drawing.roads.filter(({ kind }) => kind !== "path")].map(({ line }) => line));
    const main = line && runOf(line.map(groundAt(there.at).to));
    const made = interchange(there.at, kind as InterchangeKind, { bearing: main ? bearingOf(headingRound(main, nearest(main, [0, 0]).along, 20)) : there.bearing, across: there.across, line, reach, crossReach });
    // The drawn roads it's laid on end where its own begin.
    const ground = groundAt(there.at);
    const on = laidRound(ground, there.at, ways, 40).flatMap(({ way, dir }) => (way.drawn ? [{ id: way.drawn, along: !crossways(dir, wayOf(there.bearing)) }] : []));
    let roads = drawing.roads;
    for (const [along, radius] of [[true, reach], [false, crossReach]] as const) {
      const ids = new Set(on.filter((one) => one.along === along).map(({ id }) => id));
      if (along && line) {
        roads = openedAlong(roads, line, there.at, reach);
        continue;
      }
      const cut = laidIn({ roads: roads.filter(({ id }) => ids.has(id)) }, { ...made, opening: { at: there.at, radius, level: 0 } }).roads.slice(0, -made.roads.length);
      roads = [...roads.filter(({ id }) => !ids.has(id)), ...cut];
    }
    return done(made, laidIn({ ...drawing, roads }, made));
  }
  const ground = groundAt(at);
  const street = laidRound(ground, at, ways, 40).find(({ beyond, way, offset }) => beyond < 1 && offset > reachOf(way)[0] - 12 && offset < reachOf(way)[1] + 12);
  const kerbs = street && kerbsOf(street.way);
  if (kind === "square") {
    const edges = street && reachOf(street.way);
    const run = street ? stretchOf(street.run, street.along - squareLong / 2, street.along + squareLong / 2) : undefined;
    const side = street && street.offset < 0 ? -1 : 1;
    const near = edges ? edges[side < 0 ? 0 : 1] : -squareDeep / 2;
    const line = run ?? runOf([[-squareLong / 2, 0], [squareLong / 2, 0]]);
    return done(square([...beside(line, () => near), ...beside(line, () => near + side * squareDeep).reverse()].map(ground.from), { trees: 7, benches: 4 }));
  }
  // Along the kerb it's nearest, or by itself.
  const long = stretch[kind as keyof typeof stretch];
  const side = street && street.offset < 0 ? 0 : 1;
  const where = street
    ? { line: [...street.way.line], from: Math.max(0, street.along - long / 2), to: Math.min(lengthOf(street.run), street.along + long / 2), offset: (kerbs ?? reachOf(street.way))[side] }
    : { line: ([[-long / 2, 0], [long / 2, 0]] as W[]).map(ground.from), offset: 0 };
  if (kind === "stop") return done(stopAt(where, { bench: true }));
  if (kind === "parking") return done(parkingBays(where, { cars: true }));
  if (kind === "buildout") return done(builtOut(where));
  return done(treeRows({ ...where, offsets: kerbs ? [kerbs[0] - 1.2, kerbs[1] + 1.2] : [-4, 4] }));
}

// ---------------------------------------------------------------------------
// Alone

/** Those that go over a street, from kerb to kerb; the last two over the lanes of those who stop there alone. */
export const crossesStreets = (kind: LineKind) => kind === "crossing" || kind === "cyclecrossing" || stops(kind);
const stops = (kind: LineKind) => kind === "stop" || kind === "yield";
/** A crossing, or a line to stop at, straight over the street it's pressed on; none where that's no street. */
export function acrossStreet(kind: LineKind, at: Point, ways: readonly Way[]): DrawnLine | undefined {
  if (!crossesStreets(kind)) return undefined;
  const ground = groundAt(at);
  const on = streetUnder(ground, at, ways.filter((way) => kerbsOf(way)));
  if (!on) return undefined;
  const lanes = strips(on.way);
  const under = lanes.find(({ lane, from, to }) => motor(lane) && on.offset >= from && on.offset <= to)?.lane.dir;
  const span = stops(kind) && (under === "forward" || under === "backward") ? spanOf(lanes.filter(({ lane }) => (motor(lane) || lane.kind === "cycle") && lane.dir === under)) : kerbsOf(on.way);
  if (!span) return undefined;
  const { at: foot, dir } = placeAt(on.run, on.along);
  // From left to right by those who come, as a give-way line's teeth are told.
  const ends = under === "backward" ? [span[1], span[0]] : span;
  return { id: lineId(), kind, line: ends.map((offset) => ground.from(moved(foot, rightOf(dir), offset))) };
}

/** What goes in a lane, and which. */
const inLane = (kind: ThingKind, { kind: lane, rails }: Lane) => (kind === "cycle" ? lane === "cycle" || lane === "cycleway" : kind === "tram" ? lane === "tram" || Boolean(rails) : lane === "car" || lane === "bus" || (kind === "car" && lane === "parking"));
/** A thing where it's pressed: what's driven or painted in a lane in the middle of it, headed its way; what faces a way, facing the street. */
export function thingAt(kind: ThingKind, at: Point, ways: readonly Way[]): DrawnThing {
  const plain: DrawnThing = { id: thingId(), kind, at };
  const { turns, group } = thingInfo[kind];
  if (!turns) return plain;
  const ground = groundAt(at);
  if (group === "arrow" || group === "vehicle") {
    const on = streetUnder(ground, at, ways, 0);
    const strip = on && strips(on.way).find(({ lane, from, to }) => on.offset >= from && on.offset <= to && inLane(kind, lane));
    if (!on) return { ...plain, bearing: 0 };
    const back = strip ? strip.lane.dir === "backward" || (strip.lane.dir !== "forward" && on.offset < 0) : on.offset < 0;
    const { at: foot, dir } = placeAt(on.run, on.along);
    return { ...plain, bearing: Math.round(bearingOf(dir) + (back ? 180 : 0)) % 360, ...(strip && { at: ground.from(moved(foot, rightOf(dir), (strip.from + strip.to) / 2)) }) };
  }
  const by = laidRound(ground, at, ways, 25)[0];
  if (!by) return { ...plain, bearing: 0 };
  const out = rightOf(by.dir);
  // A signal looks along the street at those who come; the rest look at the street.
  if (kind === "signal") return { ...plain, bearing: Math.round(bearingOf(by.dir) + (by.offset < 0 ? 0 : 180)) % 360 };
  return { ...plain, bearing: Math.round(bearingOf(by.offset < 0 ? out : [-out[0], -out[1]])) % 360 };
}

/** Some elements put in a drawing, and their ids. */
export const laidDown = (drawing: MapDrawing, more: Partial<Pick<MapDrawing, ElementList>>) => ({ drawing: added(drawing, more), ids: elementLists.flatMap((list) => (more[list] ?? []).map(({ id }) => id)) });
