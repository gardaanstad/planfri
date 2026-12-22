/**
 * A street's strips as the editor changes them (lanes-editor.tsx): moved
 * past each other, an edge between two pulled, a kind changed, one side made
 * like the other, and a new one put where such ones lie. Traffic keeps
 * right, and the street its width where it can. Pure.
 */
import { type Lane, type LaneKind, cleanLane, kindInfo, newLane, turned } from "./street";

const metre = (value: number) => Math.round(value * 100) / 100;

const motor = ({ kind }: Lane) => kind === "car" || kind === "bus" || kind === "tram";
const cycling = ({ kind }: Lane) => kind === "cycle" || kind === "cycleway";
/** Whether two strips are of one stream, whose two ways keep right of each other. */
const oneStream = (a: Lane, b: Lane) => (motor(a) && motor(b)) || (cycling(a) && cycling(b));

/** A strip and the one after it, changed places: of two ways that kept right, each takes the other's. */
export function swapped(lanes: readonly Lane[], at: number): Lane[] {
  const [left, right] = [lanes[at], lanes[at + 1]];
  const meet = oneStream(left, right) && left.dir === "backward" && right.dir === "forward";
  return [...lanes.slice(0, at), meet ? { ...right, dir: left.dir } : right, meet ? { ...left, dir: right.dir } : left, ...lanes.slice(at + 2)];
}
/** A strip moved past those between it and its new place. */
export function movedLane(lanes: readonly Lane[], from: number, to: number): Lane[] {
  let next = [...lanes];
  for (let at = from; at < to; at++) next = swapped(next, at);
  for (let at = from - 1; at >= to; at--) next = swapped(next, at);
  return next;
}

/** The narrowest a strip is pulled, and the widest, in metres. */
const least = 0.3;
const widest = 60;
/**
 * A strip's edge pulled so many metres to the right, its width by 10 cm
 * steps: the one beside it gives or takes what it does; at the street's own
 * edge, or with the `whole` street, that grows or shrinks instead.
 */
export function pulledEdge(lanes: readonly Lane[], index: number, edge: "left" | "right", by: number, whole = false): Lane[] {
  const lane = lanes[index];
  const at = whole ? -1 : edge === "left" ? index - 1 : index + 1;
  const beside = lanes[at];
  const most = beside ? lane.width + beside.width - Math.min(least, beside.width) : widest;
  const wanted = Math.round((lane.width + (edge === "right" ? by : -by)) * 10) / 10;
  const width = metre(Math.min(most, Math.max(Math.min(least, lane.width), wanted)));
  // Not a step yet: 3,25 stays 3,25.
  if (Math.abs(by) < 0.05 || width === lane.width) return [...lanes];
  return lanes.map((one, i) => {
    if (i === index) return { ...one, width, about: undefined };
    return i === at && beside ? { ...one, width: metre(one.width + lane.width - width), about: undefined } : one;
  });
}

/** Ground that's as wide as there's room for: a new kind keeps the width it's given. */
const ground = new Set<LaneKind>(["walk", "plaza", "platform", "edge", "green", "unknown"]);
/**
 * A strip made another kind: as wide as such ones are where its width isn't
 * one, the nearest walk or green taking what's left over, or giving what's
 * lacking while it stays as wide as one usually is.
 */
export function withKind(lanes: readonly Lane[], index: number, kind: LaneKind, dir: Lane["dir"]): Lane[] {
  const lane = lanes[index];
  const usual = kindInfo[kind].width;
  const fits = ground.has(kind) || (lane.width >= usual * 0.75 && lane.width <= usual * 1.35);
  const made = cleanLane({ ...lane, kind, dir, ...(!fits && { width: usual, about: undefined }) });
  const over = lane.width - made.width;
  const near = lanes
    .flatMap((one, i) => (i !== index && ground.has(one.kind) ? [{ one, i, away: Math.abs(i - index) }] : []))
    .sort((a, b) => a.away - b.away || b.one.width - a.one.width)[0];
  const gives = near && over !== 0 && (over > 0 || near.one.width + over >= kindInfo[near.one.kind].width);
  return lanes.map((one, i) => (i === index ? made : gives && i === near.i ? { ...one, width: metre(one.width + over), about: undefined } : one));
}

/**
 * What lies between a street's two sides, from one strip to before another:
 * what parts its two ways, all the lanes of a street one way, or the middle
 * one of an odd number of strips without traffic.
 */
