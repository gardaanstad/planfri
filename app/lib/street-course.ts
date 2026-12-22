/**
 * How a road's strips lie where it goes on in another way: OpenStreetMap
 * cuts a street wherever a tag changes, so each way's lanes are led into
 * the next one's over some metres. A lane that goes on keeps on, one that
 * begins or ends there opens from nothing, as a turning lane is painted,
 * and the kerbs swing with them (`Course` in street-draw.ts). Used by
 * street-net.ts, which knows which ways go on in which. Pure.
 */
import { type Lane, laneOffsets, totalWidth, turned } from "./street";
import type { Course, Turn } from "./street-draw";
import type { StreetLine } from "./street-geometry";
import type { Stretch } from "./street-line";

/**
 * A line's end where it goes on in another way: where the edges of its
 * carriageway's strips lie there, in metres right of it, kept so for `hold`
 * metres (as far as a junction reaches) and led to its own over `over`
 * more, by `left` of the way still to go there where that's told; and how
 * the end is cut.
 */
export type End = Lead & { turn: Turn };
export type Lead = { edges: readonly number[]; hold: number; over: number; left?: (far: number) => number };

/** One strip of a carriageway; `turn` the arrow painted in it, if any. */
type Strip = { lane: Lane; turn?: string };
/** A carriageway's strips from left to right, and their edges: one more than strips. */
export type Carriageway = { strips: Strip[]; edges: number[] };

const motor = new Set<Lane["kind"]>(["car", "bus"]);
const cycles = new Set<Lane["kind"]>(["cycle", "cycleway"]);
const moving = new Set<Lane["kind"]>(["car", "bus", "tram"]);

/** A road's carriageway as it's drawn, or seen the other way along it. */
export function carriagewayOf(line: StreetLine, round = false): Carriageway {
  const lanes = round ? turned(line.lanes) : line.lanes;
  const [left, right] = round ? [-line.kerbs[1], -line.kerbs[0]] : line.kerbs;
  const within = laneOffsets(lanes, round ? totalWidth(line.lanes) - line.centre : line.centre).filter(({ from, to }) => from >= left - 1e-6 && to <= right + 1e-6);
  const strips = within.map(({ lane }): Strip => ({ lane }));
  for (const way of ["forward", "backward"] as const) {
    const told = line.turns?.[way];
    // As its drivers see them: from their left.
    const dir = round ? (way === "forward" ? "backward" : "forward") : way;
    const those = strips.filter(({ lane }) => motor.has(lane.kind) && lane.dir === dir);
    if (told?.length !== those.length) continue;
    if (dir === "backward") those.reverse();
    for (const [i, strip] of those.entries()) strip.turn = told[i];
  }
  return { strips, edges: within.length ? [within[0].from, ...within.map(({ to }) => to)] : [left, right] };
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** From 0 to 1, slow at both ends, as a kerb swings out. */
const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * A carriageway's edges with its kerbs moved: what's by them (cycle lanes,
 * parking) moves along, as wide as it is, and the lanes between share the
 * rest.
 */
function led({ strips, edges }: Carriageway, [left, right]: readonly [number, number]): number[] {
  const last = edges.length - 1;
  const [dl, dr] = [left - edges[0], right - edges[last]];
  const lanes = strips.flatMap(({ lane }, i) => (moving.has(lane.kind) ? [i] : []));
  let [l, r] = lanes.length ? [lanes[0], lanes[lanes.length - 1] + 1] : [0, last];
  // Room for the lanes between: else everything's squeezed alike.
  if (edges[r] + dr - edges[l] - dl < (edges[r] - edges[l]) * 0.55) [l, r] = [0, last];
  return edges.map((edge, i) => (i <= l ? edge + dl : i >= r ? edge + dr : mix(edges[l] + dl, edges[r] + dr, (edge - edges[l]) / (edges[r] - edges[l] || 1))));
}

/** How alike two strips are, for one to go on in the other: none at 0. */
function likeness(a: Strip, b: Strip) {
  // A cycle lane goes on in a cycleway, however each is told to be ridden.
  if (a.lane.kind !== b.lane.kind && cycles.has(a.lane.kind) && cycles.has(b.lane.kind)) return a.lane.dir === b.lane.dir ? 2 : 1;
  if (a.lane.dir !== b.lane.dir) return 0;
  const same = a.lane.kind === b.lane.kind;
  if (!same && !(motor.has(a.lane.kind) && motor.has(b.lane.kind))) return 0;
  // A lane for turning alone is more likely the one that's new.
  const turning = (strip: Strip) => Boolean(strip.turn && /left|right/.test(strip.turn) && !strip.turn.includes("through"));
  return (same ? 3 : 2) - (turning(a) !== turning(b) ? 1.5 : 0);
}

/**
 * Which strips of one carriageway go on in which of another, both from the
 * left, in order: those most alike, and of those as alike the ones that lie
 * nearest each other, so it's the same seen from either.
 */
function goingOn({ strips: a, edges: at }: Carriageway, { strips: b, edges: to }: Carriageway): [number, number][] {
  const like = (i: number, j: number) => {
    const alike = likeness(a[i], b[j]);
    return alike && Math.max(0.1, alike - 0.02 * Math.abs(at[i] + at[i + 1] - to[j] - to[j + 1]));
  };
  const best = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) {
      const one = like(i, j);
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], one ? one + best[i + 1][j + 1] : 0);
    }
  const out: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    const one = like(i, j);
    if (one && best[i][j] === one + best[i + 1][j + 1]) out.push([i++, j++]);
    else if (best[i][j] === best[i + 1][j]) i++;
    else j++;
  }
  return out;
}

