/**
 * A project's drawn roads (map-drawing/model.ts) as the map's streets are read
 * (`StreetLine`), to join them in their tiles (street-store.ts): what
 * OpenStreetMap would tag such a road, its strips as they're drawn. Pure.
 */
import type { Status } from "../data";
import type { Tags } from "../osm-lanes";
import { type DrawnRoad, isFastRoad, isPaved, isRing, oneWayOf } from "./model";
import { type Lane, laneOffsets } from "../street";
import { type StreetLine, extentOf } from "../street-geometry";
import { groundLine } from "../street-line";

/** Where a road's line runs, from its strips' left edge: down the middle of its traffic, as OpenStreetMap draws one. */
export function lineWithin(lanes: readonly Lane[]) {
  const strips = laneOffsets(lanes, 0);
  const traffic = strips.filter(({ lane }) => lane.kind === "car" || lane.kind === "bus");
  const [first, last] = traffic.length ? [traffic[0], traffic[traffic.length - 1]] : [strips[0], strips[strips.length - 1]];
  return (first.from + last.to) / 2;
}
/** A road's edges, in metres to the right of its line. */
export function edgesOf(lanes: readonly Lane[], centre = lineWithin(lanes)): [left: number, right: number] {
  const strips = laneOffsets(lanes, centre);
  return [strips[0].from, strips[strips.length - 1].to];
}

const laid = "laid-";
/** Whether a road is a bit of a street laid out from its sections, joining those that are drawn (over-sections.ts), and what one's called. */
export const isLaid = ({ id }: Pick<DrawnRoad, "id">) => id.startsWith(laid);
export const laidId = (name: string) => `${laid}${name}`;

const highways = { motorway: "motorway", main: "primary", street: "tertiary", access: "service", path: "footway" } as const;

/** How a section's strips lie along its line, where a street is one laid out from its sections: from their left edge to the line, and where the edges of them all lie at an end where it goes on in another section's (street-joint.ts). */
export type LaidStrips = { centre: number; start?: readonly number[]; end?: readonly number[]; /** How far aside each edge goes on as it comes to that end, for both sections to be one curve there, and the most any of either's does (`Meeting`). */ leans?: Partial<Record<"start" | "end", { by: readonly number[]; aside: number }>> };

/** A drawn road as a street of a tile, by a number of its own there; none for one with nothing to draw. */
export function drawnLine(road: DrawnRoad, id: number, status?: Status, laid?: LaidStrips): StreetLine | undefined {
  const { line: latlng, lanes, level, tunnel, kind, ramp, name } = road;
  if (latlng.length < 2 || !lanes.length) return undefined;
  const line = groundLine(latlng);
  const centre = laid?.centre ?? lineWithin(lanes);
  const strips = laneOffsets(lanes, centre);
  const carriage = strips.filter(({ lane }) => isPaved(lane));
  const edges = carriage.length ? carriage : strips;
  const [way, ring, fast] = [oneWayOf(lanes), isRing(road), isFastRoad(road)];
  const walked = lanes.some((lane) => lane.kind === "walk");
  const cycled = lanes.some((lane) => lane.kind === "cycleway");
  const tags: Tags = {
    highway: kind === "path" && cycled ? "cycleway" : `${highways[kind]}${ramp && kind !== "path" ? "_link" : ""}`,
    ...(name && { name }),
    ...(way && { oneway: way === "forward" ? "yes" : "-1" }),
    ...(ring && { junction: "roundabout" }),
    ...(level > 0 && { bridge: "yes" }),
  };
  return {
    ...line,
    id,
    tags,
    latlng: [...latlng],
    extent: extentOf(line.points),
    lanes: [...lanes],
    centre,
    layer: tunnel ? -2 : Math.max(-2, Math.min(3, level)),
    ...(tunnel && { tunnel }),
    road: carriage.length > 0,
    minor: kind === "access",
    kerbs: [edges[0].from, edges[edges.length - 1].to],
    kerbed: walked,
    painted: Boolean(laid) || kind === "motorway" || kind === "main" || (kind === "street" && carriage.some(({ lane }) => lane.kind === "bus" || lane.kind === "cycle")),
    fast,
    // Grass along one that no one walks beside, as along the fast ones of today; a section says what's along it.
    ...((kind === "motorway" || kind === "main") && !ring && !walked && level <= 0 && !tunnel && !isLaid(road) && { green: true as const }),
    planned: status ?? "drawn",
    ...(laid && { laid }),
  };
}
