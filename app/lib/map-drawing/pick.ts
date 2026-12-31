/**
 * Which of a map drawing's elements lie at a place, the one on top first, as
 * they're laid by rule (docs/map-drawing.md), and the ground each covers: what
 * a press on the map picks, and what's washed as it's pointed at. Pure.
 */
import { ringArea } from "../draw-geometry";
import { extentOf, holds } from "../street-geometry";
import { type GroundLine, type W, distinct, groundLine, metresPerWorld, nearest, normals, worldOf } from "../street-line";
import { type Found, elementsIn } from "./elements";
import { edgesOf } from "./lines";
import { type LineKind, type MapDrawing, type ThingKind, lineInfo, liesOver, thingInfo } from "./model";

/** What lies over what on a plane, the top first. */
export const tiers = { thing: 0, line: 1, over: 2, road: 3, under: 4 } as const;
/** An element's ground: its outline and how far that reaches in world pixels, the plane it's on, and where in that. */
type Footprint = {
  ring: W[];
  box: [west: number, north: number, east: number, south: number];
  perMetre: number;
  level: number;
  tier: number;
  /** Down its middle, where it's drawn along a line. */
  line?: GroundLine;
  /** How far a place lies from it, in metres, none past `slack`; negative inside. `by`: which of several alike it is, the least first. */
  at: (place: W, slack: number) => { off: number; by: number } | undefined;
};

/** How far to each side of its line a line is pressed, in metres. */
const halfOf = (kind: LineKind, width = lineInfo[kind].width) => (kind === "trees" ? 2.2 : kind === "rails" ? 0.9 : Math.max(0.35, (width ?? 0) / 2));
/** What faces a way, how long it is ahead and how wide, at its usual size; the rest are round. */
const plates: Partial<Record<ThingKind, readonly [ahead: number, aside: number]>> = {
  bench: [0.8, 1.9],
  signal: [1, 1.6],
  shelter: [1.7, 4],
  bikes: [1.8, 4.2],
  ahead: [5, 1.5],
  left: [5, 1.8],
  right: [5, 1.8],
  "ahead-left": [5, 1.8],
  "ahead-right": [5, 1.8],
  cycle: [2, 1.3],
  car: [4.6, 1.9],
  bus: [12, 2.6],
  tram: [34, 2.7],
};

/** A band along a line from one edge to the other, metres right of it, as a ring. */
export function banded(line: GroundLine, [left, right]: readonly [number, number]): W[] {
  const out = normals(line.points);
  const side = (edge: number) => line.points.map(([x, y], i): W => [x + out[i].n[0] * out[i].scale * edge * line.perMetre, y + out[i].n[1] * out[i].scale * edge * line.perMetre]);
  return [...side(left), ...side(right).reverse()];
}
/** The ground along a line between two edges, metres to its right. */
function strip(line: GroundLine, edges: readonly [number, number]) {
  return {
    ring: banded(line, edges),
    perMetre: line.perMetre,
    line,
    at(place: W, slack: number) {
      const { offset, beyond, distance } = nearest(line, place);
      const off = Math.max(edges[0] - offset, offset - edges[1], beyond);
      return off > slack ? undefined : { off, by: distance };
    },
  };
}
function ringed(ring: W[], perMetre: number, by: number, slackened = true) {
  const edge = { ...groundLineOf([...ring, ring[0]]), perMetre };
  return {
    ring,
    perMetre,
    at(place: W, slack: number) {
      if (holds(ring, place)) return { off: -1, by };
      const { distance } = nearest(edge, place);
      return slackened && distance <= slack ? { off: distance, by: by + distance } : undefined;
    },
  };
}
const groundLineOf = (points: W[]) => ({ points, at: points.map((_, i) => i) });

function made(of: Found): Footprint | undefined {
  const whole = (level: number | undefined, tier: number, part: Omit<Footprint, "box" | "level" | "tier">): Footprint => ({ ...part, box: extentOf(part.ring) as Footprint["box"], level: level ?? 0, tier });
  if (of.list === "roads" || of.list === "lines") {
    const points = distinct(of.one.line);
    if (points.length < 2) return undefined;
    const line = groundLine(points);
    if (of.list === "lines") return whole(of.one.level, tiers.line, strip(line, [-halfOf(of.one.kind, of.one.width), halfOf(of.one.kind, of.one.width)]));
    return of.one.lanes.length ? whole(of.one.tunnel ? -2 : of.one.level, tiers.road, strip(line, edgesOf(of.one.lanes))) : undefined;
  }
  if (of.list === "areas") {
    if (of.one.ring.length < 3) return undefined;
    const ring = of.one.ring.map(worldOf);
    const perMetre = 1 / metresPerWorld(of.one.ring[0][0]);
    // The smallest of those one over another.
    return whole(of.one.level, liesOver(of.one) ? tiers.over : tiers.under, ringed(ring, perMetre, Math.abs(ringArea(ring)) / perMetre ** 2, false));
  }
  const { kind, at, bearing = 0, level } = of.one;
  const { size: usual } = thingInfo[kind];
  const size = of.one.size ?? usual;
  const [x, y] = worldOf(at);
  const perMetre = 1 / metresPerWorld(at[0]);
  const plate = plates[kind];
  const angle = (bearing * Math.PI) / 180;
  const by = (ahead: number, aside: number): W => [x + (Math.sin(angle) * ahead + Math.cos(angle) * aside) * perMetre, y + (-Math.cos(angle) * ahead + Math.sin(angle) * aside) * perMetre];
  const [long, wide] = (plate ?? [0, 0]).map((metres) => (metres / 2) * (size / usual));
  const ring = plate ? [by(long, -wide), by(long, wide), by(-long, wide), by(-long, -wide)] : Array.from({ length: 24 }, (_, i) => by(Math.cos((i / 12) * Math.PI) * Math.max(size / 2, 0.4), Math.sin((i / 12) * Math.PI) * Math.max(size / 2, 0.4)));
  // A bench under a tree before the tree.
  return whole(level, tiers.thing, ringed(ring, perMetre, size));
}
const known = new WeakMap<object, Footprint | undefined>();
/** Worked out once for each. */
export function footprintOf(of: Found): Footprint | undefined {
  if (!known.has(of.one)) known.set(of.one, made(of));
  return known.get(of.one);
}

export type Hit = { of: Found; level: number; tier: number };
/** The elements at a place (world pixels), the one on top first, those it's on before those it's within `slack` metres of. What's thin counts as pressed from beside it. */
export function elementsAt(drawing: MapDrawing, place: W, slack: number): Hit[] {
  return elementsIn(drawing)
    .flatMap((of, order) => {
      const print = footprintOf(of);
      if (!print) return [];
      const { box, perMetre, level, tier } = print;
      const past = slack * perMetre;
      if (place[0] < box[0] - past || place[0] > box[2] + past || place[1] < box[1] - past || place[1] > box[3] + past) return [];
      const hit = print.at(place, slack);
      return hit ? [{ of, level, tier, rank: [hit.off <= 0 || tier < tiers.over ? 0 : 1, -level, tier, hit.by, order] }] : [];
    })
    .sort((a, b) => a.rank.reduce((sum, value, i) => sum || value - b.rank[i], 0));
}