/**
 * Where a carriageway's edges lie at the point it goes on in another, whose
 * kerbs lie at `there` as its own do at `kerbs`: the lanes that go on share
 * the width, each as wide as the two are on average, so both ways come to
 * the same places. At a junction one that doesn't go on ends there, as wide
 * as it is.
 */
export function jointEdges(own: Carriageway, kerbs: readonly [number, number], next: Carriageway, there: readonly [number, number], junction: boolean): number[] {
  const [here, beyond] = [led(own, kerbs), led(next, there)];
  const pairs = goingOn({ ...own, edges: here }, { ...next, edges: beyond });
  if (!pairs.length || (junction && (pairs.length < own.strips.length || pairs.length < next.strips.length))) return here;
  const widths = new Map(pairs.map(([i, j]) => [i, (here[i + 1] - here[i] + beyond[j + 1] - beyond[j]) / 2]));
  const share = (kerbs[1] - kerbs[0]) / [...widths.values()].reduce((sum, width) => sum + width, 0);
  let at = kerbs[0];
  return [at, ...own.strips.map((_, i) => (at += (widths.get(i) ?? 0) * share))];
}

/**
 * The same for one of two ways a street parts in: its lanes lie where the
 * whole street has them, those from its `outer` kerb in to where the traffic
 * goes the other way, or as many as it has.
 */
export function halfEdges(own: Carriageway, whole: Carriageway, outer: "left" | "right"): number[] {
  const inward = outer === "left" ? whole.strips : [...whole.strips].reverse();
  const way = own.strips.find(({ lane }) => motor.has(lane.kind))?.lane.dir;
  const other = inward.findIndex(({ lane }) => motor.has(lane.kind) && lane.dir !== way);
  const count = other > 0 ? other : Math.min(own.strips.length, inward.length);
  const first = outer === "left" ? 0 : whole.strips.length - count;
  const part: Carriageway = { strips: whole.strips.slice(first, first + count), edges: whole.edges.slice(first, first + count + 1) };
  const span = [part.edges[0], part.edges[count]] as const;
  return jointEdges(own, span, part, span, false);
}

/** Which of a carriageway's strips go on in the next one as what they are. */
export function lasting(own: Carriageway, next: Carriageway): Set<number> {
  return new Set(goingOn(own, next).flatMap(([i, j]) => (own.strips[i].lane.kind === next.strips[j].lane.kind ? [i] : [])));
}

/** Whether the outermost of what's coloured by a carriageway's kerb (a cycle or a bus lane) goes on as the same in the next, on its left or its right. */
export function runsOn(own: Carriageway, next: Carriageway, side: "left" | "right") {
  const outermost = ({ strips }: Carriageway) => strips.at(side === "left" ? 0 : -1)?.lane.kind;
  const kind = outermost(own);
  return (kind === "cycle" || kind === "bus") && kind === outermost(next);
}

