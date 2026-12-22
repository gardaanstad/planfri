/**
 * What's placed along a project's line as the line is drawn anew: its
 * sections and the intersections placed by hand go along with it, each to the
 * same spot where the new line still runs by it, else as far along as it was.
 * Always worked out from where it was put by hand, whatever the line was in
 * between, so a line cleared and drawn point by point takes them with it,
 * and undoing the drawing puts them back to the letter.
 */
import type { Point, Project } from "./data";
import type { Junction } from "./junction";
import { type GroundLine, type W, bearingOf, bearingsApart, distinct, groundLine, lengthOf, metresPerWorld, nearest, opposed, placeAt, pointOf, worldOf } from "./street-line";

/** How far off the line something still lies on it, in metres. */
export const besideLine = 25;

type Placed = { id: string; at?: Point; bearing?: number; from?: Point };
/** Where a part was put, and the line it was put along. */
type Origin = { line: GroundLine; part: Placed };
/** Those of the parts placed along a drawing, by the drawing and each part as it's placed there. */
const origins = new WeakMap<readonly Point[], Map<string, Origin>>();
const keyOf = ({ id, at, from }: Placed) => [id, at, from].join(" ");

const lineOf = (points: readonly Point[]) => {
  const line = distinct(points);
  return line.length > 1 ? groundLine(line) : undefined;
};
const places = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;
const stored = (at: W): Point => {
  const [lat, lng] = pointOf(at);
  return [places(lat, 6), places(lng, 6)];
};
const metresBetween = (a: W, b: W, { perMetre }: GroundLine) => Math.hypot(a[0] - b[0], a[1] - b[1]) / perMetre;

/** A place on one line as it is on another: none to move, or the new place, the way the line heads there, and whether it's the same spot. */
function placeOn(was: GroundLine, now: GroundLine, at: Point) {
  const before = nearest(was, worldOf(at));
  // Never on it, it isn't placed by it.
  if (before.distance > besideLine) return undefined;
  const after = nearest(now, worldOf(at));
  if (after.distance > besideLine) return { ...placeAt(now, (before.along / (lengthOf(was) || 1)) * lengthOf(now)), was: before.dir, near: false };
  if (metresBetween(before.foot, after.foot, now) < 0.3 && bearingsApart(bearingOf(before.dir), bearingOf(after.dir)) < 0.2) return undefined;
  return { at: after.foot, dir: after.dir, was: before.dir, near: true };
}

function partOn<P extends Placed>(part: P, { line: was, part: put }: Origin, now: GroundLine): P {
  const [at, from] = [put.at && placeOn(was, now, put.at), put.from && placeOn(was, now, put.from)];
  const turned = (bearing: number) => {
    if (!at) return bearing;
    const heads = bearingOf(at.dir);
    // Looked the way it was: by the compass where it lies as it lay, else along the line or back.
    const back = opposed(at.near ? heads : bearingOf(at.was), bearing);
    return places((heads + (back ? 180 : 0)) % 360, 1);
  };
  return {
    ...part,
    ...(put.at && { at: at ? stored(at.at) : put.at }),
    ...(put.bearing !== undefined && { bearing: turned(put.bearing) }),
    ...(put.from && { from: from ? stored(from.at) : put.from }),
  };
}

/** Parts placed along a drawing of a line, as they lie along the one that takes its place. */
export function redrawn<P extends Placed>(was: readonly Point[], now: readonly Point[], parts: readonly P[], isLine = true): P[] {
  const from = lineOf(was);
  // Being drawn from nothing, or an area: they stay till there's a line for them.
  const to = isLine ? lineOf(now) : undefined;
  const known = origins.get(was);
  const next = origins.get(now) ?? new Map<string, Origin>();
  origins.set(now, next);
  return parts.map((part) => {
    if (!part.at) return part;
    const origin = known?.get(keyOf(part)) ?? (from && { line: from, part: { id: part.id, at: part.at, bearing: part.bearing, from: part.from } });
    if (!origin) return part;
    const moved = to ? partOn(part, origin, to) : part;
    next.set(keyOf(moved), origin);
    return moved;
  });
}

/** The same for intersections: those lying where OpenStreetMap has them stay. */
export const junctionsRedrawn = (was: readonly Point[], now: readonly Point[], junctions: readonly Junction[], isLine = true): Junction[] =>
  junctions.map((junction) => (junction.osm ? junction : redrawn(was, now, [junction], isLine)[0]));

/** What of a project goes along as its geometry changes. */
export function alongRedrawn({ geometry: was, geometryType, crossSections, junctions }: Project, now: Point[]): Partial<Project> {
  const isLine = geometryType === "line";
  return {
    ...(crossSections && { crossSections: redrawn(was, now, crossSections, isLine) }),
    ...(junctions && { junctions: junctionsRedrawn(was, now, junctions, isLine) }),
  };
}

/** Whether an intersection lies off a line, as where it's drawn now it doesn't pass it: an interchange as far out as its roads go. */
export function offLine(line: readonly Point[], { at, before, after }: Pick<Junction, "at" | "before" | "after">) {
  const ground = lineOf(line);
  const roads = [before, after].flatMap((layout) => layout?.roads ?? []);
  const reach = Math.max(besideLine, ...roads.flatMap(({ line }) => line.map(([x, y]) => Math.hypot(x, y))));
  return Boolean(ground && nearest(ground, worldOf(at)).distance > reach);
}
/** How far apart two places are, in metres. */
export function metresApart(a: Point, b: Point) {
  const [[ax, ay], [bx, by]] = [worldOf(a), worldOf(b)];
  return Math.hypot(ax - bx, ay - by) * metresPerWorld(a[0]);
}
