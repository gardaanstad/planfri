/**
 * The railways' speed limits for the transit layer's speed view (see
 * transit.ts's `TransitSpeedProperties`), read off OpenStreetMap's tracks
 * onto the network's corridors: each corridor is drawn as one line, its
 * strands collapsed, coloured stretch by stretch by the limit there.
 *
 * Every few metres along a corridor, the tracks near it running its way
 * are found, and the fastest of the nearest few is the limit there: a
 * corridor runs between its tracks, both ways often tagged apart, and a
 * slow loop or crossover beside the main line shouldn't slow it. What's
 * read is then tidied as a map would want it: a gap with no limit tagged
 * (a bridge, a switch) takes its neighbours', and a stretch too short to
 * see (a crossover's 40 caught at a junction) gives way to the longer one
 * beside it, so the line changes colour where the limit really does.
 *
 * Pure and dependency-free; scripts/transit.ts fetches and writes.
 */
import { speedModes, type TransitMode, type TransitSpeedProperties } from "./transit";
import type { OsmTrack } from "./transit-build";

type XY = [number, number];
type Line = { type: "LineString"; coordinates: [number, number][] };
type EdgeFeature = { properties: Record<string, string | number>; geometry: Line | { type: string } };
export type SpeedFeature = { type: "Feature"; properties: TransitSpeedProperties; geometry: Line };

const earth = 6378137;
const rad = Math.PI / 180;
export const toXY = (lon: number, lat: number): XY => [
  earth * lon * rad,
  earth * Math.log(Math.tan(Math.PI / 4 + (lat * rad) / 2)),
];
/** True metres per mercator metre at `y`. */
export const scaleAt = (y: number) => 1 / Math.cosh(y / earth);
export const metres = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]) * scaleAt((a[1] + b[1]) / 2);

/** The tracks a mode's corridors take their limits from. */
const trackKinds: Record<string, Set<string>> = {
  rail: new Set(["rail", "narrow_gauge", "light_rail"]),
  metro: new Set(["subway", "light_rail"]),
  tram: new Set(["tram", "light_rail"]),
};
/** How far from a corridor its tracks may lie, in true metres: four tracks abreast, or a station's. */
const reach: Record<string, number> = { rail: 32, metro: 26, tram: 18 };
/** Tracks this much further out than the nearest still count: the other way's. */
const band = 9;
/** Read every so many metres along a corridor. */
const step = 20;
/** A stretch shorter than this gives way to its neighbours. */
const shortest: Record<string, number> = { rail: 260, metro: 120, tram: 90 };
/** A gap with no limit known, up to this long, takes its neighbours'. */
const bridged = 600;
/** Stretches labelled with their limit: at least this long. */
const labelled: Record<string, number> = { rail: 1500, metro: 450, tram: 350 };

/**
 * A track's limit in km/h: its `maxspeed`, or the faster of each way's;
 * miles converted, and none where it isn't a number ("signals").
 */
export function trackSpeed(tags: Record<string, string> | undefined): number {
  if (!tags) return 0;
  let best = 0;
  for (const key of ["maxspeed", "maxspeed:forward", "maxspeed:backward"]) {
    for (const part of (tags[key] ?? "").split(";")) {
      const match = /^\s*(\d+(?:\.\d+)?)\s*(mph|km\/h|kmh)?\s*$/i.exec(part);
      if (!match) continue;
      const value = Number(match[1]) * (match[2]?.toLowerCase() === "mph" ? 1.609 : 1);
      // Nothing on rails here runs faster; a typo would paint a line red.
      if (value > 0 && value <= 320) best = Math.max(best, Math.round(value / 5) * 5);
    }
  }
  return best;
}

type Segment = { a: XY; b: XY; speed: number; kind: string };
const cell = 400;
const cellKey = (i: number, j: number) => (i + 1048576) * 2097152 + (j + 1048576);

function trackIndex(tracks: OsmTrack[]) {
  const grid = new Map<number, Segment[]>();
  for (const track of tracks) {
    const kind = track.tags?.railway ?? "";
    const service = track.tags?.service;
    if (service === "yard" || service === "siding" || service === "spur") continue;
    const speed = trackSpeed(track.tags);
    const points = track.geometry.filter(Boolean).map(({ lat, lon }) => toXY(lon, lat));
    for (let k = 1; k < points.length; k++) {
      const segment: Segment = { a: points[k - 1], b: points[k], speed, kind };
      const [i0, i1] = [points[k - 1][0], points[k][0]].map((x) => Math.floor(x / cell)).sort((p, q) => p - q);
      const [j0, j1] = [points[k - 1][1], points[k][1]].map((y) => Math.floor(y / cell)).sort((p, q) => p - q);
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) {
          const key = cellKey(i, j);
          const list = grid.get(key);
          if (list) list.push(segment);
          else grid.set(key, [segment]);
        }
    }
  }
  return grid;
}

