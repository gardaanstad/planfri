/**
 * The transit network as the page keeps it beside the renderer's own copy
 * (gl-map/transit/layer.ts draws it): for the pointer, to find what's drawn
 * under it, and for the live vehicles, to put them on their lines. Read
 * once a visit, when the page has a moment, from files the browser already
 * has.
 */
import type { TransitMode } from "../lib/transit";
import { type Corridor, readConstruction, readCorridors, readSpeeds, readStations, type StationPoint, type Stretch } from "../lib/transit-network";
import { type SnapNetwork, snapCorridors } from "../lib/transit-snap";
import { modesIn, pillScale, pillThicknessAt, showsFrom, strandSpacing, strandWidth, type TransitView } from "./gl-map/transit/look";
import { pointOf, type View, worldAt, type XY } from "./map-view";

/** What a read gives, kept for the visit. */
const once = <T>(read: () => Promise<T>) => {
  let kept: Promise<T> | null = null;
  return () => (kept ??= read());
};
export const transitCorridors = once(readCorridors);
export const transitStations = once(readStations);
export const transitSpeeds = once(readSpeeds);
export const transitConstruction = once(readConstruction);

/** The corridors as vehicles are put on their lines (lib/transit-snap.ts), made once. */
export const transitSnapNetwork: () => Promise<SnapNetwork> = once(async () => {
  const corridors = await transitCorridors();
  // In a task of its own.
  await new Promise((resolve) => setTimeout(resolve));
  return snapCorridors(corridors);
});

/** How far a line passes from a place, on the world, if it's nearer than `within`; else `within`. */
function passes(points: readonly number[], x: number, y: number, within: number) {
  let nearest = within * within;
  for (let i = 2; i < points.length; i += 2) {
    const [ax, ay] = [points[i - 2] - x, points[i - 1] - y];
    const [bx, by] = [points[i] - x, points[i + 1] - y];
    if ((ax > within && bx > within) || (ax < -within && bx < -within) || (ay > within && by > within) || (ay < -within && by < -within)) continue;
    const [dx, dy] = [bx - ax, by - ay];
    const length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length)) : 0;
    nearest = Math.min(nearest, (ax + t * dx) ** 2 + (ay + t * dy) ** 2);
  }
  return Math.sqrt(nearest);
}

/** What shows of the layer, for what's under the pointer. */
export type Showing = { view: TransitView; hidden: readonly TransitMode[] };
/** Each mode as it's drawn at a zoom, worked out once for all there is to look through; null for one that isn't. */
function modesAt(zoom: number, { view, hidden }: Showing) {
  const at = (mode: TransitMode) =>
    zoom < showsFrom[mode] || !modesIn(view).includes(mode) || hidden.includes(mode)
      ? null
      : { width: strandWidth(view, mode, zoom), spacing: strandSpacing(view, mode, zoom), thick: pillThicknessAt(mode, zoom) };
  return { rail: at("rail"), metro: at("metro"), tram: at("tram"), ferry: at("ferry"), cable: at("cable") };
}

/** The line under a point of the view: of those drawn, the nearest within `reach` pixels of its strands. */
export function lineUnder<Line extends { mode: TransitMode; points: readonly number[]; box: readonly number[]; strands?: unknown[] }>(
  lines: readonly Line[],
  at: XY,
  view: View,
  reach: number,
  showing: Showing,
): Line | null {
  const [x, y] = worldAt(view, at);
  const modes = modesAt(view.zoom, showing);
  let best: Line | null = null;
  let nearest = Infinity;
  for (const line of lines) {
    const mode = modes[line.mode];
    if (!mode) continue;
    // The network is all of Norway's, and what's under the pointer a corner of it.
    const { box } = line;
    const near = ((mode.width + ((line.strands?.length ?? 1) - 1) * mode.spacing) / 2 + reach) / view.scale;
    if (x < box[0] - near || y < box[1] - near || x > box[2] + near || y > box[3] + near) continue;
    const away = passes(line.points, x, y, near);
    if (away >= near || away >= nearest) continue;
    best = line;
    nearest = away;
  }
  return best;
}

/** The names on the map, by their stations' ids: how far from the station each lies, and half its size (the renderer says, "transit"). */
export type NamesShown = Map<number, [x: number, y: number, w: number, h: number]>;
export function namesShown(names: Float32Array): NamesShown {
  const shown: NamesShown = new Map();
  for (let i = 0; i < names.length; i += 5) shown.set(names[i], [names[i + 1], names[i + 2], names[i + 3], names[i + 4]]);
  return shown;
}

/** The station whose pill or name is under a point of the view, the nearest within `reach` pixels. */
export function stationUnder({ stations, names }: { stations: StationPoint[]; names: StationPoint[] }, shown: NamesShown, [x, y]: XY, view: View, reach: number, showing: Showing): StationPoint | null {
  let best: StationPoint | null = null;
  let nearest = Infinity;
  const nearer = (station: StationPoint, distance: number) => {
    if (distance > reach || distance >= nearest) return;
    best = station;
    nearest = distance;
  };
  const modes = modesAt(view.zoom, showing);
  for (const station of stations) {
    const mode = modes[station.mode];
    if (!mode || view.zoom < station.from) continue;
    const dx = x - (station.x * view.scale - view.left);
    const dy = y - (station.y * view.scale - view.top);
    // Farther than the longest pill reaches.
    if (Math.abs(dx) > 160 || Math.abs(dy) > 160) continue;
    const { spacing } = mode;
    const thick = (mode.thick * pillScale(station.rank)) / 2;
    const long = ((showing.view === "lines" ? station.strands - 1 : 0) * spacing) / 2 + thick;
    // Turned to lie along the pill.
    const turn = (station.bearing * Math.PI) / 180;
    const along = dx * Math.cos(turn) + dy * Math.sin(turn) - (showing.view === "lines" ? station.shift * spacing : 0);
    const off = dy * Math.cos(turn) - dx * Math.sin(turn);
    nearer(station, Math.hypot(Math.max(0, Math.abs(along) - long), Math.max(0, Math.abs(off) - thick)));
  }
  for (const name of names) {
    const box = shown.get(name.id);
    if (!box) continue;
    const dx = Math.abs(x - (name.x * view.scale - view.left) - box[0]) - box[2];
    const dy = Math.abs(y - (name.y * view.scale - view.top) - box[1]) - box[3];
    // On the name itself: beside it, what's there goes first.
    if (dx <= 0 && dy <= 0) nearer(name, 0);
  }
  return best;
}

/** A railway being built, as `matchConstruction` compares it with the projects. */
export const constructionFeature = ({ line, points }: Stretch) => ({
  properties: { c: line ?? -1 },
  geometry: {
    coordinates: Array.from({ length: points.length / 2 }, (_, i): [number, number] => {
      const [lat, lng] = pointOf([points[i * 2], points[i * 2 + 1]]);
      return [lng, lat];
    }),
  },
});

export type { Corridor, StationPoint, Stretch };
