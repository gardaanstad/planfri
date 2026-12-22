/**
 * What makes a drawing clean: a rectangle or a circle from two spots, a
 * corner rounded or squared, a wobbly line smoothed through its points, the
 * guides a point falls in line with as it's placed, and the shape of what
 * was sketched by hand. Worked in metres on a plane laid at the drawing
 * (`planeAt`), east and north. Pure, so specs call it with plain points.
 */
import type { Point } from "./data";
import { douglasPeucker } from "./geometry";

/** Metres east and north of a plane's origin. */
export type V = [number, number];

const degree = 111_320;
export function planeAt([lat0, lng0]: Point) {
  const across = degree * Math.cos((lat0 * Math.PI) / 180);
  return {
    to: ([lat, lng]: Point): V => [(lng - lng0) * across, (lat - lat0) * degree],
    from: ([x, y]: V): Point => [lat0 + y / degree, lng0 + x / across],
  };
}

const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1]];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1]];
const scale = (a: V, k: number): V => [a[0] * k, a[1] * k];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1];
const cross = (a: V, b: V) => a[0] * b[1] - a[1] * b[0];
const size = (a: V) => Math.hypot(a[0], a[1]);
export const apart = (a: V, b: V) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const unit = (a: V): V => {
  const length = size(a) || 1;
  return [a[0] / length, a[1] / length];
};
const middle = (a: V, b: V): V => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const radians = (degrees: number) => (degrees * Math.PI) / 180;
/** How far a line turns at `b`, in radians: 0 straight on, π back on itself; to the left positive. */
const turnAt = (a: V, b: V, c: V) => Math.atan2(cross(sub(b, a), sub(c, b)), dot(sub(b, a), sub(c, b)));
/** How far `p` lies off the segment from `a` to `b`. */
function offSegment(p: V, a: V, b: V) {
  const d = sub(b, a);
  const span = dot(d, d);
  const t = span ? Math.max(0, Math.min(1, dot(sub(p, a), d) / span)) : 0;
  return apart(p, add(a, scale(d, t)));
}
/** Where two lines meet, each by a point and a direction; none where they're near parallel. */
function meet(p: V, u: V, q: V, v: V): V | null {
  const across = cross(u, v);
  if (Math.abs(across) < 0.05) return null;
  return add(p, scale(u, cross(sub(q, p), v) / across));
}
/** A ring's area, counterclockwise positive. */
export function ringArea(ring: readonly V[]) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) sum += cross(ring[i], ring[(i + 1) % ring.length]);
  return sum / 2;
}
const reachOf = (points: readonly V[]) => {
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  return Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
};

// ------------------------------------------------------------------- shapes

/** The rectangle with two corners across from each other, its sides along `along`. */
export function rectangle(a: V, b: V, along: V = [1, 0]): V[] {
  const u = unit(along);
  const v: V = [-u[1], u[0]];
  const d = sub(b, a);
  return [a, add(a, scale(u, dot(d, u))), b, add(a, scale(v, dot(d, v)))];
}
/** A circle round `centre` through `edge`, by as many points as it takes to look round. */
export function circle(centre: V, edge: V): V[] {
  const from = sub(edge, centre);
  const radius = size(from);
  const count = Math.max(24, Math.min(64, Math.ceil(Math.PI / Math.acos(Math.max(0.9, 1 - 0.15 / Math.max(radius, 0.2))))));
  const start = Math.atan2(from[1], from[0]);
  return Array.from({ length: count }, (_, i): V => [centre[0] + radius * Math.cos(start + (i / count) * 2 * Math.PI), centre[1] + radius * Math.sin(start + (i / count) * 2 * Math.PI)]);
}

// ------------------------------------------------------------------ corners