function middleOf(lanes: readonly Lane[]): [from: number, to: number] {
  for (const stream of [motor, cycling]) {
    const own = lanes.flatMap((lane, i) => (stream(lane) ? [i] : []));
    if (!own.length) continue;
    const [first, last] = [own[0], own[own.length - 1]];
    const left = own.findLast((i) => lanes[i].dir === "backward");
    const right = own.find((i) => lanes[i].dir === "forward");
    if (left !== undefined && right !== undefined && left < right) return [left + 1, right];
    // Two cycleways one way each side of a square aren't its middle.
    if (stream === motor || own.length === 1) return [first, last + 1];
  }
  const half = Math.floor(lanes.length / 2);
  return [half, lanes.length % 2 ? half + 1 : half];
}
const likeness = (lanes: readonly Lane[]) => JSON.stringify(lanes.map((lane) => cleanLane({ ...lane, about: undefined })));
/** Whether one side of a street is the other's mirror image. */
export function isEven(lanes: readonly Lane[]) {
  const [from, to] = middleOf(lanes);
  return likeness(lanes.slice(0, from)) === likeness(turned(lanes.slice(to)));
}
/** Both sides as the one with the strip at `picked`, or as the left one, what parts them kept; and where that strip is then. */
export function evened(lanes: readonly Lane[], picked = 0): { lanes: Lane[]; picked: number } {
  const [from, to] = middleOf(lanes);
  const right = picked >= to;
  const side = right ? lanes.slice(to) : lanes.slice(0, from);
  const other = turned(side);
  const middle = lanes.slice(from, to);
  return { lanes: right ? [...other, ...middle, ...side] : [...side, ...middle, ...other], picked: right ? picked - to + side.length + middle.length : picked };
}

/** How far in from a street's edge each kind lies. */
const depth: Record<LaneKind, number> = {
  noise: 0,
  walk: 1,
  plaza: 1,
  unknown: 1,
  edge: 2,
  cycleway: 3,
  green: 4,
  parking: 5,
  buffer: 6,
  cycle: 7,
  platform: 8,
  shoulder: 8,
  bus: 9,
  car: 10,
  tram: 11,
  median: 12,
};
/** Where a street's left side ends: out in toward the middle on both sides, what comes on the left and what goes on the right. */
function middleAt(lanes: readonly Lane[]) {
  const faults = (at: number) => {
    let count = 0;
    for (const [i, lane] of lanes.entries()) {
      if (lane.dir === (i < at ? "forward" : "backward")) count += 2;
      const next = lanes[i + 1];
      if (next && i + 1 !== at && Math.sign(depth[next.kind] - depth[lane.kind]) === (i + 1 < at ? -1 : 1)) count++;
    }
    return count + Math.abs(lanes.length / 2 - at) / 100;
  };
  // Of two alike the later: one strip alone is on the left.
  return Array.from({ length: lanes.length + 1 }, (_, i) => i).reduce((best, at) => (faults(at) <= faults(best) ? at : best), 0);
}
const alike = (a: LaneKind, b: LaneKind) => a === b || (a === "walk" && b === "plaza") || (a === "plaza" && b === "walk") || (a === "cycle" && b === "cycleway") || (a === "cycleway" && b === "cycle");

const alikeOn = (lanes: readonly Lane[], kind: LaneKind) => lanes.filter((lane) => alike(lane.kind, kind)).length;
export type NewStrip = Pick<Lane, "kind" | "trees">;
/** A new strip put at a place among them, its traffic the way of the side it's on. */
export function withNewAt(lanes: readonly Lane[], { kind, trees }: NewStrip, at: number): Lane[] {
  const middle = middleAt(lanes);
  const onLeft = at < middle || (at === middle && alikeOn(lanes.slice(0, middle), kind) < alikeOn(lanes.slice(middle), kind));
  // As wide as the one across from it.
  const across = (onLeft ? lanes.slice(middle) : lanes.slice(0, middle)).find((lane) => lane.kind === kind && Boolean(lane.trees) === Boolean(trees));
  const made = cleanLane({ ...newLane(kind, onLeft ? "backward" : "forward"), trees, ...(across && { width: across.width }) });
  return [...lanes.slice(0, at), made, ...lanes.slice(at)];
}
/**
 * A new strip where such ones lie, on the side that lacks one: walkers
 * outermost, cyclists inside them and what's parked, the lanes in the
 * middle. The first of a street's lanes goes the way it's looked along.
 */
export function withNew(lanes: readonly Lane[], strip: NewStrip): { lanes: Lane[]; at: number } {
  const middle = middleAt(lanes);
  const [left, right] = [lanes.slice(0, middle), lanes.slice(middle)];
  const lacks = alikeOn(right, strip.kind) - alikeOn(left, strip.kind);
  const outside = (lane: Lane) => depth[lane.kind] <= depth[strip.kind];
  const before = right.findIndex(outside);
  const at = lacks > 0 || (!lacks && !kindInfo[strip.kind].directed) ? left.findLastIndex(outside) + 1 : middle + (before < 0 ? right.length : before);
  return { lanes: withNewAt(lanes, strip, at), at };
}
