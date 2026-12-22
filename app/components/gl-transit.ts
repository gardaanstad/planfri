/**
 * The transit layer's network as the map's own renderer draws it
 * (gl-map/transit.ts): its corridors read once a visit from edges.json
 * (as transit-pack.ts packs them), each corridor's strands in their places
 * and colours; and how it shows, from what the transit layer marks (the
 * lines brought out, as the network's index lists the corridors showing
 * each, a bit a slot).
 */
import { statuses } from "../lib/data";
import { speedColor, transitFiles, type TransitMode } from "../lib/transit";
import type { TransitTone } from "../lib/transit-look";
import { readPacked } from "../lib/transit-pack";
import { type SnapNetwork, snapNetwork } from "../lib/transit-snap";
import type { TransitEdge, TransitLook } from "./gl-map/transit";
import { distanceToPath, type View, worldAt, worldOf, type XY } from "./map-view";

type EdgeFeature = {
  id?: number;
  properties: Record<string, string | number>;
  geometry: { type: string; coordinates: unknown };
};

/** A corridor as the page keeps it: as the renderer draws it, and the lines on it and its entry in sections.json, for the pointer. */
export type TransitCorridor = TransitEdge & { lines: string[]; section: number | null };

/** A corridor's strands: each one's slot from the middle, the bundle's shift and its own, and its lines' colour. */
function edgeOf(feature: EdgeFeature): TransitCorridor | null {
  const { properties: p, geometry } = feature;
  if (p.k !== "e" || geometry.type !== "LineString" || feature.id === undefined) return null;
  const count = Number(p.n) || 1;
  const shift = Number(p.o ?? 0) || 0;
  const strands = Array.from({ length: count }, (_, slot) => ({
    at: slot - (count - 1) / 2 + shift + (Number(p[`d${slot}`] ?? 0) || 0),
    color: String(p[`c${slot}`] ?? "#888888"),
  }));
  const points = (geometry.coordinates as [number, number][]).flatMap(([lng, lat]) => worldOf([lat, lng]));
  const lines = [
    ...new Set(Array.from({ length: count }, (_, slot) => String(p[`l${slot}`] ?? "").split("|").filter(Boolean)).flat()),
  ];
  const section = typeof p.h === "number" ? p.h : null;
  return { id: feature.id, mode: p.m as TransitMode, shift, strands, points, ...(p.b ? { badges: String(p.b) } : {}), lines, section };
}

let edgesRead: Promise<EdgeFeature[]> | null = null;
/** edges.json's features, read once; again after a failure. */
const edgeFeatures = () =>
  (edgesRead ??= readPacked<{ features: EdgeFeature[] }>(transitFiles.edges)
    .then(({ features }) => features)
    .catch((error: unknown) => {
      edgesRead = null;
      throw error;
    }));

let corridors: Promise<TransitCorridor[]> | null = null;
/** The network's corridors, read once; again after a failure. */
export function transitCorridors() {
  corridors ??= edgeFeatures()
    .then((features) => features.flatMap((feature) => edgeOf(feature) ?? []))
    .catch((error: unknown) => {
      corridors = null;
      throw error;
    });
  return corridors;
}

let snapping: Promise<SnapNetwork> | null = null;
/** The corridors as vehicles are put on their lines (lib/transit-snap.ts), made once. */
export function transitSnapNetwork() {
  snapping ??= edgeFeatures()
    // In a task of its own: the network is being drawn in this one.
    .then((features) => new Promise<EdgeFeature[]>((resolve) => setTimeout(resolve, 0, features)))
    .then((features) => snapNetwork(features as Parameters<typeof snapNetwork>[0]))
    .catch((error: unknown) => {
      snapping = null;
      throw error;
    });
  return snapping;
}

/** How the network shows, the lines to bring out (`highlight`) lit in the corridors that show them, as the network's index lists them (`lines`: for each line, the corridors and their slots as bits). */
export function transitLook({
  highlight,
  lines,
  ...look
}: Pick<TransitLook, "tone" | "quiet" | "speeds"> & { highlight: readonly string[] | null; lines: Map<string, Map<number, number>> | undefined }): TransitLook {
  const lit = new Map<number, number>();
  for (const line of highlight ?? []) for (const [id, bits] of lines?.get(line) ?? []) lit.set(id, (lit.get(id) ?? 0) | bits);
  return { ...look, dimmed: lit.size > 0, lit: [...lit] };
}

/** Each corridor's extent on the world (zoom 0's pixels), by its points, worked out once. */
const extents = new WeakMap<readonly number[], [x0: number, y0: number, x1: number, y1: number]>();
/**
 * Whether any of a corridor may lie in a box on the world: asked before its
 * points are walked, as the network is all of Norway's and the view, or
 * what's under the pointer, a corner of it.
 */
