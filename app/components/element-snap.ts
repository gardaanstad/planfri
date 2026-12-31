/**
 * What a point falls on as a map drawing's drawn (element-tools.ts): the
 * middle of another road, or of a street of today's, for a road; for an area or a line the
 * edges of streets, and other elements' corners and sides; else in line with
 * the drawing's own sides, as its project's outline does (map-editor.ts). With
 * Shift in steps of 15°, with Alt nowhere.
 */
import type { Point } from "../lib/data";
import { type Guide, guided, guidesFor, stepped } from "../lib/draw-geometry";
import type { FlatRoad, RoadPlane } from "../lib/map-drawing/edit";
import type { DrawingEdited } from "../lib/map-drawing/editing";
import { closes, elementsIn, pointsOf } from "../lib/map-drawing/elements";
import { lineWithin } from "../lib/map-drawing/lines";
import { type DrawnRoad, placeOf } from "../lib/map-drawing/model";
import { type Way, kerbsOf, reachOf } from "../lib/map-drawing/placing";
import type { Place } from "../lib/map-drawing/plane";
import { metBy } from "../lib/map-drawing/edit";
import { groundReach } from "../lib/street-joint";
import type { StreetLine } from "../lib/street-geometry";
import { type GroundLine, type W, distinct, groundLine, nearest, pointOf, rightOf, worldOf } from "../lib/street-line";
import { streetZoom } from "../lib/street-look";
import { planStretches } from "../lib/street-plan";
import type { MapSurface } from "./map-surface";
import { streetWays } from "./street-ways";

/** How near a guide a point falls in line with it, in pixels: a mouse's, and a finger's. */
const lineUp = { fine: 7, coarse: 12 };

/** Which keys are held: none of them but by a hand on a keyboard. */
export type Held = { shift: boolean; alt: boolean };
export type Settled = { at: Place; /** On something there. */ met: boolean; /** What it's in line with. */ guides?: [Place, Place][] };
/** What a point goes on from, and what it's between: the points before it and after, the nearest first. */
export type Between = { before: readonly Place[]; after: readonly Place[] };

type Ground = Way & { ground: GroundLine; /** A point of its own is met before a place between two. */ latlng: readonly Point[] };
const kinds = { motorway: "motorway", trunk: "main", primary: "main", secondary: "main", service: "access" } as const;
const todays = new WeakMap<StreetLine, Ground>();
const wayOfStreet = (line: StreetLine): Ground => {
  let way = todays.get(line);
  if (!way) todays.set(line, (way = { line: line.latlng, latlng: line.latlng, ground: line, lanes: line.lanes, left: -line.centre, kind: kinds[line.tags.highway?.replace("_link", "") as keyof typeof kinds] ?? "street" }));
  return way;
};
const drawn = new WeakMap<DrawnRoad, Ground>();
const wayOfRoad = (road: DrawnRoad): Ground => {
  let way = drawn.get(road);
  if (!way) drawn.set(road, (way = { line: road.line, latlng: road.line, ground: groundLine(distinct(road.line)), lanes: road.lanes, left: -lineWithin(road.lanes), kind: road.kind, drawn: road.id }));
  return way;
};