/** Where strips lie so those that go on in others lie just where those do, the rest closed up between them. */
export function partEdges(own: Carriageway, next: Carriageway): number[] {
  const span = [next.edges[0], next.edges[next.edges.length - 1]] as const;
  const pairs = new Map(goingOn({ ...own, edges: led(own, span) }, next));
  if (!pairs.size) return led(own, span);
  let at = span[0];
  return [at, ...own.strips.map((_, i) => (at = i === own.strips.length - 1 ? span[1] : pairs.has(i) ? next.edges[pairs.get(i)! + 1] : at))];
}

/** Any strips from left to right, `centre` metres in from their left edge the line they lie along. */
export function stripsOf(lanes: readonly Lane[], centre: number): Carriageway {
  const strips = laneOffsets(lanes, centre);
  return { strips: strips.map(({ lane }) => ({ lane })), edges: [-centre, ...strips.map(({ to }) => to)] };
}

/** How far a lane's side moves for each metre along the street, at most, as it's led aside. */
const lead = 7;
/** Over how many metres edges are led from a joint's to a line's own. */
export function leadOver(own: readonly number[], joint: readonly number[], most: number) {
  const step = Math.max(...own.map((edge, i) => Math.abs(edge - joint[i])));
  return step < 0.02 ? 0 : Math.min(most, Math.max(6, step * lead));
}

/**
 * How one way of a street that parts in two is led out of the whole: its
 * kerb goes straight on while its line, drawn from the whole one's middle,
 * swings out to its own. `aside` tells how far right of the whole's line it
 * has come some metres out.
 */
export function partingLead(own: readonly number[], joint: readonly number[], length: number, aside: (far: number) => number): Pick<End, "over" | "left"> {
  const last = own.length - 1;
  const swing = (joint[0] + joint[last] - own[0] - own[last]) / 2;
  if (Math.abs(swing) < 0.3) return { over: leadOver(own, joint, 30) };
  const left = (far: number) => Math.max(0, Math.min(1, 1 - aside(far) / swing));
  for (let far = 2; far <= Math.min(length, 80); far += 1) if (left(far) === 0) return { over: far, left };
  return { over: leadOver(own, joint, 30) };
}

/**
 * How a road's strips are led from its own width into those of the ways it
 * goes on in. A way too short to come to its own width goes from the one
 * before to the one after.
 */
export function easing(own: readonly number[], length: number, start?: Lead, end?: Lead): { shift?: Course["shift"]; zones: Stretch[] } {
  if (!start?.over && !end?.over) return { zones: [] };
  const last = own.length - 1;
  const [a, b]: Lead[] = [start ?? { edges: own, hold: 0, over: 0 }, end ?? { edges: own, hold: 0, over: 0 }];
  const need = a.hold + a.over + b.hold + b.over;
  const zones: Stretch[] = [];
  /** How much of the start's edges, and of the end's, a place has; the rest its own. */
  let ofStart: (at: number) => number;
  let ofEnd: (at: number) => number;
  if (need <= length || !start || !end) {
    const k = Math.min(1, length / need);
    const [from, to] = [a.hold * k, length - b.hold * k];
    const [fromOver, toOver] = [a.over * k, b.over * k];
    if (fromOver) zones.push([from, from + fromOver]);
    if (toOver) zones.push([to - toOver, to]);
    const left = (told: End["left"], far: number, over: number) => (!over || far >= over ? 0 : told && k === 1 ? told(far) : 1 - ease(far / over));
    ofStart = (at) => left(a.left, at - from, fromOver);
    ofEnd = (at) => left(b.left, to - at, toOver);
  } else {
    const k = Math.min(1, (length * 0.5) / (a.hold + b.hold || 1));
    const [from, to] = [a.hold * k, length - b.hold * k];
    zones.push([from, to]);
    ofEnd = (at) => ease((at - from) / (to - from));
    ofStart = (at) => 1 - ofEnd(at);
  }
  const shift = (at: number, offset: number) => {
    const [first, second] = [ofStart(at), ofEnd(at)];
    if (!first && !second) return offset;
    const edge = (i: number) => own[i] + (a.edges[i] - own[i]) * first + (b.edges[i] - own[i]) * second;
    if (offset <= own[0]) return offset + edge(0) - own[0];
    if (offset >= own[last]) return offset + edge(last) - own[last];
    let i = 0;
    while (offset > own[i + 1]) i++;
    return mix(edge(i), edge(i + 1), (offset - own[i]) / (own[i + 1] - own[i] || 1));
  };
  return { shift, zones };
}