/** The points either side of one, where it has both. */
function beside<T>(points: readonly T[], index: number, closed: boolean): [T, T] | null {
  const count = points.length;
  if (count < 3 || (!closed && (index === 0 || index === count - 1))) return null;
  return [points[(index - 1 + count) % count], points[(index + 1) % count]];
}
/** A corner to round: which way it's rounded towards, and the largest radius its sides leave room for. */
export function cornerAt(points: readonly V[], index: number, closed: boolean): { inward: V; turn: number; most: number } | null {
  const sides = beside(points, index, closed);
  if (!sides) return null;
  const at = points[index];
  const [before, after] = sides;
  const turn = Math.abs(turnAt(before, at, after));
  // Nothing to round where it runs straight on, or back on itself.
  if (turn < radians(12) || turn > radians(172)) return null;
  const room = Math.min(apart(before, at), apart(at, after)) * 0.98;
  return { inward: unit(add(unit(sub(before, at)), unit(sub(after, at)))), turn, most: room / Math.tan(turn / 2) };
}
/** The drawing with a corner rounded to an arc that runs into both its sides. */
export function rounded(points: readonly V[], index: number, radius: number, closed: boolean): V[] {
  const corner = cornerAt(points, index, closed);
  const sides = beside(points, index, closed);
  if (!corner || !sides || radius <= 0.05) return [...points];
  const at = points[index];
  const [before, after] = sides;
  const r = Math.min(radius, corner.most);
  const reach = r * Math.tan(corner.turn / 2);
  const start = add(at, scale(unit(sub(before, at)), reach));
  const centre = add(at, scale(corner.inward, r / Math.cos(corner.turn / 2)));
  const from = Math.atan2(start[1] - centre[1], start[0] - centre[0]);
  const way = Math.sign(turnAt(before, at, after));
  // One point to every 10° it turns.
  const steps = Math.max(2, Math.ceil(corner.turn / radians(10)));
  const arc = Array.from({ length: steps + 1 }, (_, i): V => {
    const angle = from + (way * corner.turn * i) / steps;
    return [centre[0] + r * Math.cos(angle), centre[1] + r * Math.sin(angle)];
  });
  return [...points.slice(0, index), ...arc, ...points.slice(index + 1)];
}
/** How far from a corner its arc's middle lies, to a metre of radius: what its handle is dragged by. */
export const arcDepth = (turn: number) => 1 / Math.cos(turn / 2) - 1;

// ----------------------------------------------------------------- tidying

const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** What two sides may turn between them and still be one line's bend rather than a corner. */
const bend = radians(50);
/** A ring of many sides that turn alike is round, if roughly drawn: its corners turn more than they. */
const bendIn = (turns: readonly number[], closed: boolean) => (closed && turns.length >= 7 ? Math.min(radians(75), Math.max(bend, median(turns) * 1.6)) : bend);
/** What a smooth line turns at a point, at most. */
const smoothTurn = radians(11);

/** Points on top of each other, and spikes out and straight back, gone. */
function cleaned(points: readonly V[], closed: boolean, grain: number): V[] {
  let list = points.filter((point, i) => !i || apart(point, points[i - 1]) > grain / 2);
  if (closed && list.length > 3 && apart(list[0], list[list.length - 1]) <= grain / 2) list = list.slice(0, -1);
  for (let again = true; again; ) {
    again = false;
    for (let i = 0; i < list.length && list.length > (closed ? 3 : 2); i++) {
      const sides = beside(list, i, closed);
      if (!sides || Math.abs(turnAt(sides[0], list[i], sides[1])) < radians(165)) continue;
      list = list.filter((_, at) => at !== i);
      again = true;
      break;
    }
  }
  return list;
}
/** A ring without the nubs a hand leaves where it starts and ends: sides far shorter than the rest, square across it. */
function unnubbed(ring: readonly V[]): V[] {
  const short = reachOf(ring) * 0.02;
  let list = [...ring];
  for (let i = 0; i < list.length && list.length > 4; i++) {
    const count = list.length;
    const [before, a, b, after] = [-1, 0, 1, 2].map((k) => list[(i + k + count) % count]);
    if (apart(a, b) > short || Math.min(Math.abs(turnAt(before, a, b)), Math.abs(turnAt(a, b, after))) < radians(25)) continue;
    // One point where the sides either side of it meet, if that's there.
    const spot = meet(before, sub(a, before), b, sub(after, b));
    const at = spot && Math.max(apart(spot, a), apart(spot, b)) < short * 2 ? spot : middle(a, b);
    const gone = (i + 1) % count;
    list = list.map((point, k) => (k === i ? at : point)).filter((_, k) => k !== gone);
    i = -1;
  }
  return list;
}
/** The points that say its shape to within `tolerance`. */
function simplified(points: readonly V[], closed: boolean, tolerance: number): V[] {
  if (!closed) return douglasPeucker([...points], tolerance, offSegment);
  if (points.length < 4) return [...points];
  // A ring is two lines, between two points far apart: both of them corners.
  const far = (from: V) => points.reduce((best, point, i) => (apart(point, from) > apart(points[best], from) ? i : best), 0);
  const first = far(points[0]);
  const ring = [...points.slice(first), ...points.slice(0, first)];
  const second = ring.reduce((best, point, i) => (apart(point, ring[0]) > apart(ring[best], ring[0]) ? i : best), 0);
  const there = douglasPeucker(ring.slice(0, second + 1), tolerance, offSegment);
  const back = douglasPeucker([...ring.slice(second), ring[0]], tolerance, offSegment);
  return [...there, ...back.slice(1, -1)];
}

