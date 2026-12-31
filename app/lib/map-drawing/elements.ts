/**
 * What's done to a map drawing's elements (model.ts) whatever kind they are:
 * found by id, their points read and put back, moved, turned, copied, taken
 * out, and told in words. What a road alone can have done to it is edit.ts's.
 * Each gives a new drawing back, what no one touched the same objects as
 * before. Pure.
 */
import type { Point } from "../data";
import { areaText, lengthText, planeAt, ringArea } from "../draw-geometry";
import {
  type DrawnArea,
  type DrawnLine,
  type DrawnRoad,
  type DrawnThing,
  type ElementList,
  type MapDrawing,
  areaId,
  drawnRoadId,
  elementLists,
  isRing,
  lineId,
  lineInfo,
  mostAreas,
  mostCorners,
  mostLines,
  mostPoints,
  mostPointsInAll,
  mostRoads,
  mostThings,
  placeKey,
  placeOf,
  placesIn,
  roadLength,
  roadSummary,
  roadTitle,
  surfaceNames,
  thingId,
  thingInfo,
} from "./model";

type Kinds = { roads: DrawnRoad; areas: DrawnArea; lines: DrawnLine; things: DrawnThing };
/** An element with the list it's in. */
export type Found = { [List in ElementList]: { list: List; one: Kinds[List] } }[ElementList];

export const elementsIn = (drawing: MapDrawing): Found[] => elementLists.flatMap((list) => (drawing[list] ?? []).map((one) => ({ list, one }) as Found));
export function found(drawing: MapDrawing, id: string | undefined): Found | undefined {
  if (id === undefined) return undefined;
  for (const list of elementLists) {
    const one = drawing[list]?.find((element) => element.id === id);
    if (one) return { list, one } as Found;
  }
  return undefined;
}

/** Its points: a thing's one. */
export const pointsOf = ({ list, one }: Found): Point[] => (list === "areas" ? one.ring : list === "things" ? [one.at] : one.line);
/** Whether its last point goes on to its first: an area's do, though they aren't the same; a roundabout's are. */
export const closes = (of: Found) => of.list === "areas" || (of.list === "roads" && isRing(of.one));
/** The least and most points one may have. */
export const pointRange = ({ list }: Found): { least: number; most: number } => (list === "roads" ? { least: 2, most: mostPoints } : list === "things" ? { least: 1, most: 1 } : { least: list === "areas" ? 3 : 2, most: mostCorners });
const withPoints = (of: Found, points: Point[]): Found["one"] => (of.list === "areas" ? { ...of.one, ring: points } : of.list === "things" ? { ...of.one, at: points[0] } : { ...of.one, line: points });

/** The drawing with some of its elements made others; those made nothing are gone. */
function mapped(drawing: MapDrawing, make: (of: Found) => Found["one"] | undefined): MapDrawing {
  const next = { ...drawing };
  for (const list of elementLists) {
    const was = drawing[list];
    if (!was) continue;
    let changed = false;
    const is = (was as Found["one"][]).flatMap((one) => {
      const made = make({ list, one } as Found);
      if (made !== one) changed = true;
      return made ? [made] : [];
    });
    if (changed) Object.assign(next, { [list]: is });
  }
  return next;
}
export const removed = (drawing: MapDrawing, ids: readonly string[]) => mapped(drawing, ({ one }) => (ids.includes(one.id) ? undefined : one));
export const patched = (drawing: MapDrawing, id: string, patch: Partial<DrawnRoad> | Partial<DrawnArea> | Partial<DrawnLine> | Partial<DrawnThing>) =>
  mapped(drawing, ({ one }) => (one.id === id ? ({ ...one, ...patch } as Found["one"]) : one));
export const repointed = (drawing: MapDrawing, id: string, points: Point[]) => mapped(drawing, (of) => (of.one.id === id ? withPoints(of, points) : of.one));
export const added = (drawing: MapDrawing, more: Partial<Pick<MapDrawing, ElementList>>): MapDrawing => {
  const next = { ...drawing };
  for (const list of elementLists) if (more[list]?.length) Object.assign(next, { [list]: [...(drawing[list] ?? []), ...more[list]] });
  return next;
};
/** Without one of an element's points; the same where it has no more than it must. */
export function withoutPoint(drawing: MapDrawing, id: string, index: number): MapDrawing {
  const of = found(drawing, id);
  if (!of || pointsOf(of).length <= pointRange(of).least) return drawing;
  return repointed(drawing, id, pointsOf(of).filter((_, i) => i !== index));
}

