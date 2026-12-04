/**
 * Smoothing a stretch of a drawing: the points between two chosen ones
 * become a curve that leaves the first along the line coming into it and
 * meets the second along the line going on from it, so the drawing has no
 * kink where the curve joins. It's one cubic Bézier whose handles reach as
 * a circular arc's would (an S where the two lines lean the same way), so
 * the points in between are smoothed away rather than followed, and it
 * gets only as many points as it bends.
 *
 * Worked in world coordinates (Web Mercator), which keep angles. Pure, so
 * tests can call it with plain points.
 */
import type { Point } from "./data";
import { toLatLng, toWorld, type XY } from "./osm-snap";

type Cubic = [XY, XY, XY, XY];

const add = (a: XY, b: XY): XY => [a[0] + b[0], a[1] + b[1]];
const sub = (a: XY, b: XY): XY => [a[0] - b[0], a[1] - b[1]];
const scale = (a: XY, k: number): XY => [a[0] * k, a[1] * k];
const dot = (a: XY, b: XY) => a[0] * b[0] + a[1] * b[1];
const cross = (a: XY, b: XY) => a[0] * b[1] - a[1] * b[0];
const size = (a: XY) => Math.hypot(a[0], a[1]);
const unit = (a: XY): XY | null => {
  const length = size(a);
  return length > 0 ? [a[0] / length, a[1] / length] : null;
};
const rotate = (a: XY, angle: number): XY => [
  a[0] * Math.cos(angle) - a[1] * Math.sin(angle),
  a[0] * Math.sin(angle) + a[1] * Math.cos(angle),
];

/** Keeps a tangent within `limit` of the chord, so the curve can't loop. */
function tame(tangent: XY, chord: XY, limit: number): XY {
  const angle = Math.atan2(cross(chord, tangent), dot(chord, tangent));
  if (Math.abs(angle) <= limit) return tangent;
  return rotate(chord, Math.sign(angle) * limit);
}

/**
 * How far each handle reaches when nothing in between says. Where the two
 * ends' lines meet ahead of both (a corner to round), each handle goes the
 * part of the way to that corner that makes a circular arc of the turn,
 * so the curve stays inside the corner; otherwise (an S, or lines that
 * don't meet) a third of the chord each.
 */
function reach(first: XY, last: XY, from: XY, to: XY): [number, number] {
  const third = size(sub(last, first)) / 3;
  const across = cross(from, to);
  const turn = Math.atan2(Math.abs(across), dot(from, to));
  if (Math.abs(across) < 1e-12 || turn < 1e-6) return [third, third];
  // first + from·a = last − to·b
  const gap = sub(last, first);
  const a = cross(gap, to) / across;
  const b = cross(gap, from) / across;
  if (a <= 0 || b <= 0) return [third, third];
  const part = ((4 / 3) * Math.tan(turn / 4)) / Math.tan(turn / 2);
  return [a * part, b * part];
}

/** A cubic as a polyline, split until each piece is within `tolerance` of straight. */
function flatten(curve: Cubic, tolerance: number, depth = 0): XY[] {
  const [p0, p1, p2, p3] = curve;
  const chord = sub(p3, p0);
  const length = size(chord);
  const off = (p: XY) =>
    length > 0 ? Math.abs(cross(chord, sub(p, p0))) / length : size(sub(p, p0));
  // Within 3/4 of the control points' distance from the chord.
  if (depth >= 8 || (Math.max(off(p1), off(p2)) * 3) / 4 <= tolerance) return [p0, p3];
  const ab = scale(add(p0, p1), 0.5);
  const bc = scale(add(p1, p2), 0.5);
  const cd = scale(add(p2, p3), 0.5);
  const abc = scale(add(ab, bc), 0.5);
  const bcd = scale(add(bc, cd), 0.5);
  const middle = scale(add(abc, bcd), 0.5);
  return [
    ...flatten([p0, ab, abc, middle], tolerance, depth + 1),
    ...flatten([middle, bcd, cd, p3], tolerance, depth + 1).slice(1),
  ];
}

/** The most points a smoothed stretch gets. */
const most = 40;