/**
 * A ring whose sides mostly run two ways, square to each other, made to: a
 * building's or a site's, drawn by eye. Each such side is set in its way
 * through its middle, those in line joined, and the corners are where they
 * meet; a side that runs aslant keeps its own way. None where it isn't
 * such a shape, or squaring it would move it further than drawing by eye does.
 */
export function squared(ring: readonly V[]): V[] | null {
  const count = ring.length;
  if (count < 4) return null;
  type Side = { a: V; b: V; length: number; way: V; axis: 0 | 1 | null };
  const lengths = ring.map((point, i) => apart(point, ring[(i + 1) % count]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  // The way most of it runs, told by four times each side's angle, which is
  // one for both its ways; then again by the sides that do run so.
  const angles = ring.map((point, i) => {
    const d = sub(ring[(i + 1) % count], point);
    return Math.atan2(d[1], d[0]);
  });
  const aslant = radians(20);
  let lean = 0;
  for (const first of [true, false]) {
    let [x, y] = [0, 0];
    angles.forEach((angle, i) => {
      if (!first && Math.abs(Math.sin(2 * (angle - lean))) > Math.sin(2 * aslant)) return;
      x += lengths[i] * Math.cos(4 * angle);
      y += lengths[i] * Math.sin(4 * angle);
    });
    lean = Math.atan2(y, x) / 4;
  }
  const axes: [V, V] = [[Math.cos(lean), Math.sin(lean)], [-Math.sin(lean), Math.cos(lean)]];
  // A corner rounded, or a bend: sides that each turn a little the same way.
  const turns = ring.map((point, i) => turnAt(ring[(i - 1 + count) % count], point, ring[(i + 1) % count]));
  const bent = (i: number) => {
    const [into, on] = [turns[i], turns[(i + 1) % count]];
    return into * on > 0 && Math.min(Math.abs(into), Math.abs(on)) < radians(16) && Math.max(Math.abs(into), Math.abs(on)) < radians(30);
  };
  const sides = ring.map((a, i): Side => {
    const b = ring[(i + 1) % count];
    const way = unit(sub(b, a));
    if (bent(i)) return { a, b, length: lengths[i], way, axis: null };
    const axis = ([0, 1] as const).find((one) => Math.abs(cross(way, axes[one])) < Math.sin(aslant));
    return { a, b, length: lengths[i], way: axis === undefined ? way : axes[axis], axis: axis ?? null };
  });
  if (sides.reduce((sum, side) => sum + (side.axis === null ? 0 : side.length), 0) < total * 0.75) return null;

  // Sides in line after each other are one; a step between them is a side of its own.
  const reach = reachOf(ring);
  const step = Math.max(0.6, reach * 0.025);
  const joined: Side[] = [];
  const off = (one: Side, other: Side) => Math.abs(cross(sub(middle(other.a, other.b), middle(one.a, one.b)), one.way));
  const push = (side: Side) => {
    const last = joined[joined.length - 1];
    if (!last || last.axis === null || last.axis !== side.axis) return joined.push(side);
    if (off(last, side) < step) {
      joined[joined.length - 1] = { ...last, a: weighted(last, side), b: add(weighted(last, side), scale(last.way, 1)), length: last.length + side.length };
      return joined.length;
    }
    joined.push({ a: last.b, b: last.b, length: 0, way: axes[last.axis === 0 ? 1 : 0], axis: last.axis === 0 ? 1 : 0 });
    return joined.push(side);
  };
  // A point on the line both make, the longer's weight the heavier.
  const weighted = (one: Side, other: Side): V => {
    const [p, q] = [middle(one.a, one.b), middle(other.a, other.b)];
    const share = other.length / (one.length + other.length || 1);
    return add(p, scale(sub(q, p), share));
  };
  sides.forEach(push);
  // Round the start too.
  if (joined.length > 4) {
    const [first, last] = [joined[0], joined[joined.length - 1]];
    if (first.axis !== null && first.axis === last.axis) {
      if (off(first, last) >= step) joined.push({ a: last.b, b: last.b, length: 0, way: axes[first.axis === 0 ? 1 : 0], axis: first.axis === 0 ? 1 : 0 });
      else {
        const at = weighted(first, last);
        joined[0] = { ...first, a: at, b: add(at, scale(first.way, 1)), length: first.length + last.length };
        joined.pop();
      }
    }
  }
  if (joined.length < 4) return null;
  const met: V[] = [];
  for (const [i, side] of joined.entries()) {
    const before = joined[(i - 1 + joined.length) % joined.length];
    const corner = meet(middle(before.a, before.b), before.way, middle(side.a, side.b), side.way);
    if (!corner) return null;
    met.push(corner);
  }
  const corners = unnubbed(met);
  // Further from what was drawn than a hand is off: it was meant as it was.
  const most = Math.max(1.5, reach * 0.09);
  if (corners.some((corner) => Math.min(...ring.map((a, i) => offSegment(corner, a, ring[(i + 1) % count]))) > most)) return null;
  if (ring.some((point) => Math.min(...corners.map((a, i) => offSegment(point, a, corners[(i + 1) % corners.length]))) > most)) return null;
  return corners;
}

/**
 * A line or a ring drawn smooth through its points: bends where it turned a
 * little at each, corners where it turned a lot, and what ran straight
 * for long running straight still. A point it already turns as little at
 * as a smooth one does stays alone, so what follows a road is left as it is.
 */
export function smoothed(points: readonly V[], closed: boolean): V[] {
  const count = points.length;
  if (count < 3) return [...points];
  const at = (i: number) => points[((i % count) + count) % count];
  const inside = (i: number) => closed || (i > 0 && i < count - 1);
  const turns = points.map((point, i) => (inside(i) ? Math.abs(turnAt(at(i - 1), point, at(i + 1))) : 0));
  const corner = bendIn(turns, closed);
  const isCorner = (i: number) => !inside(i) || turns[((i % count) + count) % count] > corner;
  if (turns.every((turn, i) => turn <= smoothTurn || isCorner(i))) return [...points];
  /** The way it passes through a point: between its two sides, leaning to the longer. */
  const through = (i: number): V | null => {
    if (isCorner(i)) return null;
    const [into, on] = [sub(at(i), at(i - 1)), sub(at(i + 1), at(i))];
    const [a, b] = [size(into), size(on)];
    if (a > b * 2) return unit(into);
    if (b > a * 2) return unit(on);
    return unit(add(scale(unit(into), b), scale(unit(on), a)));
  };
  const out: V[] = [];
  const last = closed ? count : count - 1;
  for (let i = 0; i < last; i++) {
    const [p, q] = [at(i), at(i + 1)];
    out.push(p);
    const [from, to] = [through(i), through(i + 1)];
    const chord = sub(q, p);
    const length = size(chord);
    if (length < 0.05) continue;
    const straight = unit(chord);
    // An end without a way of its own mirrors the other's, as an arc would.
    // One already straight on along a side is what keeps it so.
    const mirror = (way: V): V => sub(scale(straight, 2 * dot(straight, way)), way);
    const u = from ?? (to ? mirror(to) : straight);
    const v = to ?? (from ? mirror(from) : straight);
    const turn = Math.abs(Math.atan2(cross(u, straight), dot(u, straight))) + Math.abs(Math.atan2(cross(straight, v), dot(straight, v)));
    const steps = Math.min(16, Math.ceil(turn / radians(7)));
    if (steps < 2) continue;
    // A cubic whose handles reach as an arc's would.
    const handle = length / 3 / Math.max(0.5, Math.cos(turn / 4));
    const [c1, c2] = [add(p, scale(u, handle)), sub(q, scale(v, handle))];
    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      const s = 1 - t;
      out.push([
        s ** 3 * p[0] + 3 * s * s * t * c1[0] + 3 * s * t * t * c2[0] + t ** 3 * q[0],
        s ** 3 * p[1] + 3 * s * s * t * c1[1] + 3 * s * t * t * c2[1] + t ** 3 * q[1],
      ]);
    }
  }
  if (!closed) out.push(at(count - 1));
  return out;
}

/** Whether it bends as a smooth one does already, but for its corners, and doesn't waver from side to side. */
function runsSmooth(points: readonly V[], closed: boolean) {
  const turns = points.flatMap((point, i) => {
    const sides = beside(points, i, closed);
    return sides ? [turnAt(sides[0], point, sides[1])] : [];
  });
  const corner = bendIn(turns.map(Math.abs), closed);
  if (turns.some((turn) => Math.abs(turn) > smoothTurn && Math.abs(turn) <= corner)) return false;
  const wavers = turns.filter((turn, i) => i > 0 && turn * turns[i - 1] < 0 && Math.min(Math.abs(turn), Math.abs(turns[i - 1])) > radians(1.5));
  return wavers.length <= turns.length / 5;
}

/**
 * The drawing tidied: stray points gone, a site's corners square, a line's
 * and a park's bends smooth. `grain` is how exactly it was drawn, in metres;
 * by its points' own distances where not said. The points as they were
 * where there's nothing to tidy.
 */
export function tidied(points: readonly V[], closed: boolean, grain?: number): readonly V[] {
  const least = closed ? 3 : 2;
  if (points.length <= least) return points;
  const lengths = points.slice(1).map((point, i) => apart(point, points[i]));
  const fine = grain ?? Math.min(6, Math.max(0.25, median(lengths) * 0.03));
  // A ring that starts elsewhere is the same ring.
  const from = (ring: readonly V[]) => {
    const start = closed ? ring.reduce((best, point, i) => (apart(point, points[0]) < apart(ring[best], points[0]) ? i : best), 0) : 0;
    return [...ring.slice(start), ...ring.slice(0, start)];
  };
  const unmoved = (made: readonly V[]) => made.length === points.length && made.every((point, i) => apart(point, points[i]) < 0.05);
  const clean = cleaned(points, closed, fine);
  // Tidy already: smooth but for its corners, and those square where the rest is.
  if (clean.length === points.length && runsSmooth(points, closed)) {
    const square = closed ? squared(points) : null;
    if (!square || unmoved(from(square))) return points;
  }
  const plain = closed ? unnubbed(simplified(clean, closed, fine)) : simplified(clean, closed, fine);
  if (plain.length < least) return points;
  const square = closed ? squared(plain) : null;
  let made = square ?? smoothed(plain, closed);
  // Until a second press would find nothing left to do.
  for (let again = 0; !square && again < 3 && !runsSmooth(made, closed); again++) made = smoothed(made, closed);
  const tidy = from(made);
  return unmoved(tidy) ? points : tidy;
}

/**
 * The drawing with a stretch of it drawn over by hand: from one spot on it to
 * another, each told as the side it's on and how far along that (`2.5` the
 * middle of the third). Round a ring, it's the shorter way that goes.
 */
export function redrawn(points: readonly V[], from: number, to: number, stroke: readonly V[], closed: boolean): V[] {
  const [low, high] = from < to ? [from, to] : [to, from];
  const over = from < to ? [...stroke] : [...stroke].reverse();
  const between = points.slice(Math.floor(low) + 1, Math.floor(high) + 1);
  const outside = [...points.slice(0, Math.floor(low) + 1), ...over, ...points.slice(Math.floor(high) + 1)];
  if (!closed) return outside;
  const length = (line: readonly V[]) => line.slice(1).reduce((sum, point, i) => sum + apart(point, line[i]), 0);
  const inside = length([over[0], ...between, over[over.length - 1]]);
  return inside <= length([...points, points[0]]) / 2 ? outside : [...between, ...over.reverse()];
}

// ------------------------------------------------------------------ guides

/** A place a point may fall in line with: a neighbour, and the ways its side and one square to it run. */
export type Guide = { from: V; ways: V[] };
const square = ([x, y]: V): V => [-y, x];

/**
 * The guides for a point going between two others: straight on from each
 * neighbour's own side, square to it, and in line with the two of them.
 * `before` and `after` start with the neighbour, then the one past it.
 */
export function guidesFor(before: readonly V[], after: readonly V[]): Guide[] {
  const guides = [before, after].flatMap(([near, past]): Guide[] => {
    if (!near || !past || apart(near, past) < 0.05) return [];
    const way = unit(sub(near, past));
    return [{ from: near, ways: [way, square(way)] }];
  });
  if (before[0] && after[0] && apart(before[0], after[0]) > 0.05) guides.push({ from: before[0], ways: [unit(sub(after[0], before[0]))] });
  return guides;
}

/** Where a point within `reach` of a guide falls: on it, or where two cross, and the lines to show for it. */
export function guided(at: V, guides: readonly Guide[], reach: number): { at: V; lines: [V, V][] } | null {
  type Hit = { guide: Guide; way: V; foot: V; off: number };
  const hits = guides.flatMap((guide) =>
    guide.ways.flatMap((way): Hit[] => {
      const along = dot(sub(at, guide.from), way);
      const foot = add(guide.from, scale(way, along));
      const off = apart(at, foot);
      return off <= reach && Math.abs(along) > reach ? [{ guide, way, foot, off }] : [];
    }),
  );
  if (!hits.length) return null;
  let cross_: { at: V; lines: [V, V][]; off: number } | null = null;
  for (const [i, one] of hits.entries())
    for (const other of hits.slice(i + 1)) {
      if (one.guide === other.guide) continue;
      const spot = meet(one.guide.from, one.way, other.guide.from, other.way);
      const off = spot ? apart(spot, at) : Infinity;
      if (spot && off <= reach * 1.6 && off < (cross_?.off ?? Infinity)) cross_ = { at: spot, lines: [[one.guide.from, spot], [other.guide.from, spot]], off };
    }
  if (cross_) return { at: cross_.at, lines: cross_.lines };
  const best = hits.reduce((a, b) => (b.off < a.off ? b : a));
  return { at: best.foot, lines: [[best.guide.from, best.foot]] };
}

/** The spot `at` turned about `from` to the nearest 15° from the way `along`, as far out as it was. */
export function stepped(from: V, at: V, along: V = [1, 0]): V {
  const d = sub(at, from);
  const lean = Math.atan2(along[1], along[0]);
  const step = radians(15);
  const angle = lean + Math.round((Math.atan2(d[1], d[0]) - lean) / step) * step;
  const way: V = [Math.cos(angle), Math.sin(angle)];
  return add(from, scale(way, dot(d, way)));
}

// ------------------------------------------------------------------- rings

/** Whether a ring's sides cross each other. */
export function crossesItself(ring: readonly V[]) {
  const count = ring.length;
  if (count < 4 || count > 600) return false;
  const side = (p: V, a: V, b: V) => Math.sign(cross(sub(b, a), sub(p, a)));
  for (let i = 0; i < count; i++) {
    const [a, b] = [ring[i], ring[(i + 1) % count]];
    for (let j = i + 2; j < count; j++) {
      if (!i && j === count - 1) continue;
      const [c, d] = [ring[j], ring[(j + 1) % count]];
      if (side(a, c, d) * side(b, c, d) < 0 && side(c, a, b) * side(d, a, b) < 0) return true;
    }
  }
  return false;
}

/** A ring drawn in from its sides, each by its own distance; as it was where that would fold it. */
export function inset(ring: readonly V[], by: readonly number[]): V[] {
  const count = ring.length;
  const way = Math.sign(ringArea(ring)) || 1;
  for (const share of [1, 0.5]) {
    const lines = ring.map((a, i) => {
      const u = unit(sub(ring[(i + 1) % count], a));
      return { at: add(a, scale(square(u), way * by[i] * share)), u };
    });
    const made = lines.map((line, i): V => {
      const before = lines[(i - 1 + count) % count];
      const corner = meet(before.at, before.u, line.at, line.u);
      // Straight on, or a needle's point that would shoot out: beside the corner it was.
      return corner && apart(corner, ring[i]) < 6 * Math.max(by[i], by[(i - 1 + count) % count], 1) ? corner : line.at;
    });
    const [was, is] = [Math.abs(ringArea(ring)), Math.abs(ringArea(made))];
    if (is > was * 0.25 && is < was && Math.sign(ringArea(made)) === way && !crossesItself(made)) return made;
  }
  return [...ring];
}

/**
 * Two rings that lie against each other as one: the sides they share, which
 * each has its own way round, gone. None where they don't touch, or only
 * at a corner.
 */
export function united(one: readonly V[], other: readonly V[], tolerance = 0.3): V[] | null {
  const turned = (ring: readonly V[]) => (ringArea(ring) < 0 ? [...ring].reverse() : [...ring]);
  const [a, b] = [turned(one), turned(other)];
  // Every corner of one that lies on the other's sides is a corner of the other too.
  const noded = (ring: V[], points: readonly V[]) =>
    ring.flatMap((from, i): V[] => {
      const to = ring[(i + 1) % ring.length];
      const on = points
        .filter((point) => apart(point, from) > tolerance && apart(point, to) > tolerance && offSegment(point, from, to) <= tolerance)
        .sort((p, q) => apart(p, from) - apart(q, from));
      return [from, ...on.filter((point, k) => !k || apart(point, on[k - 1]) > tolerance)];
    });
  // Corners within reach of one of the first's are that one.
  const [ringA, loose] = [noded(a, b), noded(b, a)];
  const ringB = loose.map((point) => ringA.find((there) => apart(there, point) <= tolerance) ?? point);
  const key = ([x, y]: V) => `${x.toFixed(3)},${y.toFixed(3)}`;
  const sides = new Map<string, { from: V; to: V }>();
  const lay = (ring: readonly V[]) => {
    let shared = 0;
    ring.forEach((from, i) => {
      const to = ring[(i + 1) % ring.length];
      if (key(from) === key(to)) return;
      if (sides.delete(`${key(to)}>${key(from)}`)) shared++;
      else sides.set(`${key(from)}>${key(to)}`, { from, to });
    });
    return shared;
  };
  lay(ringA);
  if (!lay(ringB)) return null;
  // What's left, walked round; the largest is the outside.
  const out = new Map<string, { from: V; to: V }[]>();
  for (const side of sides.values()) out.set(key(side.from), [...(out.get(key(side.from)) ?? []), side]);
  const rings: V[][] = [];
  for (let side = [...out.values()].flat()[0]; side; side = [...out.values()].flat()[0]) {
    const ring: V[] = [];
    let next: { from: V; to: V } | undefined = side;
    while (next) {
      ring.push(next.from);
      const list: { from: V; to: V }[] = out.get(key(next.from))!;
      list.splice(list.indexOf(next), 1);
      if (!list.length) out.delete(key(next.from));
      next = out.get(key(next.to))?.[0];
    }
    rings.push(ring);
  }
  const outside = rings.reduce((best, ring) => (Math.abs(ringArea(ring)) > Math.abs(ringArea(best)) ? ring : best));
  if (Math.abs(ringArea(outside)) < Math.max(Math.abs(ringArea(a)), Math.abs(ringArea(b)))) return null;
  // Where the shared side ended, two sides may now run straight on.
  return simplified(outside, true, 0.05);
}

// ---------------------------------------------------------------- measures

const spoken = (value: number, digits: number) => value.toLocaleString("nb-NO", { maximumFractionDigits: digits });
/** "340 m", "1,4 km". */
export const lengthText = (metres: number) => (metres < 999.5 ? `${spoken(metres, metres < 20 ? 1 : 0)} m` : `${spoken(metres / 1000, metres < 10_000 ? 2 : 1)} km`);
/** "640 m²", "12,5 daa", "1,2 km²". */
export const areaText = (square: number) =>
  square < 999.5 ? `${spoken(square, 0)} m²` : square < 1e6 ? `${spoken(square / 1000, square < 1e5 ? 1 : 0)} daa` : `${spoken(square / 1e6, 1)} km²`;
/** How long a line is, or how large an area. */
export function measured(points: readonly Point[], closed: boolean): string | undefined {
  if (points.length < (closed ? 3 : 2)) return undefined;
  const plane = planeAt(points[Math.floor(points.length / 2)]);
  const flat = points.map(plane.to);
  if (closed) return areaText(Math.abs(ringArea(flat)));
  return lengthText(flat.slice(1).reduce((sum, point, i) => sum + apart(point, flat[i]), 0));
}