export function mayLieIn({ points }: { points: readonly number[] }, x0: number, y0: number, x1: number, y1: number) {
  let extent = extents.get(points);
  if (!extent) {
    extent = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < points.length; i += 2) {
      extent[0] = Math.min(extent[0], points[i]);
      extent[1] = Math.min(extent[1], points[i + 1]);
      extent[2] = Math.max(extent[2], points[i]);
      extent[3] = Math.max(extent[3], points[i + 1]);
    }
    extents.set(points, extent);
  }
  return extent[0] <= x1 && extent[2] >= x0 && extent[1] <= y1 && extent[3] >= y0;
}

/**
 * The corridor under a point of the view: of those showing (from their
 * mode's zoom, `from`), the nearest within `reach` pixels of what's drawn
 * of it, `widthOf` wide.
 */
export function corridorUnder<Corridor extends { mode: TransitMode; points: readonly number[] }>(
  corridors: readonly Corridor[],
  at: XY,
  view: View,
  reach: number,
  from: Record<string, number>,
  widthOf: (corridor: Corridor) => number,
) {
  const [x, y] = worldAt(view, at);
  let best: { corridor: Corridor; distance: number } | null = null;
  for (const corridor of corridors) {
    if (view.zoom < from[corridor.mode]) continue;
    const half = widthOf(corridor) / 2 + reach;
    const near = half / view.scale;
    if (!mayLieIn(corridor, x - near, y - near, x + near, y + near)) continue;
    const { points } = corridor;
    const line = Array.from({ length: points.length / 2 }, (_, i): XY => [points[i * 2], points[i * 2 + 1]]);
    const distance = distanceToPath([x, y], line, false) * view.scale;
    if (distance <= half && (!best || distance < best.distance)) best = { corridor, distance };
  }
  return best?.corridor ?? null;
}

/** A corridor as the renderer draws it, without what only the page reads. */
export const drawnEdge = ({ id, mode, shift, strands, points, badges }: TransitCorridor): TransitEdge => ({
  id,
  mode,
  shift,
  strands,
  points,
  ...(badges && { badges }),
});

/** A stretch of the speed view (speeds.json), or a railway being built (construction.json), as the page keeps it. */
export type SpeedCorridor = TransitEdge & {
  /** Its limit (km/t; 0 unknown): on a railway being built, the one it's built for. */
  speed: number;
  /** Its corridor's entry in sections.json, where it runs. */
  section: number | null;
  /** A railway being built: its place in construction.json, and its name. */
  building?: boolean;
  line: number | null;
  name?: string;
  /** Long enough for a plate with its limit. */
  plate: boolean;
  /** construction.json's feature, for matching its project (lib/transit-construction.ts). */
  feature?: { properties: { c: number }; geometry: { coordinates: [number, number][] } };
};

type SpeedFeature = { properties: Record<string, string | number>; geometry: { type: string; coordinates: [number, number][] } };

const readFeatures = (file: string) => {
  let read: Promise<SpeedFeature[]> | null = null;
  return () =>
    (read ??= readPacked<{ features: SpeedFeature[] }>(file)
      .then(({ features }) => features)
      .catch((error: unknown) => {
        read = null;
        throw error;
      }));
};
/** The speed view's stretches, and the railways being built, each read once; again after a failure. */
const speedFeatures = readFeatures(transitFiles.speeds);
const constructionFeatures = readFeatures(transitFiles.construction);

function corridorOf(feature: SpeedFeature, id: number, color: string, building: boolean): SpeedCorridor | null {
  const { properties: p, geometry } = feature;
  if (geometry.type !== "LineString" || geometry.coordinates.length < 2) return null;
  return {
    id,
    mode: p.m as TransitMode,
    shift: 0,
    strands: [{ at: 0, color }],
    points: geometry.coordinates.flatMap(([lng, lat]) => worldOf([lat, lng])),
    ...(building && { building: true }),
    speed: Number(p.v) || 0,
    section: typeof p.h === "number" ? p.h : null,
    line: building && typeof p.c === "number" ? p.c : null,
    ...(typeof p.n === "string" && { name: p.n }),
    plate: "t" in p,
    ...(building && { feature: feature as unknown as SpeedCorridor["feature"] }),
  };
}

/** The speed view's corridors in a tone: each one line, in its limit's colour. */
export async function speedCorridors(tone: TransitTone): Promise<SpeedCorridor[]> {
  return (await speedFeatures()).flatMap((feature, id) => corridorOf(feature, id, speedColor(Number(feature.properties.v) || 0, tone), false) ?? []);
}

/**
 * The railways being built, in a tone: in the speed view in the colour of
 * the limit they're built for, else in Under bygging's, as their projects
 * are on the map.
 */
export async function buildingCorridors(tone: TransitTone, speeds: boolean): Promise<SpeedCorridor[]> {
  const color = (feature: SpeedFeature) =>
    speeds ? speedColor(Number(feature.properties.v) || 0, tone) : statuses.construction.color;
  return (await constructionFeatures()).flatMap((feature, id) => corridorOf(feature, id, color(feature), true) ?? []);
}

/** A corridor of the speed view, or a railway being built, as the renderer draws it. */
export const drawnSpeedEdge = (corridor: SpeedCorridor): TransitEdge => ({
  id: corridor.id,
  mode: corridor.mode,
  shift: 0,
  strands: corridor.strands,
  points: corridor.points,
});
