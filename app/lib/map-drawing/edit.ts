/**
 * What's done to a project's drawn roads (map-drawing/model.ts) as they're edited
 * on the map: points pulled, set to meet other roads and taken out, a road
 * laid, cut in two or joined, a ramp between two. Worked out on a plane in
 * metres (plane.ts); a place no one moved is given back as it was, so roads
 * that share it still do. Pure.
 */
import type { Point } from "../data";
import { planeAt } from "../draw-geometry";
import { douglasPeucker } from "../geometry";
import { type DrawnRoad, type RoadKind, drawnRoadId, mostPoints, placeKey, placeOf, usualLanes } from "./model";
import { type Place, type RampEnd, apart, bentRoad, endsAt, joinedAt, meets, movedPoint, rampBetween } from "./plane";
import { type Lane, turned } from "../street";

/** A road with its line on the plane. */
export type FlatRoad = Omit<DrawnRoad, "line"> & { line: Place[] };
/** How far from an end pulled a long road follows, in metres. */
const follows = 160;

/** Roads laid out on a plane at a place, and back. */
export class RoadPlane {
  private plane: ReturnType<typeof planeAt>;
  /** Places on the plane as they are on the map. */
  private known = new Map<string, Point>();
  /** The roads laid out, by what they're laid out as. */
  private laid = new WeakMap<FlatRoad, DrawnRoad>();
  constructor(at: Point) {
    this.plane = planeAt(at);
  }
  to(point: Point): Place {
    const place = this.plane.to(point);
    this.known.set(String(place), point);
    return place;
  }
  from(place: Place): Point {
    return this.known.get(String(place)) ?? placeOf(this.plane.from(place));
  }
  flat(roads: readonly DrawnRoad[]): FlatRoad[] {
    return roads.map((road) => {
      const flat = { ...road, line: road.line.map((point) => this.to(point)) };
      this.laid.set(flat, road);
      return flat;
    });
  }
  /** Back on the map: those no one's touched, the same ones. */
  mapped = (roads: readonly FlatRoad[]): DrawnRoad[] => roads.map((road) => this.laid.get(road) ?? { ...road, line: road.line.map((place) => this.from(place)) });
}

/** How far a curve's points may be from it, in metres, and how far apart they're tried. */
const [fine, tried] = [0.12, 3];
const offLine = ([x, y]: Place, [ax, ay]: Place, [bx, by]: Place) => {
  const [dx, dy] = [bx - ax, by - ay];
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
};
/** The way from `b` to `c` on a curve through places before and after them too, without `b` (a centripetal Catmull–Rom, which neither loops nor swings out). */
function curveOn(a: Place, b: Place, c: Place, d: Place): Place[] {
  const [t1, t2, t3] = [[a, b], [b, c], [c, d]].reduce<number[]>((all, [from, to]) => [...all, (all.at(-1) ?? 0) + Math.sqrt(Math.max(apart(from, to), 0.01))], []);
  const steps = Math.max(1, Math.ceil(apart(b, c) / tried));
  const curve = Array.from({ length: steps + 1 }, (_, k): Place => {
    const t = t1 + ((t2 - t1) * k) / steps;
    const mix = (from: Place, to: Place, start: number, end: number): Place => {
      const share = (t - start) / (end - start);
      return [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share];
    };
    const [p, q, r] = [mix(a, b, 0, t1), mix(b, c, t1, t2), mix(c, d, t2, t3)];
    return mix(mix(p, q, 0, t2), mix(q, r, t1, t3), t1, t2);
  });
  // Its ends themselves: other roads may meet them.
  return [...douglasPeucker([b, ...curve.slice(1, -1), c], fine, offLine)].slice(1);
}
const mirrored = (at: Place, by: Place): Place => [2 * by[0] - at[0], 2 * by[1] - at[1]];
/** A line through some places as a road runs through them, rather than from corner to corner. */
export function curvedThrough(line: readonly Place[]): Place[] {
  if (line.length < 3) return [...line];
  return line.slice(1).reduce<Place[]>((all, to, i) => [...all, ...curveOn(line[i - 1] ?? mirrored(to, line[i]), line[i], to, line[i + 2] ?? mirrored(line[i], to))], [line[0]]);
}
/** How long the way to the next point is, in metres, and how sharp the turn, in radians, for a point pulled there to be a corner to round. */
const [bare, sharp] = [10, 0.08];
/** A road's line with the way to and from a point just pulled a curve, where nothing lies on it; and where that point is in it then. */
export function easedAt(line: readonly Place[], index: number): { line: Place[]; index: number } {
  const [before, at, after] = [line[index - 1], line[index], line[index + 1]];
  if (!before || !after || apart(before, at) < bare || apart(at, after) < bare) return { line: [...line], index };
  const turn = Math.atan2((at[0] - before[0]) * (after[1] - at[1]) - (at[1] - before[1]) * (after[0] - at[0]), (at[0] - before[0]) * (after[0] - at[0]) + (at[1] - before[1]) * (after[1] - at[1]));
  if (Math.abs(turn) < sharp) return { line: [...line], index };
  const to = curveOn(line[index - 2] ?? mirrored(at, before), before, at, after);
  const from = curveOn(before, at, after, line[index + 2] ?? mirrored(at, after));
  return { line: [...line.slice(0, index), ...to, ...from, ...line.slice(index + 2)], index: index + to.length - 1 };
}

