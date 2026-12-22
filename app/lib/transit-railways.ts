/**
 * The railways' names along the transit network (Dovrebanen, Follobanen):
 * read off OpenStreetMap's tracks onto the network's rail corridors, for
 * the map to name each line of track by, out where its trains' own codes
 * say little. Pure; scripts/transit.ts fetches and writes.
 */
import type { TransitRailways } from "./transit";
import type { OsmTrack } from "./transit-build";
import { away, metres, scaleAt, toXY } from "./transit-speeds";

type XY = [number, number];
type EdgeFeature = { id?: number; properties: Record<string, string | number>; geometry: { type: string; coordinates: unknown } };

/** Tracks are looked up by cells this wide, in mercator metres. */
const cell = 500;
const keyOf = (i: number, j: number) => i * 1_000_003 + j;
/** A corridor is a track's within this of it, in true metres. */
const reach = 60;
/** How often along a corridor its track is asked its name, and the shortest stretch that's named. */
const every = 200;
const shortest = 1500;

/** A railway's name as it's told to people: its own, not a tunnel's, a siding's or a Swedish line's. */
function railwayName(name: string | undefined) {
  if (!name) return null;
  if (name === "Østfoldbanen Østre linje") return "Østre linje";
  return /(banen|sbana)$/i.test(name) || name === "Romeriksporten" ? name : null;
}

/** Where each railway runs on the network: its name, and the points of the corridor it runs from and to. */
export function nameRailways(edges: EdgeFeature[], tracks: OsmTrack[]): TransitRailways {
  const grid = new Map<number, { a: XY; b: XY; name: string }[]>();
  for (const { tags, geometry } of tracks) {
    const name = tags?.railway === "rail" || tags?.railway === "narrow_gauge" ? railwayName(tags.name) : null;
    if (!name) continue;
    for (let k = 1; k < geometry.length; k++) {
      const [a, b] = [toXY(geometry[k - 1].lon, geometry[k - 1].lat), toXY(geometry[k].lon, geometry[k].lat)];
      const segment = { a, b, name };
      for (let i = Math.floor(Math.min(a[0], b[0]) / cell); i <= Math.floor(Math.max(a[0], b[0]) / cell); i++)
        for (let j = Math.floor(Math.min(a[1], b[1]) / cell); j <= Math.floor(Math.max(a[1], b[1]) / cell); j++) grid.set(keyOf(i, j), [...(grid.get(keyOf(i, j)) ?? []), segment]);
    }
  }
  const nameAt = (p: XY) => {
    let best: { name: string; d: number } | null = null;
    const far = reach / scaleAt(p[1]);
    for (let i = Math.floor((p[0] - far) / cell); i <= Math.floor((p[0] + far) / cell); i++)
      for (let j = Math.floor((p[1] - far) / cell); j <= Math.floor((p[1] + far) / cell); j++)
        for (const { a, b, name } of grid.get(keyOf(i, j)) ?? []) {
          const d = away(p, a, b);
          if (d <= far && (!best || d < best.d)) best = { name, d };
        }
    return best?.name ?? null;
  };
  const railways: TransitRailways = [];
  for (const { id, properties, geometry } of edges) {
    if (properties.m !== "rail" || geometry.type !== "LineString" || id === undefined) continue;
    const path = (geometry.coordinates as [number, number][]).map(([lon, lat]) => toXY(lon, lat));
    let run: { name: string; from: number; to: number; length: number } | null = null;
    const end = () => {
      if (run && run.length >= shortest) railways.push([run.name, id, run.from, run.to]);
      run = null;
    };
    let since = Infinity;
    for (let i = 1; i < path.length; i++) {
      const length = metres(path[i - 1], path[i]);
      since += length;
      const name: string | null = since >= every || !run ? nameAt([(path[i - 1][0] + path[i][0]) / 2, (path[i - 1][1] + path[i][1]) / 2]) : (run as { name: string }).name;
      if (since >= every) since = 0;
      // A stretch with no name takes the one before it, to its end or the next's.
      if (name && run && (run as { name: string }).name !== name) end();
      if (!run && name) run = { name, from: i - 1, to: i, length: 0 };
      if (run) {
        run.to = i;
        run.length += length;
      }
    }
    end();
  }
  return railways;
}
