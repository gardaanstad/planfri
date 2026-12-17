/**
 * The transit layer's network as the map's own renderer draws it
 * (gl-map/transit.ts): its corridors read once a visit from edges.json
 * (as transit-pack.ts packs them), each corridor's strands in their places
 * and colours; and how it shows, from what the transit layer marks (the
 * lines brought out, as the network's index lists the corridors showing
 * each, a bit a slot).
 */
import { speedColor, transitFiles, type TransitMode } from "../lib/transit";
import type { TransitTone } from "../lib/transit-look";
import { readPacked } from "../lib/transit-pack";
import { type SnapNetwork, snapNetwork } from "../lib/transit-snap";
import type { TransitEdge, TransitLook } from "./gl-map/transit";
import { worldOf } from "./map-view";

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
    .then((features) => snapNetwork(features as Parameters<typeof snapNetwork>[0]))
    .catch((error: unknown) => {
      snapping = null;
      throw error;
    });
  return snapping;
}

/**
 * How the network shows: in the base map's tone, stepped back while
 * projects share the map, the lines to bring out lit in the corridors that
 * show them (by the network's index), the rest faded; or hidden.
 */
export function transitLook(options: {
  tone: TransitTone;
  shown: boolean;
  quiet: boolean;
  highlight: readonly string[] | null | undefined;
  /** For each line, the corridors showing it and their slots as bits (transit-state.ts's index). */
  lines: Map<string, Map<number, number>> | null;
}): TransitLook {
  const lit = new Map<number, number>();
  for (const line of options.highlight ?? [])
    for (const [id, bits] of options.lines?.get(line) ?? []) lit.set(id, (lit.get(id) ?? 0) | bits);
  return { tone: options.tone, shown: options.shown, quiet: options.quiet, dimmed: lit.size > 0, lit: [...lit] };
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
  /** Its limit (km/t; 0 unknown). */
  speed: number;
  /** Its corridor's entry in sections.json, where it runs. */
  section: number | null;
  /** A railway being built: its place in construction.json, and its name. */
  line: number | null;
  name?: string;
  /** Long enough for a plate with its limit. */
  plate: boolean;
  /** construction.json's feature, for matching its project (lib/transit-construction.ts). */
  feature?: { properties: { c: number }; geometry: { coordinates: [number, number][] } };
};

type SpeedFeature = { properties: Record<string, string | number>; geometry: { type: string; coordinates: [number, number][] } };

let speedsRead: Promise<{ speeds: SpeedFeature[]; construction: SpeedFeature[] }> | null = null;
/** The speed view's stretches and the railways being built, read once; again after a failure. */
function speedFeatures() {
  speedsRead ??= Promise.all([
    readPacked<{ features: SpeedFeature[] }>(transitFiles.speeds),
    readPacked<{ features: SpeedFeature[] }>(transitFiles.construction),
  ])
    .then(([speeds, construction]) => ({ speeds: speeds.features, construction: construction.features }))
    .catch((error: unknown) => {
      speedsRead = null;
      throw error;
    });
  return speedsRead;
}

/** The speed view's corridors in a tone: each one line, in its limit's colour; those being built first. */
export async function speedCorridors(tone: TransitTone): Promise<SpeedCorridor[]> {
  const { speeds, construction } = await speedFeatures();
  let id = 0;
  const corridor = (feature: SpeedFeature, building: boolean): SpeedCorridor | null => {
    const { properties: p, geometry } = feature;
    if (geometry.type !== "LineString" || geometry.coordinates.length < 2) return null;
    const speed = Number(p.v) || 0;
    return {
      id: id++,
      mode: p.m as TransitMode,
      shift: 0,
      strands: [{ at: 0, color: speedColor(speed, tone) }],
      points: geometry.coordinates.flatMap(([lng, lat]) => worldOf([lat, lng])),
      ...(building && { building: true }),
      speed,
      section: typeof p.h === "number" ? p.h : null,
      line: building && typeof p.c === "number" ? p.c : null,
      ...(typeof p.n === "string" && { name: p.n }),
      plate: "t" in p,
      ...(building && { feature: feature as unknown as SpeedCorridor["feature"] }),
    };
  };
  return [...construction.flatMap((feature) => corridor(feature, true) ?? []), ...speeds.flatMap((feature) => corridor(feature, false) ?? [])];
}

/** A speed corridor as the renderer draws it. */
export const drawnSpeedEdge = (corridor: SpeedCorridor): TransitEdge => ({
  id: corridor.id,
  mode: corridor.mode,
  shift: 0,
  strands: corridor.strands,
  points: corridor.points,
  ...(corridor.building && { building: true }),
});
