/**
 * A project's roads read off OpenStreetMap to start its drawing
 * (map-drawing/model.ts): those it has as under construction or proposed along
 * the project's line, joined where they were cut only by a tag, with as few
 * points as show them. What they're tagged to become is what they are here.
 * From there it's the project's own, drawn on by hand. Pure.
 */
import type { Point, Status } from "../data";
import { douglasPeucker } from "../geometry";
import type { Tags } from "../osm-lanes";
import { type DrawnRoad, type MapDrawing, type RoadKind, cleanDrawing, drawnRoadId, mostPoints, mostRoads, placeKey, placeOf } from "./model";
import { type Lane, turned } from "../street";
import { type StreetLine, extentOf, streetLine } from "../street-geometry";
import { type GroundLine, type W, distinct, groundLine, lengthOf, nearest, placeAt, worldOf } from "../street-line";
import type { StreetWay } from "../street-tiles";

/** What a way is to become, where it's under construction or proposed: OpenStreetMap says so by either key. */
export function comingAs({ highway, construction, proposed }: Tags): { highway: string; built: boolean } | undefined {
  if (highway === "construction") return { highway: construction && construction !== "yes" && construction !== "minor" ? construction : "unclassified", built: true };
  if (highway === "proposed") return { highway: proposed && proposed !== "yes" ? proposed : "unclassified", built: false };
  return undefined;
}

/** How far off the project's line a road of its own may run, in metres, and how much of it must. */
const [within, mostly] = [170, 0.6];
/** A road that goes on from one of its own a little past that is its too, no longer than this. */
const onward = 500;

/** The sort of road a kind of way is drawn as. */
function kindOf(highway: string, lanes: readonly Lane[]): RoadKind {
  if (/^(footway|cycleway|path|steps|pedestrian)$/.test(highway)) return "path";
  if (/^motorway/.test(highway)) return "motorway";
  if (highway === "service") return "access";
  if (/^(trunk|primary|secondary)/.test(highway)) return lanes.some(({ kind }) => kind === "walk") ? "street" : "main";
  return "street";
}

type Read = { line: StreetLine; kind: RoadKind; ramp: boolean; built: boolean; points: Point[]; lanes: Lane[] };
const alike = (a: Read, b: Read) => a.kind === b.kind && a.ramp === b.ramp && a.line.tunnel === b.line.tunnel && a.line.layer === b.line.layer && a.line.tags.name === b.line.tags.name;

/** Another project's line, whose roads aren't this one's. */
export type Beside = { title: string; line: readonly Point[] };
/** How much nearer another project's line a road runs, in metres, and along how much of it, to be that one's; and how far off that line one still is. */
const [nearer, most, theirs] = [12, 0.6, 60];
/**
 * The ways that are to come by whose they are, where another project's line
 * runs beside this one's: that one's by its title, the rest this one's. Where
 * both follow the same road, as one of its stages does, they're this one's.
 */
export function sharedOut(ways: readonly StreetWay[], geometry: readonly Point[], beside: readonly Beside[]): { own: StreetWay[]; others: Map<string, StreetWay[]> } {
  const others = new Map<string, StreetWay[]>();
  const drawn = distinct(geometry);
  const lines = beside.flatMap(({ title, line }) => {
    const points = distinct(line);
    if (points.length < 2) return [];
    const run = groundLine(points);
    const [[west, north, east, south], by] = [extentOf(run.points), theirs * run.perMetre];
    return [{ title, line: run, box: [west - by, north - by, east + by, south + by] }];
  });
  if (drawn.length < 2 || !lines.length) return { own: [...ways], others };
  const route = groundLine(drawn);
  const own = ways.filter((way) => {
    const points = distinct(way.line.flatMap((lat, i, all): Point[] => (i % 2 ? [] : [[lat, all[i + 1]]])));
    if (points.length < 2) return true;
    const run = groundLine(points);
    const away = (to: GroundLine) => sampled(run, (at) => nearest(to, at).distance);
    const extent = extentOf(run.points);
    let mine: number[] | undefined;
    const whose = lines.find(({ line, box }) => {
      if (extent[0] > box[2] || extent[2] < box[0] || extent[1] > box[3] || extent[3] < box[1]) return false;
      const off = away(line);
      mine ??= away(route);
      return off.filter((distance, i) => distance < theirs && distance + nearer < mine![i]).length >= most * off.length;
    });
    if (whose) others.set(whose.title, [...(others.get(whose.title) ?? []), way]);
    return !whose;
  });
  return { own, others };
}

/** What's to come along a project's line, and what of it was left to the projects beside it, by their titles. */
export type Coming = { drawing?: MapDrawing; left: { title: string; roads: DrawnRoad[] }[] };
export function comingRoads(ways: readonly StreetWay[], geometry: readonly Point[], status: Status, day: string, beside: readonly Beside[] = []): Coming {
  const { own, others } = sharedOut(ways, geometry, beside);
  return {
    drawing: readDrawing(own, geometry, status, day),
    left: [...others].flatMap(([title, ways]) => {
      const roads = readDrawing(ways, geometry, status, day)?.roads;
      return roads?.length ? [{ title, roads }] : [];
    }),
  };
}