/** How far p lies from segment a–b, in mercator metres. */
export function away(p: XY, a: XY, b: XY) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** The limit at `p`, heading along `along` (a unit vector); 0 where none is known. */
function speedAt(grid: Map<number, Segment[]>, mode: string, p: XY, along: XY) {
  const scale = scaleAt(p[1]);
  const far = reach[mode] / scale;
  const kinds = trackKinds[mode];
  const found: [d: number, speed: number][] = [];
  const seen = new Set<Segment>();
  for (let i = Math.floor((p[0] - far) / cell); i <= Math.floor((p[0] + far) / cell); i++)
    for (let j = Math.floor((p[1] - far) / cell); j <= Math.floor((p[1] + far) / cell); j++)
      for (const segment of grid.get(cellKey(i, j)) ?? []) {
        if (seen.has(segment) || !kinds.has(segment.kind)) continue;
        seen.add(segment);
        const d = away(p, segment.a, segment.b);
        if (d > far) continue;
        // Running the corridor's way, either direction: not a track crossing it.
        const length = Math.hypot(segment.b[0] - segment.a[0], segment.b[1] - segment.a[1]);
        if (!length) continue;
        const cos = Math.abs(
          ((segment.b[0] - segment.a[0]) * along[0] + (segment.b[1] - segment.a[1]) * along[1]) / length,
        );
        if (cos < 0.82) continue;
        found.push([d * scale, segment.speed]);
      }
  if (!found.length) return 0;
  const nearest = Math.min(...found.map(([d]) => d));
  let best = 0;
  for (const [d, speed] of found) if (d <= nearest + band) best = Math.max(best, speed);
  // The nearest tracks untagged: a tagged one a little further out tells.
  if (!best)
    for (const [d, speed] of found) if (d <= nearest + band * 2.5) best = Math.max(best, speed);
  return best;
}

type Run = { from: number; to: number; speed: number };

/** Runs of one limit along a corridor, tidied (see the file's comment). */
export function tidyRuns(samples: { d: number; speed: number }[], mode: string): Run[] {
  let runs: Run[] = [];
  for (let k = 0; k < samples.length; k++) {
    const { d, speed } = samples[k];
    // A run reaches halfway to the next sample of another limit.
    const end = k + 1 < samples.length ? (d + samples[k + 1].d) / 2 : d;
    const last = runs[runs.length - 1];
    if (last && last.speed === speed) last.to = end;
    else runs.push({ from: last ? last.to : d, to: end, speed });
  }
  const merge = () => {
    const out: Run[] = [];
    for (const run of runs) {
      const last = out[out.length - 1];
      if (last && last.speed === run.speed) last.to = run.to;
      else out.push({ ...run });
    }
    runs = out;
  };
  // Gaps with no limit known take their neighbours', split between them.
  runs.forEach((run, k) => {
    if (run.speed || run.to - run.from > bridged) return;
    const before = runs[k - 1]?.speed ?? 0;
    const after = runs[k + 1]?.speed ?? 0;
    if (before && after && before !== after) {
      const middle = (run.from + run.to) / 2;
      runs[k - 1].to = middle;
      runs[k + 1].from = middle;
      run.from = run.to = middle;
    } else run.speed = before || after;
  });
  runs = runs.filter((run) => run.to > run.from);
  merge();
  // The shortest stretch gives way first, to the neighbour nearer its limit
  // (the longer, between equals), until none is too short to see.
  const least = shortest[mode] ?? 150;
  for (;;) {
    let k = -1;
    for (let i = 0; i < runs.length; i++)
      if (runs.length > 1 && runs[i].to - runs[i].from < least && (k < 0 || runs[i].to - runs[i].from < runs[k].to - runs[k].from))
        k = i;
    if (k < 0) break;
    const run = runs[k];
    const [before, after] = [runs[k - 1], runs[k + 1]];
    const closeness = (other: Run | undefined) =>
      !other ? Infinity : !run.speed || !other.speed ? 1000 : Math.abs(other.speed - run.speed);
    const into =
      closeness(before) < closeness(after) ||
      (closeness(before) === closeness(after) && before && after && before.to - before.from >= after.to - after.from)
        ? before
        : after;
    if (into === before) before.to = run.to;
    else after.from = run.from;
    runs.splice(k, 1);
    merge();
  }
  return runs;
}