/**
 * Which stretch the selected points mark: on a route, from the first to
 * the last; around an area, the way round that leaves out the longest run
 * of unselected points. Null for fewer than two.
 */
export function selectedStretch(
  selected: readonly number[],
  count: number,
  closed: boolean,
): { from: number; to: number } | null {
  const sorted = [...new Set(selected)].filter((i) => i >= 0 && i < count).sort((a, b) => a - b);
  if (sorted.length < 2) return null;
  if (!closed) return { from: sorted[0], to: sorted.at(-1)! };
  // The widest gap between neighbours round the ring is left out.
  let gap = -1;
  let after = 0;
  sorted.forEach((index, i) => {
    const next = sorted[(i + 1) % sorted.length];
    const width = (next - index + count) % count || count;
    if (width > gap) {
      gap = width;
      after = (i + 1) % sorted.length;
    }
  });
  return { from: sorted[after], to: sorted[(after - 1 + sorted.length) % sorted.length] };
}

/**
 * The drawing with the stretch from `from` to `to` (going forward, round
 * the ring on an area) smoothed, and where its ends now are. Returns null
 * when there's nothing to bend: a straight route's two ends alone.
 */
export function smoothStretch(
  points: readonly Point[],
  from: number,
  to: number,
  closed: boolean,
): { points: Point[]; from: number; to: number } | null {
  const count = points.length;
  // An area's ring turned so the stretch doesn't wrap past its start.
  const shift = closed && to < from ? from : 0;
  const ring = shift ? [...points.slice(shift), ...points.slice(0, shift)] : [...points];
  const start = from - shift;
  const end = (to - shift + count) % count;
  if (end - start < 1) return null;
  const world = ring.map(toWorld);
  const stretch = world.slice(start, end + 1);
  const first = stretch[0];
  const last = stretch.at(-1)!;
  const chord = sub(last, first);
  const direction = unit(chord);
  if (!direction) return null;
  // The lines coming in and going on, unless the stretch is all there is.
  const beforeIndex = start > 0 ? start - 1 : closed ? count - 1 : -1;
  const afterIndex = end < count - 1 ? end + 1 : closed ? 0 : -1;
  const outside = (index: number) => index >= 0 && (index < start || index > end);
  let from_ = outside(beforeIndex) ? unit(sub(first, world[beforeIndex])) : null;
  let to_ = outside(afterIndex) ? unit(sub(world[afterIndex], last)) : null;
  // An open end mirrors the other end about the chord, as an arc would;
  // with both open, the points in between give the bend.
  const mirror = (t: XY): XY => sub(scale(direction, 2 * dot(direction, t)), t);
  if (!from_ && !to_ && stretch.length > 2) {
    from_ = unit(sub(stretch[1], first));
    to_ = unit(sub(last, stretch.at(-2)!));
  }
  from_ ??= to_ && mirror(to_);
  to_ ??= from_ && mirror(from_);
  if (!from_ || !to_) return null;
  // A sharp corner either side would send the curve back on itself.
  const limit = (5 * Math.PI) / 12;
  from_ = tame(from_, direction, limit);
  to_ = tame(to_, direction, limit);
  // The points in between don't shape it: they're what's being smoothed
  // away, often a road's bends that snapping followed.
  const [reachFrom, reachTo] = reach(first, last, from_, to_);
  const curve: Cubic = [
    first,
    add(first, scale(from_, reachFrom)),
    sub(last, scale(to_, reachTo)),
    last,
  ];
  // About one point per 10° of turn.
  let tolerance = size(chord) * 0.0025;
  let line: XY[] = [];
  for (let tries = 0; tries < 6; tries++, tolerance *= 1.6) {
    line = flatten(curve, tolerance);
    if (line.length <= most) break;
  }
  // Its ends stay exactly where they were.
  const inner = line.slice(1, -1).map(toLatLng);
  const smoothed = [...ring.slice(0, start + 1), ...inner, ...ring.slice(end)];
  // A ring turned to start at the stretch stays so: its old start was in it.
  return { points: smoothed, from: start, to: start + inner.length + 1 };
}