/**
 * The roads along a line that are to come, by what OpenStreetMap has. For one
 * being built those under construction, and the proposed where there are none.
 */
export function readDrawing(ways: readonly StreetWay[], geometry: readonly Point[], status: Status, day: string): MapDrawing | undefined {
  const drawn = distinct(geometry);
  if (drawn.length < 2) return undefined;
  const route = groundLine(drawn);
  const all = ways.flatMap((way): Read[] => {
    const coming = comingAs(way.tags);
    if (!coming) return [];
    const line = streetLine(way.id, { ...way.tags, highway: coming.highway }, way.line);
    if (!line) return [];
    return [{ line, kind: kindOf(coming.highway, line.lanes), ramp: coming.highway.endsWith("_link"), built: coming.built, points: line.latlng.map(placeOf), lanes: line.lanes }];
  });
  const building = all.filter(({ built }) => built);
  const sort = status !== "proposed" && building.some((one) => shareAlong(one.line, route) >= mostly) ? building : all;
  const taken = new Set(sort.filter((one) => shareAlong(one.line, route) >= mostly));
  // What goes on from those: a ramp's end, a roundabout a little way off.
  for (let more = true; more; ) {
    more = false;
    const ends = new Set([...taken].flatMap(({ points }) => points.map(placeKey)));
    for (const one of sort)
      if (!taken.has(one) && lengthOf(one.line) < onward && shareAlong(one.line, route) > 0 && one.points.some((point) => ends.has(placeKey(point)))) {
        taken.add(one);
        more = true;
      }
  }
  const roads = joined([...taken]).map((one): DrawnRoad => {
    const { tags, tunnel, layer } = one.line;
    return {
      id: drawnRoadId(),
      ...(tags.name && { name: tags.name }),
      kind: one.kind,
      ...(one.ramp && { ramp: true }),
      line: one.points,
      lanes: one.lanes,
      level: tunnel ? Math.min(-1, Number.parseInt(tags.layer ?? "-1", 10) || -1) : layer,
      ...(tunnel && { tunnel }),
    };
  });
  const shared = new Map<string, number>();
  for (const { line } of roads) for (const point of line) shared.set(placeKey(point), (shared.get(placeKey(point)) ?? 0) + 1);
  return cleanDrawing({ roads: roads.slice(0, mostRoads).map((road) => ({ ...road, line: thinned(road.line, (point) => (shared.get(placeKey(point)) ?? 0) > 1) })), osm: day });
}

/** How much of a way runs along a route, near enough to be its. */
function shareAlong(line: GroundLine, route: GroundLine) {
  const near = sampled(line, (at) => {
    const foot = nearest(route, at);
    return foot.distance < within && foot.beyond < within;
  });
  return near.filter(Boolean).length / near.length;
}
/** What's asked at places evenly along a way. */
function sampled<T>(line: GroundLine, asked: (at: W) => T): T[] {
  const [length, count] = [lengthOf(line), Math.max(2, Math.min(40, Math.ceil(lengthOf(line) / 15)))];
  return Array.from({ length: count + 1 }, (_, k) => asked(placeAt(line, (length * k) / count).at));
}

/** Roads cut in pieces by a tag, as one: end to end, nothing else meeting there, all of them alike. */
function joined(reads: readonly Read[]): Read[] {
  const left = reads.map((read) => ({ ...read, points: [...read.points] }));
  const at = new Map<string, number>();
  for (const { points } of left) for (const point of points) at.set(placeKey(point), (at.get(placeKey(point)) ?? 0) + 1);
  const strips = (lanes: readonly Lane[]) => JSON.stringify(lanes);
  for (let i = 0; i < left.length; i++)
    for (let k = 0; k < left.length; k++) {
      if (k === i) continue;
      const [a, b] = [left[i], left[k]];
      const last = placeKey(a.points[a.points.length - 1]);
      if (at.get(last) !== 2 || !alike(a, b) || a.points.length + b.points.length > mostPoints) continue;
      const on = placeKey(b.points[0]) === last;
      if (!on && placeKey(b.points[b.points.length - 1]) !== last) continue;
      if (strips(a.lanes) !== strips(on ? b.lanes : turned(b.lanes))) continue;
      a.points.push(...(on ? b.points : [...b.points].reverse()).slice(1));
      left.splice(k, 1);
      if (k < i) i--;
      k = -1;
    }
  return left;
}

/** How far a line may stray from where OpenStreetMap has it for fewer points, in metres. */
const astray = 0.15;
/** A line with only the points it takes to show it, those `kept` staying. */
export function thinned(line: readonly Point[], kept: (point: Point) => boolean): Point[] {
  const perMetre = groundLine(line).perMetre;
  const off = (point: Point, a: Point, b: Point) => {
    const [[x, y], [ax, ay], [bx, by]] = [point, a, b].map(worldOf);
    const [dx, dy] = [bx - ax, by - ay];
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - ax - dx * t, y - ay - dy * t) / perMetre;
  };
  const out: Point[] = [];
  let from = 0;
  for (let i = 1; i < line.length; i++) {
    if (i < line.length - 1 && !kept(line[i])) continue;
    const piece = douglasPeucker(line.slice(from, i + 1), astray, off);
    out.push(...(out.length ? piece.slice(1) : piece));
    from = i;
  }
  return out;
}