/** The point `d` true metres along `path`. */
export function pointAt(path: XY[], along: number[], d: number): XY {
  let low = 1;
  let high = path.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (along[mid] < d) low = mid + 1;
    else high = mid;
  }
  const span = along[low] - along[low - 1];
  const t = span ? Math.max(0, Math.min(1, (d - along[low - 1]) / span)) : 0;
  return [path[low - 1][0] + (path[low][0] - path[low - 1][0]) * t, path[low - 1][1] + (path[low][1] - path[low - 1][1]) * t];
}

/** The part of `path` from `from` to `to` true metres along it. */
export function cut(path: XY[], along: number[], from: number, to: number): XY[] {
  const out: XY[] = [pointAt(path, along, from)];
  for (let i = 0; i < path.length; i++) if (along[i] > from && along[i] < to) out.push(path[i]);
  out.push(pointAt(path, along, to));
  return out;
}

export const fromXY = ([x, y]: XY): [number, number] => [
  Math.round((x / earth / rad) * 1e5) / 1e5,
  Math.round(((2 * Math.atan(Math.exp(y / earth)) - Math.PI / 2) / rad) * 1e5) / 1e5,
];

/**
 * The speed view's stretches, from the network's corridors (edges.json's
 * features) and OpenStreetMap's tracks. A corridor drawn in pieces (where
 * its bundle shifts) is read whole.
 */
export function buildSpeeds(edges: EdgeFeature[], tracks: OsmTrack[]) {
  const grid = trackIndex(tracks);
  // Corridors whole: their pieces follow one another in the file.
  const corridors: { mode: TransitMode; h?: number; path: XY[] }[] = [];
  for (const feature of edges) {
    const { m, h } = feature.properties;
    if (feature.properties.k !== "e" || !speedModes.includes(m as TransitMode)) continue;
    if (feature.geometry.type !== "LineString") continue;
    const path = (feature.geometry as Line).coordinates.map(([lon, lat]) => toXY(lon, lat));
    const last = corridors[corridors.length - 1];
    const joins =
      last &&
      last.mode === m &&
      h !== undefined &&
      last.h === h &&
      metres(last.path[last.path.length - 1], path[0]) < 0.5;
    if (joins) last.path.push(...path.slice(1));
    else corridors.push({ mode: m as TransitMode, h: typeof h === "number" ? h : undefined, path });
  }
  const features: SpeedFeature[] = [];
  const stats = { metres: 0, known: 0 };
  for (const { mode, h, path } of corridors) {
    const along = [0];
    for (let i = 1; i < path.length; i++) along.push(along[i - 1] + metres(path[i - 1], path[i]));
    const length = along[along.length - 1];
    if (length < 1) continue;
    // Samples every `step` metres, each heading along the corridor there.
    const samples: { d: number; speed: number }[] = [];
    const count = Math.max(1, Math.round(length / step));
    for (let k = 0; k <= count; k++) {
      const d = (length * k) / count;
      const p = pointAt(path, along, d);
      // The heading over a few metres either side, steadier than one segment's.
      const s = pointAt(path, along, Math.max(0, d - 15));
      const e = pointAt(path, along, Math.min(length, d + 15));
      const norm = Math.hypot(e[0] - s[0], e[1] - s[1]) || 1;
      samples.push({ d, speed: speedAt(grid, mode, p, [(e[0] - s[0]) / norm, (e[1] - s[1]) / norm]) });
    }
    for (const run of tidyRuns(samples, mode)) {
      const span = run.to - run.from;
      stats.metres += span;
      if (run.speed) stats.known += span;
      features.push({
        type: "Feature",
        properties: {
          m: mode,
          v: run.speed,
          ...(h !== undefined ? { h } : {}),
          ...(run.speed && span >= labelled[mode] ? { t: 1 as const } : {}),
        },
        geometry: { type: "LineString", coordinates: cut(path, along, run.from, run.to).map(fromXY) },
      });
    }
  }
  return {
    speeds: { type: "FeatureCollection" as const, features },
    report: `speeds: ${features.length} stretches, limits known on ${Math.round((stats.known / Math.max(1, stats.metres)) * 100)}% of ${Math.round(stats.metres / 1000)} km`,
  };
}