/** A road's point pulled to a place, the road and those that meet there following. */
export const pulled = (roads: readonly FlatRoad[], own: string, index: number, between: [number, number], to: Place) => bentRoad(roads, own, index, between, to, follows);
/** Where a road's end let go, or a new one's point, meets another within `metres`. */
export const metBy = (roads: readonly FlatRoad[], own: string | undefined, from: Place | undefined, at: Place, metres: number) =>
  meets(from ? roads.filter((road) => !endsAt(road, from)) : roads, own === undefined ? undefined : { id: own }, at, metres);
/** The roads with a point where one of them ends on another. */
export const met = (roads: readonly FlatRoad[], own: string, at: Place) => joinedAt(roads, own, at);
export { apart, movedPoint };

/** A new road through some places: going on from the end of one there, it's as that one is. */
export function laidRoad(roads: readonly FlatRoad[], line: readonly Place[], kind: RoadKind): FlatRoad {
  const key = String(line[0]);
  const before = roads.find((road) => endsAt(road, line[0]));
  const from = before && { ...before, forward: String(before.line[before.line.length - 1]) === key };
  const own = from
    ? { kind: from.kind, ...(from.name && { name: from.name }), ...(from.ramp && { ramp: from.ramp }), lanes: from.forward ? from.lanes.map((lane) => ({ ...lane })) : turned(from.lanes), level: from.tunnel ? 0 : from.level }
    : { kind, lanes: usualLanes(kind), level: 0 };
  return { id: drawnRoadId(), ...own, line: curvedThrough(line).slice(0, mostPoints) };
}
/** A ramp from one road to another where they're pressed. */
export function laidRamp(roads: readonly FlatRoad[], from: RampEnd, to: RampEnd): FlatRoad | undefined {
  const [a, b] = [from, to].map((end) => roads.find(({ id }) => id === end.road));
  const line = a && b && a !== b ? rampBetween(a, b, from, to) : undefined;
  if (!a || !b || !line) return undefined;
  const kind = [a.kind, b.kind].find((one) => one === "motorway" || one === "main") ?? "street";
  return { id: drawnRoadId(), kind, ramp: true, line, lanes: usualLanes(kind, true), level: a.level === b.level && !a.tunnel ? a.level : 0 };
}

// ---------------------------------------------------------------------------
// On the map as they are.

/** A road without one of its points; as it was where it has no more than two. */
export const without = (road: DrawnRoad, index: number): DrawnRoad => (road.line.length > 2 ? { ...road, line: road.line.filter((_, i) => i !== index) } : road);

/** A road cut in two at one of its points, for a part of it to go over or under, or have other strips; the first keeps its id. */
export function cutAt(roads: readonly DrawnRoad[], id: string, index: number): { roads: DrawnRoad[]; made: string } | undefined {
  const road = roads.find((one) => one.id === id);
  if (!road || index < 1 || index > road.line.length - 2) return undefined;
  const made = drawnRoadId();
  return {
    roads: roads.flatMap((one) => (one === road ? [{ ...road, line: road.line.slice(0, index + 1) }, { ...road, id: made, line: road.line.slice(index), lanes: road.lanes.map((lane) => ({ ...lane })) }] : [one])),
    made,
  };
}

/** The road that ends where one of another's ends is, alone there: the two could be one. */
export function goesOnIn(roads: readonly DrawnRoad[], road: DrawnRoad, index: number): DrawnRoad | undefined {
  if (index !== 0 && index !== road.line.length - 1) return undefined;
  const key = placeKey(road.line[index]);
  const there = roads.filter((one) => one.id !== road.id && one.line.some((point) => placeKey(point) === key));
  const [other] = there;
  const [first, last] = other ? [other.line[0], other.line[other.line.length - 1]].map(placeKey) : [];
  if (there.length !== 1 || first === last || (first !== key && last !== key) || road.line.length + other.line.length - 1 > mostPoints) return undefined;
  return other;
}
/** Two roads end to end as one, all of it as the first is. */
export function joinedWith(roads: readonly DrawnRoad[], road: DrawnRoad, index: number): { roads: DrawnRoad[]; point: number } | undefined {
  const other = goesOnIn(roads, road, index);
  if (!other) return undefined;
  const key = placeKey(road.line[index]);
  const atStart = placeKey(other.line[0]) === key;
  const on = atStart ? other.line : [...other.line].reverse();
  const line = index === 0 ? [...[...on].reverse(), ...road.line.slice(1)] : [...road.line, ...on.slice(1)];
  return { roads: roads.flatMap((one) => (one.id === other.id ? [] : one.id === road.id ? [{ ...road, line }] : [one])), point: index === 0 ? on.length - 1 : index };
}

const same = (a: readonly Lane[], b: readonly Lane[]) => JSON.stringify(a.map(({ kind, width, dir }) => [kind, width, dir])) === JSON.stringify(b.map(({ kind, width, dir }) => [kind, width, dir]));
/** A road as another sort: with that sort's usual strips where it has its own sort's, or can't have them. */
export function asKind(road: DrawnRoad, kind: RoadKind): DrawnRoad {
  const plain = same(road.lanes, usualLanes(road.kind, road.ramp));
  const swaps = plain || (kind === "path") !== (road.kind === "path");
  const ramp = kind === "path" ? undefined : road.ramp;
  return { ...road, kind, ramp, ...(swaps && { lanes: usualLanes(kind, ramp) }) };
}