export function elementSnap(surface: MapSurface, { now, plane, reach, coarse }: { now: () => DrawingEdited; plane: RoadPlane; reach: number; coarse: boolean }) {
  /** The project's own street as its sections lay it out. */
  let sections: { of: readonly unknown[]; ways: Ground[] } | undefined;
  const sectionWays = () => {
    const { line, sections: all } = now();
    if (sections?.of !== all)
      sections = {
        of: all,
        ways: planStretches(line, all).flatMap(({ layout, line }): Ground[] => {
          const [edges, points] = [groundReach(layout), distinct(line)];
          return edges && points.length > 1 ? [{ line: points, latlng: [], ground: groundLine(points), lanes: layout.lanes, left: edges[0], kind: "street" }] : [];
        }),
      };
    return sections.ways;
  };
  /** The streets on the ground round a place, those that something drawn or planned doesn't take the place of. */
  function* streetsBy(at: W, metres: number, roads = true): Generator<Ground> {
    if (roads) for (const road of now().drawing.roads) if (!road.tunnel && road.lanes.length && road.line.length > 1) yield wayOfRoad(road);
    if (surface.zoom() < streetZoom.from) return;
    for (const way of sectionWays()) yield way;
    for (const line of streetWays.linesAt(at, metres)) if (line.road && !line.tunnel && !streetWays.hidesAt(line, nearest(line, at).along)) yield wayOfStreet(line);
  }
  const waysAt = (at: Point): Way[] => {
    const here = worldOf(at);
    return [...streetsBy(here, 80)].filter(({ ground, drawn }) => nearest(ground, here).distance < 80 && !(drawn && now().drawing.roads.find(({ id }) => id === drawn)?.kind === "path"));
  };

  const perPixel = (pixels: number) => {
    const [a, b] = [plane.to(surface.unproject([0, 0])), plane.to(surface.unproject([100, 0]))];
    return (Math.hypot(a[0] - b[0], a[1] - b[1]) / 100) * pixels;
  };
  /** The nearest of some places. */
  const taking = (within: number) => {
    let best: { point: Point; away: number } | undefined;
    return {
      take(point: Point, away: number) {
        if (away <= within && (!best || away < best.away)) best = { point, away };
      },
      best: () => best && plane.to(best.point),
    };
  };
  const metres = (here: W, there: W, ground: GroundLine) => Math.hypot(here[0] - there[0], here[1] - there[1]) / ground.perMetre;

  /** Where a road's end, or a point of one being laid, meets another: a road drawn, or a street there. */
  const onRoad = (at: Place, flat: readonly FlatRoad[], own?: string, start?: Place): Settled => {
    const within = perPixel(reach);
    const road = metBy(flat, own, start, at, within);
    if (road) return { at: road, met: true };
    const here = worldOf(plane.from(at));
    const { take, best } = taking(within);
    for (const { ground, latlng } of streetsBy(here, within + 30, false)) {
      const foot = nearest(ground, here);
      if (foot.distance > within) continue;
      take(placeOf(pointOf(foot.foot)), foot.distance);
      for (const point of latlng) take(point, metres(here, worldOf(point), ground) * 0.6);
    }
    const street = best();
    return street ? { at: street, met: true } : { at, met: false };
  };
  /** Where a corner of something else falls: another's corner or side, the edge of a street. */
  const onEdge = (at: Place, own?: string): Settled => {
    const within = perPixel(reach);
    const here = worldOf(plane.from(at));
    const { take, best } = taking(within);
    for (const of of elementsIn(now().drawing)) {
      if (of.one.id === own || of.list === "roads" || of.list === "things") continue;
      const points = pointsOf(of);
      if (points.length < 2) continue;
      const ground = groundLine(distinct(closes(of) ? [...points, points[0]] : points));
      const foot = nearest(ground, here);
      if (foot.distance > within) continue;
      take(placeOf(pointOf(foot.foot)), foot.distance);
      for (const point of points) take(point, metres(here, worldOf(point), ground) * 0.6);
    }
    for (const way of streetsBy(here, within + 30)) {
      const { ground } = way;
      const { foot, dir, offset, beyond } = nearest(ground, here);
      if (beyond > 0) continue;
      const right = rightOf(dir);
      for (const edge of new Set([...reachOf(way), ...(kerbsOf(way) ?? [])]))
        if (Math.abs(offset - edge) <= within) take(placeOf(pointOf([foot[0] + right[0] * edge * ground.perMetre, foot[1] + right[1] * edge * ground.perMetre])), Math.abs(offset - edge));
    }
    const edge = best();
    return edge ? { at: edge, met: true } : { at, met: false };
  };
  /** The same with the keys held, and in line with its own sides where nothing's there. */
  const settle = (at: Place, { before, after }: Between, { shift, alt }: Held, on: (at: Place) => Settled, guides = true): Settled => {
    if (alt) return { at, met: false };
    if (shift && before[0]) return { at: stepped(before[0], at, before[1] && [before[0][0] - before[1][0], before[0][1] - before[1][1]]), met: false };
    const met = on(at);
    if (met.met || !guides) return met;
    const list: Guide[] = guidesFor(before.slice(0, 2), after.slice(0, 2));
    const line = guided(at, list, perPixel(coarse ? lineUp.coarse : lineUp.fine));
    return line ? { at: line.at, met: false, guides: line.lines } : met;
  };
  return { waysAt, onRoad, onEdge, settle };
}
export type ElementSnap = ReturnType<typeof elementSnap>;