/** Where each place goes, and how far what faces a way is turned, in degrees. */
export type Move = { to: (point: Point) => Point; turn?: number };
export function movedBy(from: Point, [east, north]: readonly [number, number]): Move {
  const { to, from: back } = planeAt(from);
  return {
    to(point) {
      const [x, y] = to(point);
      return back([x + east, y + north]);
    },
  };
}
/** Turned about a place, clockwise. */
export function turnedBy(about: Point, degrees: number): Move {
  const { to, from: back } = planeAt(about);
  const [cos, sin] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
  return {
    to(point) {
      const [x, y] = to(point);
      return back([x * cos + y * sin, y * cos - x * sin]);
    },
    turn: degrees,
  };
}
const compassed = (degrees: number) => ((degrees % 360) + 360) % 360;
function moved(of: Found, { to, turn = 0 }: Move): Found["one"] {
  if (of.list === "things") return { ...of.one, at: placeOf(to(of.one.at)), ...(turn && thingInfo[of.one.kind].turns && { bearing: compassed((of.one.bearing ?? 0) + turn) }) };
  return withPoints(of, pointsOf(of).map((point) => placeOf(to(point))));
}
/** Some of its elements moved whole; roads that meet the ones moved go on meeting them. */
export function shifted(drawing: MapDrawing, ids: readonly string[], move: Move): MapDrawing {
  const goes = new Map(drawing.roads.filter(({ id }) => ids.includes(id)).flatMap(({ line }) => line.map((point) => [placeKey(point), placeOf(move.to(point))] as const)));
  return mapped(drawing, (of) => {
    if (ids.includes(of.one.id)) return moved(of, move);
    if (of.list !== "roads" || !goes.size || !of.one.line.some((point) => goes.has(placeKey(point)))) return of.one;
    return { ...of.one, line: of.one.line.map((point) => goes.get(placeKey(point)) ?? point) };
  });
}
const newId = { roads: drawnRoadId, areas: areaId, lines: lineId, things: thingId };
/** The same again a little way off, and the copies' ids. */
export function copied(drawing: MapDrawing, ids: readonly string[], move: Move): { drawing: MapDrawing; ids: string[] } {
  const copies = elementsIn(drawing).filter(({ one }) => ids.includes(one.id)).map((of) => ({ list: of.list, one: { ...moved(of, move), id: newId[of.list]() } }) as Found);
  const more = Object.fromEntries(elementLists.map((list) => [list, copies.filter((copy) => copy.list === list).map(({ one }) => one)]));
  return { drawing: added(drawing, more), ids: copies.map(({ one }) => one.id) };
}
/** The middle of how far some of them reach. */
export function middleOf(drawing: MapDrawing, ids: readonly string[]): Point | undefined {
  const points = elementsIn(drawing).flatMap((of) => (ids.includes(of.one.id) ? pointsOf(of) : []));
  if (!points.length) return undefined;
  const [lats, lngs] = [points.map(([lat]) => lat), points.map(([, lng]) => lng)];
  return [(Math.min(...lats) + Math.max(...lats)) / 2, (Math.min(...lngs) + Math.max(...lngs)) / 2];
}

/** The most of each there's room for, and what's said past it. */
const most: Record<ElementList, readonly [count: number, name: string]> = { roads: [mostRoads, "veier"], areas: [mostAreas, "flater"], lines: [mostLines, "linjer"], things: [mostThings, "ting"] };
/** What of a drawing there's no room for, said to whoever drew it; none where it all fits. */
export function overfull(drawing: MapDrawing): string | undefined {
  for (const list of elementLists) {
    const [count, name] = most[list];
    if ((drawing[list]?.length ?? 0) > count) return `Tegningen har plass til ${count.toLocaleString("nb-NO")} ${name}. Fjern noen først.`;
  }
  return placesIn(drawing).length > mostPointsInAll ? `Tegningen har plass til ${mostPointsInAll.toLocaleString("nb-NO")} punkter. Fjern noe, eller gjør linjene enklere.` : undefined;
}

/** What it is, where it has no name: "Plassgulv", "Gangfelt", "Rampe". */
export const elementTitle = (of: Found) => (of.list === "roads" ? roadTitle(of.one) : of.list === "areas" ? (of.one.name ?? surfaceNames[of.one.surface]) : of.list === "lines" ? lineInfo[of.one.kind].name : thingInfo[of.one.kind].name);
export function areaOf({ ring }: Pick<DrawnArea, "ring">) {
  return Math.abs(ringArea(ring.map(planeAt(ring[0]).to)));
}
/** The same in a few words, as it's pointed at: "Plassgulv · 640 m²". */
export function elementSummary(of: Found): string {
  if (of.list === "roads") return roadSummary(of.one);
  if (of.list === "areas") return [of.one.name, surfaceNames[of.one.surface], areaText(areaOf(of.one))].filter(Boolean).join(" · ");
  return of.list === "lines" ? `${elementTitle(of)} · ${lengthText(roadLength(of.one))}` : elementTitle(of);
}
