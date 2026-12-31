/**
 * Builds the map's transit layer (see transit.ts) from Entur's timetables
 * and OpenStreetMap.
 *
 * Entur says which lines run today, the stops each serves and the way it
 * takes between them. OpenStreetMap gives the lines' own colours where
 * Entur only has an operator's (Ruter's metro lines are all orange there),
 * and its railway tracks and ferry routes redraw the stretches where a
 * timetable has only a straight line from one stop to the next: across land,
 * for a boat.
 *
 * A transit diagram draws a stretch of track once, with each line on it a
 * strand beside the others. Timetables don't say which lines share track:
 * each line's own route is a separate drawing, both directions often on
 * different tracks a few metres apart. So every route is laid down in turn,
 * most frequent first, its points snapping to the corridor already laid
 * where it runs close by and in the same direction, and the snapped points
 * settle midway between the tracks. A route that only comes close for a
 * short way (tracks crossing at a slant, a tunnel passing under a
 * station) keeps to itself there, and passes the station by; a branch
 * whose tracks run on beside the others' before turning off joins them
 * until it turns, and a station beside a junction sits on it. What's left
 * is a network of corridors and the lines on each. Lines of one colour
 * share a strand (the metro's, Ruter's red buses), and trains and trams
 * are all one colour (transit.ts's `oneLineModes`), so theirs draw as a
 * single line wherever they run together. The strands are ordered for the
 * network as a whole (transit-order.ts): lines
 * keep their places from corridor to corridor, branch off to their own
 * side, and cross only where they must, then once, where one branches off
 * if they can; two that must cross on through a node swap over in a short
 * X as they come in. Where a corridor splits, each branch carries its
 * strands on from where they ran in the wider one, then eases back to its
 * own middle, so a line peels off rather than jumps. A line running a
 * train or two a day where busier lines run anyway is left out there: it
 * would add a strand and nothing else.
 *
 * Pure and dependency-free; scripts/transit.ts fetches and writes.
 */
import { once } from "./once";
import {
  maxStrands,
  oneLineModes,
  stationLabel,
  textOn,
  type TransitIndex,
  type TransitNetworkIndexFile,
  type TransitLine,
  type TransitMode,
  transitModeColors,
  type TransitRoutes,
  type TransitSections,
} from "./transit";
import { countCrossings, orderStrands, swapTargets } from "./transit-order";

export type EnturStopPlace = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  /** What calls there: a railway station's bus stop is a place of its own. */
  transportMode?: string[] | null;
  parent?: { id: string; name: string } | null;
};
export type EnturPattern = {
  id: string;
  /** Departures on a weekday and a Saturday: the pattern's weight. */
  weekday?: { id: string }[];
  saturday?: { id: string }[];
  pointsOnLink: { points: string } | null;
  quays: {
    latitude?: number | null;
    longitude?: number | null;
    stopPlace: EnturStopPlace | null;
  }[];
};
export type EnturLine = {
  id: string;
  publicCode: string | null;
  name: string | null;
  transportMode: string;
  transportSubmode?: string | null;
  presentation: { colour: string | null; textColour: string | null } | null;
  journeyPatterns: EnturPattern[];
};
/** An OpenStreetMap route relation's tags and extent (`out tags bb`). */
export type OsmRoute = {
  id: number;
  tags?: Record<string, string>;
  bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number };
};
/** An OpenStreetMap railway track (`out body geom`). */
export type OsmTrack = {
  id: number;
  nodes: number[];
  geometry: { lat: number; lon: number }[];
  tags?: Record<string, string>;
};

type XY = [number, number];
type Feature = {
  type: "Feature";
  /** Its place in the file: the map keys hover and highlight state by it. */
  id?: number;
  properties: Record<string, string | number>;
  geometry:
    | { type: "LineString"; coordinates: [number, number][] }
    | { type: "Point"; coordinates: [number, number] };
};
type Network = { type: "FeatureCollection"; features: Feature[] };

/**
 * The network as the site serves it: its corridors and its marks (stations
 * and names) apart, one source each, and the index of which features show
 * each line and station (see transit-state.ts). Marks are served without
 * the lines they show (`l`) and a station without its own stop's id, which
 * the map doesn't read: the index has the lines.
 */
export function splitNetwork(network: Network) {
  const edges = network.features.filter((feature) => feature.properties.k === "e");
  const marks = network.features
    .filter((feature) => feature.properties.k !== "e")
    .map((feature) => {
      const properties = { ...feature.properties };
      delete properties.l;
      delete properties.id;
      return { ...feature, properties };
    });
  return {
    edges: { type: "FeatureCollection", features: edges } satisfies Network,
    marks: { type: "FeatureCollection", features: marks } satisfies Network,
    index: networkIndexOf(network.features),
  };
}

/** Which features show each line and station; ids only, no geometry. */
export function networkIndexOf(features: Feature[]): TransitNetworkIndexFile {
  const lines: Record<string, number[]> = {};
  const stations: Record<string, number[]> = {};
  const marks: number[] = [];
  const ids = (value: unknown) => String(value ?? "").split("|").filter(Boolean);
  features.forEach((feature, place) => {
    const id = feature.id ?? place;
    const properties = feature.properties;
    // A line's bits for this feature, gathered over its slots.
    const shown = new Map<string, number>();
    if (properties.k === "e")
      for (let slot = 0; slot < Number(properties.n); slot++)
        for (const line of ids(properties[`l${slot}`])) shown.set(line, (shown.get(line) ?? 0) | (1 << slot));
    else for (const line of ids(properties.l)) shown.set(line, 1);
    for (const [line, bits] of shown) (lines[line] ??= []).push(id, bits);
    // Marks' ids in runs: [first, last, first, last, …].
    if (properties.k !== "e")
      if (marks.length && marks[marks.length - 1] === id - 1) marks[marks.length - 1] = id;
      else marks.push(id, id);
    if (properties.k === "s") (stations[String(properties.p)] ??= []).push(id);
  });
  return { marks, lines, stations };
}

export type TransitBuild = {
  network: Network;
  index: TransitIndex;
  sections: TransitSections;
  routes: TransitRoutes;
  /** What happened, for the script to print. */
  report: string[];
};

// ---------------------------------------------------------------------------
// Web Mercator, in metres at the equator: what the map draws in. A mercator
// metre covers cos(latitude) true metres.

const earth = 6378137;
const rad = Math.PI / 180;
const toXY = (lat: number, lon: number): XY => [
  earth * lon * rad,
  earth * Math.log(Math.tan(Math.PI / 4 + (lat * rad) / 2)),
];
const toLatLon = ([x, y]: XY): [number, number] => [
  (2 * Math.atan(Math.exp(y / earth)) - Math.PI / 2) / rad,
  x / earth / rad,
];
/** True metres per mercator metre at `y`. */
const scaleAt = (y: number) => 1 / Math.cosh(y / earth);
const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** True metres between two points. */
const metres = (a: XY, b: XY) => dist(a, b) * scaleAt((a[1] + b[1]) / 2);

function pathMetres(path: XY[]) {
  let total = 0;
  for (let i = 1; i < path.length; i++) total += metres(path[i - 1], path[i]);
  return total;
}

/** Google's encoded polyline, precision 5, as Entur gives `pointsOnLink`. */
export function decodePolyline(encoded: string): XY[] {
  const points: XY[] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  const next = () => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    lat += next();
    lon += next();
    points.push(toXY(lat / 1e5, lon / 1e5));
  }
  return points;
}

/** Nearest point on segment a–b to p: the point and how far along (0–1). */
function project(p: XY, a: XY, b: XY): { point: XY; t: number; d: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length
    ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length))
    : 0;
  const point: XY = [a[0] + t * dx, a[1] + t * dy];
  return { point, t, d: dist(p, point) };
}

/** How far a point lies from a path, in true metres. */
function offPath(path: XY[], p: XY) {
  let best = Infinity;
  for (let i = 0; i < path.length - 1; i++) best = Math.min(best, project(p, path[i], path[i + 1]).d);
  return best * scaleAt(p[1]);
}

/** Which points Douglas–Peucker keeps, `tolerance` in true metres; `kept` points stay. */
function simplified(path: XY[], tolerance: number, kept?: boolean[]) {
  const keep = new Uint8Array(path.length);
  if (path.length < 3) return keep.fill(1);
  keep[0] = keep[path.length - 1] = 1;
  const stack: [number, number][] = [];
  // Kept points split the path first.
  let start = 0;
  for (let i = 1; i < path.length; i++)
    if (i === path.length - 1 || kept?.[i]) {
      keep[i] = 1;
      stack.push([start, i]);
      start = i;
    }
  while (stack.length) {
    const [first, last] = stack.pop()!;
    let worst = 0;
    let index = 0;
    for (let i = first + 1; i < last; i++) {
      const d = project(path[i], path[first], path[last]).d * scaleAt(path[i][1]);
      if (d > worst) {
        worst = d;
        index = i;
      }
    }
    if (worst > tolerance) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return keep;
}

/** Points no further apart than `step` true metres. */
function densify(path: XY[], step: number): XY[] {
  const out: XY[] = [path[0]];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const parts = Math.ceil(metres(a, b) / step);
    for (let j = 1; j <= parts; j++)
      out.push([a[0] + ((b[0] - a[0]) * j) / parts, a[1] + ((b[1] - a[1]) * j) / parts]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Norway, roughly: its land border, with the sea around it. Stretches with
// both ends abroad are left out (Swedish and Danish trains Entur lists).

const norway: [number, number][] = [
  [57.6, 3.5], [57.7, 9.3], [58.4, 10.7], [58.86, 10.9], [59.03, 11.42], [59.1, 11.6], [59.48, 11.82],
  [59.9, 12.4], [60.5, 12.62], [61.0, 12.75], [61.35, 12.9], [61.75, 12.3],
  [62.25, 12.3], [62.7, 12.1], [63.3, 12.12], [63.95, 13.95], [64.6, 14.15],
  [65.1, 14.45], [65.8, 14.6], [66.15, 15.1], [66.65, 15.65], [67.1, 16.2],
  [67.55, 16.45], [68.1, 17.95], [68.42, 18.15], [68.55, 19.95], [69.06, 20.6],
  [68.85, 21.75], [68.6, 22.45], [68.5, 23.6], [68.75, 24.9], [69.05, 25.75],
  [69.6, 25.95], [69.95, 27.05], [69.92, 28.45], [69.75, 29.15], [69.65, 29.6],
  [69.78, 30.85], [70.2, 31.5], [71.6, 31.5], [71.6, 3.5],
];
export function inNorway(lat: number, lon: number) {
  let inside = false;
  for (let i = 0, j = norway.length - 1; i < norway.length; j = i++) {
    const [yi, xi] = norway[i];
    const [yj, xj] = norway[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi)
      inside = !inside;
  }
  return inside;
}

// ---------------------------------------------------------------------------
// Lines: mode and colour.

const modeOf: Record<string, TransitMode> = {
  rail: "rail",
  metro: "metro",
  tram: "tram",
  water: "ferry",
  funicular: "cable",
  cableway: "cable",
};
const osmModes: Record<string, TransitMode> = {
  train: "rail",
  subway: "metro",
  tram: "tram",
  light_rail: "tram",
  funicular: "cable",
  aerialway: "cable",
};
const normalRef = (ref: string) => ref.toUpperCase().replace(/[\s-]+/g, "");
const hex = (value: string | null | undefined) => {
  const match = value?.trim().match(/^#?([0-9a-f]{6})$/i);
  return match ? `#${match[1].toLowerCase()}` : null;
};
const rgb = (color: string) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
const colorDistance = (a: string, b: string) => {
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  // Weighted for the eye, roughly ("redmean").
  const r = (r1 + r2) / 2;
  return Math.sqrt(
    (2 + r / 256) * (r1 - r2) ** 2 + 4 * (g1 - g2) ** 2 + (2 + (255 - r) / 256) * (b1 - b2) ** 2,
  );
};
// Colours this close draw as one: Vy's reds, say.
const sameColor = 90;

type Line = {
  id: string;
  code: string;
  name: string;
  mode: TransitMode;
  /** Light rail (Bybanen): trams, with stations like a metro's. */
  light: boolean;
  color: string;
  weight: number;
  /** Hops between neighbouring stops, by `a|b` with a < b. */
  hops: Map<string, Hop>;
};
type Hop = {
  a: string;
  b: string;
  weight: number;
  /** Departures on the weekday alone, both ways. */
  trips: number;
  path: XY[];
  pathWeight: number;
};
type Stop = {
  id: string;
  name: string;
  /** The multimodal station it's part of, if any: departures read that. */
  parent: string | null;
  parentName: string | null;
  at: XY;
};

/** OpenStreetMap's colour for a line: same mode and code, and nearby. */
function osmColor(line: EnturLine, mode: TransitMode, area: Box, routes: OsmRoute[]) {
  if (!line.publicCode) return null;
  const code = normalRef(line.publicCode);
  const votes = new Map<string, number>();
  for (const route of routes) {
    const tags = route.tags ?? {};
    const color = hex(tags.colour);
    if (!color || osmModes[tags.route] !== mode || !route.bounds) continue;
    const refs = (tags.ref ?? "").split(";").map(normalRef);
    if (!refs.includes(code)) continue;
    const { minlat, minlon, maxlat, maxlon } = route.bounds;
    if (!overlaps(area, toBox([toXY(minlat, minlon), toXY(maxlat, maxlon)]), 20000)) continue;
    votes.set(color, (votes.get(color) ?? 0) + 1);
  }
  return [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

type Box = [number, number, number, number];
function toBox(points: XY[]): Box {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  }
  return box;
}
function overlaps(a: Box, b: Box, margin: number) {
  const m = margin / scaleAt((a[1] + a[3]) / 2);
  return a[0] - m <= b[2] && b[0] - m <= a[2] && a[1] - m <= b[3] && b[1] - m <= a[3];
}

// ---------------------------------------------------------------------------
// Hops: each journey pattern cut at its stops.

/**
 * Where each stop lies along the path: the nearest point to it after the
 * last stop's, so a route passing a place twice finds the right pass.
 * Null when a stop lies far off the path: the drawing is wrong.
 */
function locate(path: XY[], stops: XY[]) {
  const found: { seg: number; point: XY }[] = [];
  let seg = 0;
  let along = 0;
  for (const stop of stops) {
    let best: { seg: number; point: XY; d: number } | null = null;
    let bestAlong = 0;
    let run = along;
    for (let i = seg; i < path.length - 1; i++) {
      const { point, d } = project(stop, path[i], path[i + 1]);
      const metresOff = d * scaleAt(stop[1]);
      if (!best || metresOff < best.d) {
        best = { seg: i, point, d: metresOff };
        bestAlong = run;
      }
      run += metres(path[i], path[i + 1]);
      // Close enough, and well past it: a later pass is another visit.
      if (best.d < 400 && run - bestAlong > 4000) break;
    }
    if (!best || best.d > 1500) return null;
    found.push({ seg: best.seg, point: best.point });
    seg = best.seg;
    along = bestAlong;
  }
  return found;
}

/** Whether a train's trips are run by bus: from a bus stop, under the train's line. */
const byBus = ({ transportMode }: EnturLine, { quays }: EnturPattern) =>
  quays.some(({ stopPlace }) => stopPlace?.transportMode?.length && stopPlace.transportMode[0] === "bus" && transportMode !== "bus" && transportMode !== "water");

/**
 * A line's ways, each with its trips on the weekday and on both days read.
 * Buses in place of trains go by road, so they're left out; a line they run
 * all of those days (`closed`) has its trains' ways, as they go when they do.
 */
function patternsOf(line: EnturLine) {
  const counted = line.journeyPatterns.map((pattern) => ({ pattern, trips: pattern.weekday?.length ?? 0, weight: (pattern.weekday?.length ?? 0) + (pattern.saturday?.length ?? 0) }));
  const own = counted.filter(({ pattern }) => !byBus(line, pattern));
  const closed = own.length > 0 && own.every(({ weight }) => !weight) && counted.some(({ weight }) => weight);
  return { closed, patterns: closed ? own.map((one) => ({ ...one, weight: 1 })) : own.filter(({ weight }) => weight) };
}

function readHops(line: EnturLine, stops: Map<string, Stop>, report: string[]) {
  const hops = new Map<string, Hop>();
  const { patterns, closed } = patternsOf(line);
  if (closed) report.push(`${line.id} (${line.publicCode ?? ""}) runs by bus these days: drawn as its trains go`);
  for (const { pattern, trips, weight } of patterns) {
    const places = pattern.quays.flatMap((quay) => {
      const place = quay.stopPlace;
      if (!place) return [];
      return [{ place, at: toXY(quay.latitude ?? place.latitude, quay.longitude ?? place.longitude) }];
    });
    if (places.length < 2) continue;
    const path = pattern.pointsOnLink ? decodePolyline(pattern.pointsOnLink.points) : [];
    const along = path.length > 1 ? locate(path, places.map((p) => p.at)) : null;
    if (path.length > 1 && !along) report.push(`${line.id}: ${pattern.id} strays from its stops`);
    for (let k = 0; k < places.length - 1; k++) {
      const from = places[k];
      const to = places[k + 1];
      if (from.place.id === to.place.id) continue;
      let piece: XY[];
      if (along) {
        const start = along[k];
        const end = along[k + 1];
        piece = [start.point, ...path.slice(start.seg + 1, end.seg + 1), end.point];
      } else piece = [from.at, to.at];
      const [a, b] = [from.place.id, to.place.id].sort();
      const key = `${a}|${b}`;
      // Stored from a to b, whichever way this pattern ran.
      if (a !== from.place.id) piece.reverse();
      const hop = hops.get(key);
      if (!hop) hops.set(key, { a, b, weight, trips, path: piece, pathWeight: weight });
      else {
        hop.weight += weight;
        hop.trips += trips;
        // The most travelled drawing; the longer of equals has more detail.
        if (weight > hop.pathWeight || (weight === hop.pathWeight && piece.length > hop.path.length)) {
          hop.path = piece;
          hop.pathWeight = weight;
        }
      }
      for (const { place } of [from, to]) {
        let stop = stops.get(place.id);
        if (!stop) {
          stop = {
            id: place.id,
            name: place.name,
            parent: place.parent?.id ?? null,
            parentName: place.parent?.name ?? null,
            at: toXY(place.latitude, place.longitude),
          };
          stops.set(place.id, stop);
        }
      }
    }
  }
  // Rare variants (to the depot, a diversion) would draw as branches of
  // their own: a hop needs a tenth of the line's busiest.
  const busiest = Math.max(0, ...[...hops.values()].map((hop) => hop.weight));
  for (const [key, hop] of hops) {
    const a = stops.get(hop.a)!;
    const b = stops.get(hop.b)!;
    const [aLat, aLon] = toLatLon(a.at);
    const [bLat, bLon] = toLatLon(b.at);
    if (hop.weight < busiest * 0.1 || (!inNorway(aLat, aLon) && !inNorway(bLat, bLon)))
      hops.delete(key);
  }
  return hops;
}

/** A drawing that is just a straight line from stop to stop, over a distance. */
function isStraight(path: XY[]) {
  const length = pathMetres(path);
  if (path.length <= 3) return length > 600;
  if (length < 2500) return false;
  const chord = metres(path[0], path[path.length - 1]);
  // Track bends; a ruler doesn't.
  let worst = 0;
  for (const p of path) worst = Math.max(worst, project(p, path[0], path[path.length - 1]).d * scaleAt(p[1]));
  return worst < Math.max(15, chord * 0.003);
}

// ---------------------------------------------------------------------------
// Railway tracks from OpenStreetMap, to redraw straight stretches.

type TrackGraph = {
  at: XY[];
  next: number[][];
  grid: Map<number, number[]>;
};
const trackCell = 2000;
const cellKey = (i: number, j: number) => (i + 1048576) * 2097152 + (j + 1048576);

/**
 * The tracks as a graph of their nodes. Ways that only nearly meet (ferry
 * routes drawn to the same quay by different mappers) are joined where an
 * end lies within `join` true metres of another way.
 */
function trackGraph(tracks: OsmTrack[], join = 0): TrackGraph {
  const index = new Map<number, number>();
  const at: XY[] = [];
  const next: number[][] = [];
  const grid = new Map<number, number[]>();
  const node = (id: number, lat: number, lon: number) => {
    let i = index.get(id);
    if (i === undefined) {
      i = at.length;
      index.set(id, i);
      const p = toXY(lat, lon);
      at.push(p);
      next.push([]);
      const key = cellKey(Math.floor(p[0] / trackCell), Math.floor(p[1] / trackCell));
      const cell = grid.get(key);
      if (cell) cell.push(i);
      else grid.set(key, [i]);
    }
    return i;
  };
  for (const track of tracks) {
    const service = track.tags?.service;
    // Sidings and yards make shortcuts through stations.
    if (service === "yard" || service === "siding" || service === "spur") continue;
    for (let k = 0; k < track.nodes.length; k++) {
      const g = track.geometry[k];
      if (!g) continue;
      const i = node(track.nodes[k], g.lat, g.lon);
      if (k > 0) {
        const j = index.get(track.nodes[k - 1]);
        if (j === undefined) continue;
        next[i].push(j);
        next[j].push(i);
      }
    }
  }
  const graph = { at, next, grid };
  if (join > 0)
    for (const track of tracks) {
      const own = new Set(track.nodes.map((id) => index.get(id)));
      for (const end of [track.nodes[0], track.nodes[track.nodes.length - 1]]) {
        const i = index.get(end);
        if (i === undefined || next[i].length > 1) continue;
        const j = nearestTrack(graph, at[i], join, (n) => !own.has(n));
        if (j >= 0 && !next[i].includes(j)) {
          next[i].push(j);
          next[j].push(i);
        }
      }
    }
  return graph;
}

function nearestTrack(graph: TrackGraph, p: XY, within: number, accept?: (n: number) => boolean) {
  const reach = within / scaleAt(p[1]);
  const span = Math.ceil(reach / trackCell);
  const ci = Math.floor(p[0] / trackCell);
  const cj = Math.floor(p[1] / trackCell);
  let best = -1;
  let bestD = reach;
  for (let i = ci - span; i <= ci + span; i++)
    for (let j = cj - span; j <= cj + span; j++)
      for (const n of graph.grid.get(cellKey(i, j)) ?? []) {
        if (accept && !accept(n)) continue;
        const d = dist(graph.at[n], p);
        if (d < bestD) {
          bestD = d;
          best = n;
        }
      }
  return best;
}

/**
 * A* from one node to another: `step` gives each neighbour and what going
 * there costs, `guess` a lower bound on what's left. Null past `limit`.
 */
function shortest(
  from: number,
  to: number,
  step: (n: number) => Iterable<[number, number]>,
  guess: (n: number) => number,
  limit = Infinity,
): number[] | null {
  const cost = new Map<number, number>([[from, 0]]);
  const back = new Map<number, number>();
  const heap: [number, number][] = [[guess(from), from]];
  const push = (item: [number, number]) => {
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent][0] <= heap[i][0]) break;
      [heap[parent], heap[i]] = [heap[i], heap[parent]];
      i = parent;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  while (heap.length) {
    const [estimate, n] = pop();
    if (n === to) {
      const path = [n];
      let k = n;
      while (back.has(k)) {
        k = back.get(k)!;
        path.push(k);
      }
      return path.reverse();
    }
    const base = cost.get(n)!;
    if (estimate > limit) return null;
    if (estimate - guess(n) > base + 1e-9) continue;
    for (const [m, c] of step(n)) {
      const total = base + c;
      if (total < (cost.get(m) ?? Infinity)) {
        cost.set(m, total);
        back.set(m, n);
        push([total + guess(m), m]);
      }
    }
  }
  return null;
}

/**
 * The shortest way along the tracks from a to b, or null: tracks within
 * `within` true metres of each, at most `detour` times as long as the
 * straight line, give or take 2 km.
 */
function trackPath(graph: TrackGraph, a: XY, b: XY, within = 600, detour = 1.6): XY[] | null {
  const from = nearestTrack(graph, a, within);
  const to = nearestTrack(graph, b, within);
  if (from < 0 || to < 0 || from === to) return null;
  const path = shortest(
    from,
    to,
    (n) => graph.next[n].map((m) => [m, metres(graph.at[n], graph.at[m])] as [number, number]),
    (n) => metres(graph.at[n], graph.at[to]),
    metres(a, b) * detour + 2000,
  );
  return path && path.map((n) => graph.at[n]);
}

// ---------------------------------------------------------------------------
// Corridors: routes snapped together where they run side by side.

type Settings = {
  /** Routes closer than this, in true metres, run in one corridor. */
  reach: number;
  /** And at most this far apart in direction, in degrees. */
  angle: number;
  /**
   * A route beside a corridor for less than this, in true metres, only
   * touches it in passing: tracks crossing at a slant, or bending close
   * and away again. It keeps to itself there, and passes stations there
   * by. None on open water, where routes close by are one way.
   */
  touch: number;
};
/** How far out from a station its routes run straight to it, at most. */
const maxTrim: Record<TransitMode, number> = {
  rail: 450,
  metro: 120,
  tram: 45,
  ferry: 250,
  cable: 40,
};
const settings: Record<TransitMode, Settings> = {
  // A bundle of rail strands is about this wide on the ground at the
  // zooms it's read at: lines closer than that are one corridor anyway.
  rail: { reach: 100, angle: 35, touch: 700 },
  metro: { reach: 45, angle: 35, touch: 270 },
  tram: { reach: 25, angle: 35, touch: 100 },
  ferry: { reach: 200, angle: 30, touch: 0 },
  cable: { reach: 20, angle: 35, touch: 80 },
};

/**
 * A line's route laid from one station to the next it runs through, as a
 * piece of a hop. `section` names it for the corridors it's routed on:
 * the two stations (`X|Y`, in order) and the hop's two stops, the one on
 * X's side first (`A|B`), joined `X|Y|A|B`. Departures from A with B
 * next run it towards Y; a line passing stations without stopping runs a
 * hop longer than its section.
 */
type Laid = { path: XY[]; line: number; from: number; to: number; section: string };
const sectionKey = (x: string, y: string, a: string, b: string) =>
  x < y ? `${x}|${y}|${a}|${b}` : `${y}|${x}|${b}|${a}`;

class Corridors {
  x: number[] = [];
  y: number[] = [];
  /** Sums of snapped points, for their midpoint. */
  sx: number[] = [];
  sy: number[] = [];
  count: number[] = [];
  /** Direction, without sense: summed unit vectors of the doubled angle. */
  dx: number[] = [];
  dy: number[] = [];
  next: Set<number>[] = [];
  /** Lines on each edge, by `edgeKey`. */
  edges = new Map<number, Set<number>>();
  /** Once routed, the sections each edge's lines run it on, by line (see `Laid`). */
  served = new Map<number, Map<number, Set<string>>>();
  grid = new Map<number, number[]>();
  /** Stations: nodes that stay where they are and take routes from any side. */
  fixed = new Set<number>();
  stations = new Map<string, number>();
  /** Nodes laid apart from corridors they only touch, with those corridors' lines. */
  apart = new Map<number, Set<number>>();
  cell: number;
  constructor(readonly settings: Settings) {
    this.cell = settings.reach * 3;
  }
  edgeKey(a: number, b: number) {
    return a < b ? a * 4194304 + b : b * 4194304 + a;
  }
  add(p: XY, dir: XY) {
    const n = this.x.length;
    this.x.push(p[0]);
    this.y.push(p[1]);
    this.sx.push(p[0]);
    this.sy.push(p[1]);
    this.count.push(1);
    this.dx.push(dir[0]);
    this.dy.push(dir[1]);
    this.next.push(new Set());
    const key = cellKey(Math.floor(p[0] / this.cell), Math.floor(p[1] / this.cell));
    const cell = this.grid.get(key);
    if (cell) cell.push(n);
    else this.grid.set(key, [n]);
    return n;
  }
  /** The node for a station, at its anchor. */
  station(id: string, at: XY) {
    let n = this.stations.get(id);
    if (n === undefined) {
      n = this.add(at, [0, 0]);
      this.fixed.add(n);
      this.stations.set(id, n);
    }
    return n;
  }
  absorb(n: number, p: XY, dir: XY) {
    if (this.fixed.has(n)) return;
    this.sx[n] += p[0];
    this.sy[n] += p[1];
    this.count[n]++;
    this.x[n] = this.sx[n] / this.count[n];
    this.y[n] = this.sy[n] / this.count[n];
    // Doubled angles add up whichever way a route ran.
    const sign = this.dx[n] * dir[0] + this.dy[n] * dir[1] < 0 ? -1 : 1;
    this.dx[n] += sign * dir[0];
    this.dy[n] += sign * dir[1];
  }
  near(p: XY, reach: number) {
    const found: number[] = [];
    const span = Math.ceil(reach / this.cell) + 1;
    const ci = Math.floor(p[0] / this.cell);
    const cj = Math.floor(p[1] / this.cell);
    for (let i = ci - span; i <= ci + span; i++)
      for (let j = cj - span; j <= cj + span; j++)
        for (const n of this.grid.get(cellKey(i, j)) ?? [])
          if (Math.hypot(this.x[n] - p[0], this.y[n] - p[1]) < reach) found.push(n);
    return found;
  }
  link(a: number, b: number, line: number) {
    if (a === b) return;
    const key = this.edgeKey(a, b);
    let lines = this.edges.get(key);
    if (!lines) {
      lines = new Set();
      this.edges.set(key, lines);
      this.next[a].add(b);
      this.next[b].add(a);
    }
    lines.add(line);
  }
  unlink(a: number, b: number) {
    this.edges.delete(this.edgeKey(a, b));
    this.next[a].delete(b);
    this.next[b].delete(a);
  }
  lines(a: number, b: number) {
    return this.edges.get(this.edgeKey(a, b));
  }
  /** Adds sections to an edge's lines. */
  serve(key: number, sections: Map<number, Set<string>> | undefined) {
    if (!sections) return;
    let on = this.served.get(key);
    if (!on) this.served.set(key, (on = new Map()));
    for (const [line, keys] of sections) on.set(line, new Set([...(on.get(line) ?? []), ...keys]));
  }
  /** The lines on a node's edges. */
  linesAt(n: number) {
    return new Set([...this.next[n]].flatMap((m) => [...this.lines(n, m)!]));
  }
  /** Whether a line runs on edges of both nodes. */
  sharesLine(a: number, b: number) {
    const on = this.linesAt(a);
    return [...this.linesAt(b)].some((line) => on.has(line));
  }
  /** Whether `a` was laid apart from a corridor `b`'s lines run on. */
  keptApart(a: number, b: number) {
    const lines = this.apart.get(a);
    return !!lines && [...this.linesAt(b)].some((line) => lines.has(line));
  }

  /**
   * The corridors each of a route's points only touches in passing (see
   * `touch`), so keeps clear of: those within reach of a run of its points
   * shorter than `touch`, unless the run runs on into a station their
   * lines go to too. Kept clear of a little further on either side, and
   * as far as `lay` reaches once snapped.
   */
  touching(points: XY[], from: number, to: number) {
    const { reach, angle, touch } = this.settings;
    const avoid: Map<number, Set<number>>[] = points.map(() => new Map());
    if (!touch) return avoid;
    const minCos = Math.cos(2 * angle * rad);
    /** Corridor nodes beside each point, within `times` reach, running its way. */
    const beside = (i: number, times: number) => {
      const p = points[i];
      const a = points[i - 1];
      const b = points[i + 1];
      const heading = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const dir: XY = [Math.cos(2 * heading), Math.sin(2 * heading)];
      return this.near(p, (times * reach) / scaleAt(p[1])).filter((n) => {
        if (this.fixed.has(n) || !this.next[n].size) return false;
        const norm = Math.hypot(this.dx[n], this.dy[n]) || 1;
        return (this.dx[n] * dir[0] + this.dy[n] * dir[1]) / norm >= minCos;
      });
    };
    const last = points.length - 1;
    const close = points.map((_, i) => (i > 0 && i < last ? beside(i, 1) : []));
    const cumulative = cumulate(points);
    const total = cumulative[last];
    const atFrom = this.linesAt(from);
    const atTo = this.linesAt(to);
    for (let i = 1; i < last; i++) {
      if (!close[i].length) continue;
      // A run beside corridors, over gaps of a stride or two.
      let j = i;
      for (let k = i + 1; k < last && cumulative[k] - cumulative[j] <= reach * 1.5; k++)
        if (close[k].length) j = k;
      const start = i;
      i = j;
      if (cumulative[j] - cumulative[start] >= touch) continue;
      const touched = new Set(close.slice(start, j + 1).flatMap((nodes) => nodes.flatMap((n) => [...this.linesAt(n)])));
      // Running into a station beside lines that go there too is joining
      // them, however short.
      const ends = [
        ...(cumulative[start] < reach * 2 ? atFrom : []),
        ...(total - cumulative[j] < reach * 2 ? atTo : []),
      ];
      for (let k = Math.max(1, start - 3); k <= Math.min(last - 1, j + 3); k++)
        for (const n of beside(k, 1.5)) {
          const lines = this.linesAt(n);
          if ([...lines].some((line) => touched.has(line)) && !ends.some((line) => lines.has(line)))
            avoid[k].set(n, lines);
        }
    }
    return avoid;
  }

  /** A short way between two corridor points already laid, if any. */
  bridge(from: number, to: number, within: number): number[] | null {
    const back = new Map<number, number>([[from, -1]]);
    let frontier = [from];
    for (let depth = 0; depth < 5 && frontier.length; depth++) {
      const following: number[] = [];
      for (const n of frontier)
        for (const m of this.next[n]) {
          if (back.has(m)) continue;
          back.set(m, n);
          if (m === to) {
            const path = [m];
            let k = n;
            while (k !== -1) {
              path.push(k);
              k = back.get(k)!;
            }
            path.reverse();
            let length = 0;
            for (let i = 1; i < path.length; i++)
              length += Math.hypot(this.x[path[i]] - this.x[path[i - 1]], this.y[path[i]] - this.y[path[i - 1]]);
            return length <= within ? path : null;
          }
          following.push(m);
        }
      frontier = following;
    }
    return null;
  }

  /** Lays one route down from station to station, snapping to what's there. */
  lay(path: XY[], line: number, from: number, to: number, bypass: Set<number>) {
    const { reach, angle } = this.settings;
    const points = densify(path, reach / 2);
    const avoid = this.touching(points, from, to);
    const minCos = Math.cos(2 * angle * rad);
    const recent: number[] = [];
    let previous = -1;
    // Whether the last point snapped: it stays snapped a little further,
    // so a route running alongside at the edge of reach doesn't flicker.
    let snapped = false;
    let fresh = true;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const end = i === 0 ? from : i === points.length - 1 ? to : -1;
      const a = points[Math.max(0, i - 1)];
      const b = points[Math.min(points.length - 1, i + 1)];
      const heading = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const dir: XY = [Math.cos(2 * heading), Math.sin(2 * heading)];
      const scale = 1 / scaleAt(p[1]);
      const within = (snapped ? 1.5 : 1) * reach * scale;
      let best = end;
      let bestScore = end >= 0 ? -1 : Infinity;
      for (const n of end >= 0 ? [] : this.near(p, within)) {
        if (n !== previous && recent.includes(n)) continue;
        if (avoid[i].has(n)) continue;
        // Stations take routes from any side, but not one passing them by.
        if (bypass.has(n)) continue;
        if (!this.fixed.has(n)) {
          const norm = Math.hypot(this.dx[n], this.dy[n]) || 1;
          if ((this.dx[n] * dir[0] + this.dy[n] * dir[1]) / norm < minCos) continue;
        }
        const d = Math.hypot(this.x[n] - p[0], this.y[n] - p[1]);
        // Its own last point only while still beside it.
        if (n === previous && d > (reach / 4) * scale) continue;
        // Following a corridor, keep to it rather than hop to one beside it.
        const score = previous >= 0 && this.next[previous].has(n) ? d - reach * 0.4 * scale : d;
        if (score < bestScore) {
          bestScore = score;
          best = n;
        }
      }
      const joined = best >= 0;
      if (joined) this.absorb(best, p, dir);
      else best = this.add(p, dir);
      // Kept clear of a corridor here, it stays clear of it.
      if (avoid[i].size) {
        const apart = this.apart.get(best) ?? new Set();
        for (const lines of avoid[i].values()) for (const line of lines) apart.add(line);
        this.apart.set(best, apart);
      }
      if (best !== previous) {
        if (previous >= 0) {
          // Snapping onto a corridor further along than its next point:
          // follow the corridor there instead of cutting across.
          const way =
            joined && !fresh && !this.next[previous].has(best)
              ? this.bridge(previous, best, Math.hypot(this.x[best] - this.x[previous], this.y[best] - this.y[previous]) * 1.5 + reach * scale)
              : null;
          if (way) for (let k = 1; k < way.length; k++) this.link(way[k - 1], way[k], line);
          else this.link(previous, best, line);
        }
        previous = best;
        recent.push(best);
        if (recent.length > 8) recent.shift();
      }
      snapped = joined;
      fresh = !joined;
    }
  }

  /** Moves every edge of `from` to `to`, and drops `from`. */
  merge(from: number, to: number) {
    for (const m of [...this.next[from]]) {
      const lines = this.lines(from, m)!;
      this.unlink(from, m);
      if (m === to) continue;
      for (const line of lines) this.link(to, m, line);
    }
    if (!this.fixed.has(to)) {
      const total = this.count[to] + this.count[from];
      this.x[to] = (this.x[to] * this.count[to] + this.x[from] * this.count[from]) / total;
      this.y[to] = (this.y[to] * this.count[to] + this.y[from] * this.count[from]) / total;
      this.count[to] = total;
      const sign = this.dx[to] * this.dx[from] + this.dy[to] * this.dy[from] < 0 ? -1 : 1;
      this.dx[to] += sign * this.dx[from];
      this.dy[to] += sign * this.dy[from];
    }
    this.count[from] = 0;
    const apart = this.apart.get(from);
    if (apart) this.apart.set(to, new Set([...(this.apart.get(to) ?? []), ...apart]));
  }

  /**
   * Corridors laid side by side, where routes ran too far apart to snap
   * but close enough to read as one, become one: each node takes in those
   * beside it (across its direction, not along it), busiest first.
   */
  collapse() {
    const { reach, angle } = this.settings;
    const minCos = Math.cos(2 * angle * rad);
    const order = [...this.x.keys()]
      .filter((n) => this.next[n].size)
      .sort((a, b) => Number(this.fixed.has(b)) - Number(this.fixed.has(a)) || this.count[b] - this.count[a]);
    for (const n of order) {
      if (!this.count[n] || !this.next[n].size) continue;
      const scale = 1 / scaleAt(this.y[n]);
      const norm = Math.hypot(this.dx[n], this.dy[n]);
      // The corridor's own direction, undoubled.
      const heading = Math.atan2(this.dy[n], this.dx[n]) / 2;
      const along: XY = [Math.cos(heading), Math.sin(heading)];
      for (const m of this.near([this.x[n], this.y[n]], reach * 0.9 * scale)) {
        if (m === n || !this.count[m] || !this.next[m].size || this.fixed.has(m)) continue;
        if (this.next[n].has(m)) continue;
        const normM = Math.hypot(this.dx[m], this.dy[m]);
        if (norm && normM && (this.dx[n] * this.dx[m] + this.dy[n] * this.dy[m]) / (norm * normM) < minCos)
          continue;
        const gap = Math.hypot(this.x[m] - this.x[n], this.y[m] - this.y[n]);
        // Beside, not ahead: ahead is the same corridor going on.
        if (norm && gap > reach * 0.25 * scale) {
          const ahead = Math.abs((this.x[m] - this.x[n]) * along[0] + (this.y[m] - this.y[n]) * along[1]) / gap;
          if (ahead > 0.6) continue;
        }
        // Not the next but one along the same corridor either.
        if ([...this.next[n]].some((k) => this.next[k].has(m))) continue;
        // A station takes in only its own lines' corridors, not those
        // passing it by.
        if (this.settings.touch && this.fixed.has(n) && !this.sharesLine(n, m)) continue;
        if (this.keptApart(n, m) || this.keptApart(m, n)) continue;
        this.merge(m, n);
      }
    }
  }

  /**
   * Routes each hop afresh along the corridors as laid, from station to
   * station by the shortest way that keeps near its own drawing: while
   * laying, a route could land on either of two corridors side by side,
   * and its lines would scatter between them. Corridors no route takes go.
   */
  route(hops: Laid[]) {
    const { reach } = this.settings;
    const old = this.edges;
    this.edges = new Map();
    this.served = new Map();
    for (const key of old.keys()) this.edges.set(key, new Set());
    for (const hop of hops) {
      // The drawing, to keep near: its points by cell.
      const cell = (reach * 2) / scaleAt(hop.path[0][1]);
      const near = new Map<number, XY[]>();
      for (const p of densify(hop.path, reach / 2)) {
        const key = cellKey(Math.floor(p[0] / cell), Math.floor(p[1] / cell));
        near.set(key, [...(near.get(key) ?? []), p]);
      }
      const off = (x: number, y: number) => {
        const i = Math.floor(x / cell);
        const j = Math.floor(y / cell);
        let best = Infinity;
        for (let a = i - 1; a <= i + 1; a++)
          for (let b = j - 1; b <= j + 1; b++)
            for (const p of near.get(cellKey(a, b)) ?? []) best = Math.min(best, Math.hypot(p[0] - x, p[1] - y));
        return best * scaleAt(y);
      };
      const length = (a: number, b: number) =>
        Math.hypot(this.x[a] - this.x[b], this.y[a] - this.y[b]) * scaleAt(this.y[a]);
      const path = shortest(
        hop.from,
        hop.to,
        (n) =>
          [...this.next[n]].map((m) => {
            const away = off((this.x[n] + this.x[m]) / 2, (this.y[n] + this.y[m]) / 2);
            // Straying from the drawing costs dearly.
            return [m, length(n, m) * (away > reach * 1.5 ? 25 : 1)] as [number, number];
          }),
        (n) => length(n, hop.to),
      );
      if (!path) continue;
      for (let k = 1; k < path.length; k++) {
        const key = this.edgeKey(path[k - 1], path[k]);
        this.edges.get(key)!.add(hop.line);
        this.serve(key, new Map([[hop.line, new Set([hop.section])]]));
      }
    }
    for (const [key, lines] of this.edges)
      if (!lines.size) this.unlink(Math.floor(key / 4194304), key % 4194304);
  }

  /**
   * Branches zipped onto the corridor beside them as far as they run on
   * it: where a branch's next point lies a few metres off another corridor
   * leaving the junction at a narrow angle, it runs on that corridor to
   * there, and the junction moves on. Laying leaves a branch points of its
   * own where its tracks run beside the others' a while before turning
   * off, and drawn from those tracks, it would leave the bundle on the
   * wrong side and cross it.
   */
  zip() {
    const { reach } = this.settings;
    const minCos = Math.cos(35 * rad);
    const queue = [...this.next.keys()].filter((n) => this.next[n].size >= 3);
    for (let guard = 0; queue.length && guard < 200000; guard++) {
      const v = queue.pop()!;
      if (this.next[v].size < 3) continue;
      const scale = 1 / scaleAt(this.y[v]);
      zipping: for (const a of this.next[v])
        for (const b of this.next[v]) {
          if (a === b || this.fixed.has(a) || this.next[a].has(b)) continue;
          // a beside the way from v to b, short of b.
          const [ax, ay] = [this.x[a] - this.x[v], this.y[a] - this.y[v]];
          const [bx, by] = [this.x[b] - this.x[v], this.y[b] - this.y[v]];
          const la = Math.hypot(ax, ay);
          const lb = Math.hypot(bx, by);
          if (!la || !lb || (ax * bx + ay * by) / (la * lb) < minCos) continue;
          const t = (ax * bx + ay * by) / (lb * lb);
          if (t <= 0 || t >= 1 || Math.abs(ax * by - ay * bx) / lb > reach * 0.25 * scale) continue;
          if (this.keptApart(a, b) || this.keptApart(b, a)) continue;
          // v–b's lines run on through a, which moves onto their way.
          for (const line of this.lines(v, b)!) {
            this.link(v, a, line);
            this.link(a, b, line);
          }
          this.unlink(v, b);
          this.x[a] = this.x[v] + bx * t;
          this.y[a] = this.y[v] + by * t;
          queue.push(v, a);
          break zipping;
        }
    }
  }

  /** Little loops and spurs that snapping leaves. */
  tidy() {
    let changed = true;
    for (let round = 0; changed && round < 6; round++) {
      changed = false;
      for (const key of [...this.edges.keys()]) {
        const a = Math.floor(key / 4194304);
        const c = key % 4194304;
        const direct = this.lines(a, c);
        if (!direct) continue;
        const ac = Math.hypot(this.x[c] - this.x[a], this.y[c] - this.y[a]);
        for (const b of this.next[a]) {
          if (b === c || !this.next[c].has(b)) continue;
          const ab = Math.hypot(this.x[b] - this.x[a], this.y[b] - this.y[a]);
          const bc = Math.hypot(this.x[c] - this.x[b], this.y[c] - this.y[b]);
          // a–b–c is the same way as a–c, give or take.
          if (ab + bc > ac * 1.25 + this.settings.reach * 0.3 / scaleAt(this.y[a])) continue;
          const viaAB = this.lines(a, b)!;
          const viaBC = this.lines(b, c)!;
          const [keyAB, keyBC] = [this.edgeKey(a, b), this.edgeKey(b, c)];
          if (this.next[b].size === 2 && !this.fixed.has(b)) {
            // b is only a detour: its lines take the direct way.
            for (const line of [...viaAB, ...viaBC]) direct.add(line);
            this.serve(key, this.served.get(keyAB));
            this.serve(key, this.served.get(keyBC));
            this.unlink(a, b);
            this.unlink(b, c);
          } else {
            for (const line of direct) {
              viaAB.add(line);
              viaBC.add(line);
            }
            this.serve(keyAB, this.served.get(key));
            this.serve(keyBC, this.served.get(key));
            this.unlink(a, c);
          }
          changed = true;
          break;
        }
      }
    }
    // A station hanging off a junction beside it by a stub, its routes
    // turning there, sits on the junction instead: lines run through it.
    for (const n of this.fixed) {
      if (this.next[n].size !== 1) continue;
      const [m] = [...this.next[n]];
      if (this.fixed.has(m) || this.next[m].size < 3) continue;
      if (Math.hypot(this.x[m] - this.x[n], this.y[m] - this.y[n]) * scaleAt(this.y[n]) > this.settings.reach) continue;
      this.merge(m, n);
    }
    // Every route ends at a station, so a loose end is a stray spur.
    let loose = [...this.next.keys()].filter((n) => this.next[n].size === 1 && !this.fixed.has(n));
    while (loose.length) {
      const following: number[] = [];
      for (const n of loose) {
        const [m] = [...this.next[n]];
        if (m === undefined) continue;
        this.unlink(n, m);
        if (this.next[m].size === 1 && !this.fixed.has(m)) following.push(m);
      }
      loose = following;
    }
    // Midpoints wobble where few routes snapped; even them out.
    for (let round = 0; round < 3; round++) {
      const x = [...this.x];
      const y = [...this.y];
      for (let n = 0; n < this.x.length; n++) {
        if (this.next[n].size !== 2 || this.fixed.has(n)) continue;
        const [a, b] = [...this.next[n]];
        x[n] = this.x[n] * 0.5 + (this.x[a] + this.x[b]) * 0.25;
        y[n] = this.y[n] * 0.5 + (this.y[a] + this.y[b]) * 0.25;
      }
      this.x = x;
      this.y = y;
    }
  }

  /**
   * Runs of edges with the same lines, between junctions and ends: the
   * corridors as drawn.
   */
  chains() {
    const same = (a: Set<number>, b: Set<number>) =>
      a.size === b.size && [...a].every((line) => b.has(line));
    const breaks = (n: number) => {
      if (this.next[n].size !== 2) return true;
      const [a, b] = [...this.next[n]];
      return !same(this.lines(n, a)!, this.lines(n, b)!);
    };
    const done = new Set<number>();
    const chains: { nodes: number[]; lines: Set<number> }[] = [];
    const walk = (start: number, first: number) => {
      const nodes = [start, first];
      const lines = this.lines(start, first)!;
      done.add(this.edgeKey(start, first));
      let previous = start;
      let current = first;
      while (!breaks(current) && current !== start) {
        const following = [...this.next[current]].find((n) => n !== previous)!;
        done.add(this.edgeKey(current, following));
        nodes.push(following);
        previous = current;
        current = following;
      }
      chains.push({ nodes, lines });
    };
    for (let n = 0; n < this.x.length; n++) {
      if (!breaks(n)) continue;
      for (const m of this.next[n]) if (!done.has(this.edgeKey(n, m))) walk(n, m);
    }
    // Rings with no junction at all.
    for (const key of this.edges.keys()) {
      if (done.has(key)) continue;
      walk(Math.floor(key / 4194304), key % 4194304);
    }
    return chains;
  }
}

// ---------------------------------------------------------------------------

type Strand = { color: string; lines: number[] };
type Chain = {
  mode: TransitMode;
  path: XY[];
  /** Graph node ids at each end, unique across modes. */
  ends: [string, string];
  strands: Strand[];
  /** The sections its lines run it on, by line (see `Laid`). */
  sections: Map<number, Set<string>>;
};

/** Unit vector leaving a path's end into the path, measured over ~`span` metres. */
function heading(path: XY[], fromEnd: boolean, span = 60): XY {
  const points = fromEnd ? [...path].reverse() : path;
  const start = points[0];
  let target = points[points.length - 1];
  let run = 0;
  for (let i = 1; i < points.length; i++) {
    run += metres(points[i - 1], points[i]);
    target = points[i];
    if (run >= span) break;
  }
  const length = dist(start, target) || 1;
  return [(target[0] - start[0]) / length, (target[1] - start[1]) / length];
}

/** How far out a corridor's heading from a node is read, to tell which side of another it leaves on. */
const lookOut: Record<TransitMode, number> = {
  rail: 400,
  metro: 200,
  tram: 60,
  ferry: 300,
  cable: 30,
};

/** Where a corridor heads from each end, some way out, and from end to end: anticlockwise from east. */
function chainAngles(chain: Chain) {
  const cumulative = cumulate(chain.path);
  const length = cumulative[cumulative.length - 1];
  const first = chain.path[0];
  const last = chain.path[chain.path.length - 1];
  const angle = (from: XY, to: XY) => Math.atan2(to[1] - from[1], to[0] - from[0]);
  const reach = Math.min(lookOut[chain.mode], length);
  return {
    angles: [
      angle(first, pointAlong(chain.path, cumulative, reach)),
      angle(last, pointAlong(chain.path, cumulative, length - reach)),
    ] as [number, number],
    bearing: dist(first, last) > 1 ? angle(first, last) : angle(first, pointAlong(chain.path, cumulative, reach)),
    length,
  };
}

// ---------------------------------------------------------------------------

const modeOrder: TransitMode[] = ["ferry", "rail", "metro", "tram", "cable"];
const natural = once(() => new Intl.Collator("nb", { numeric: true }));
const round5 = (value: number) => Math.round(value * 1e5) / 1e5;
const lonLat = (p: XY): [number, number] => {
  const [lat, lon] = toLatLon(p);
  return [round5(lon), round5(lat)];
};

/** Fewer departures a day than this, both ways, makes a line rare. */
const minorDaily = 6;
/** Over how far a bundle eases from where a junction left it back to its middle. */
const rampLength: Record<TransitMode, number> = {
  rail: 900,
  metro: 350,
  tram: 160,
  ferry: 600,
  cable: 60,
};
/** Over how far strands that lay apart at a junction, or in another order, come in to their slots: short of the first station, if one's nearer. */
const swapLength: Record<TransitMode, number> = {
  rail: 220,
  metro: 170,
  tram: 45,
  ferry: 200,
  cable: 20,
};
/** Corridors shorter than this name their lines on no badge. */
const badgeLength: Record<TransitMode, number> = {
  rail: 900,
  metro: 450,
  tram: 300,
  ferry: Infinity,
  cable: Infinity,
};
/** Badges name this many lines at most, the busiest; "+2" says the rest. */
const badgeCodes = 5;

/** A station a section runs to: its name, and where it's drawn. */
type SectionEnd = { name: string; at: XY };

/**
 * How far apart, in screen pixels at the zoom a station shows from, the
 * stations around it are when it names itself at once. A map pixel at
 * zoom 0 is 78 271 m at 60° N.
 */
const lonely = 80;

type Placed = {
  stop: Stop;
  mode: TransitMode;
  at: XY;
  angle: number;
  n: number;
  rank: number;
  zoom: number;
  /** The chain the station sits on, and its point there. */
  chain: number;
  vertex: number;
  lines: Set<number>;
};

/**
 * One mode's corridors and stations, from the lines given: snapped,
 * merged, routed and cut into chains between junctions.
 */
function layMode(
  mode: TransitMode,
  indices: number[],
  lines: Line[],
  stops: Map<string, Stop>,
  colorRank: Map<string, number>,
): { chains: Chain[]; placed: Placed[]; ends: Map<string, SectionEnd> } {
  const { reach, touch } = settings[mode];
  const chains: Chain[] = [];
  const placed: Placed[] = [];
  const hops = indices
    .flatMap((index) => [...lines[index].hops.values()].map((hop) => ({ hop, index })))
    // Busy routes lay the corridors; the rest find them.
    .sort((a, b) => b.hop.weight - a.hop.weight || pathMetres(b.hop.path) - pathMetres(a.hop.path));
  const sectionEnds = new Map<string, SectionEnd>();
  if (!hops.length) return { chains, placed, ends: sectionEnds };
  // A station is one point, amid the platforms its routes stop at, and
  // its routes run straight to it from a little way out: a big station's
  // tracks fan out wide, and would draw as a tangle.
  // Stop places of one station (Oslo S has two) are one point.
  const group = (id: string) => stops.get(id)!.parent ?? id;
  const ends = new Map<string, XY[]>();
  const serving = new Map<string, Set<number>>();
  const weights = new Map<string, number>();
  const stopWeights = new Map<string, number>();
  // Each station's busiest stop place names it.
  const named = new Map<string, Stop>();
  for (const { hop, index } of hops)
    for (const [stop, point] of [
      [stops.get(hop.a)!, hop.path[0]],
      [stops.get(hop.b)!, hop.path[hop.path.length - 1]],
    ] as const) {
      const id = group(stop.id);
      ends.set(id, [...(ends.get(id) ?? []), point]);
      serving.set(id, (serving.get(id) ?? new Set()).add(index));
      weights.set(id, (weights.get(id) ?? 0) + hop.weight / 2);
      const own = (stopWeights.get(stop.id) ?? 0) + hop.weight / 2;
      stopWeights.set(stop.id, own);
      const best = named.get(id);
      if (!best || own > (stopWeights.get(best.id) ?? 0)) named.set(id, stop);
    }
  const corridors = new Corridors(settings[mode]);
  const anchors = new Map<string, { at: XY; radius: number; node: number }>();
  for (const [id, points] of ends) {
    const at: XY = [
      points.reduce((sum, p) => sum + p[0], 0) / points.length,
      points.reduce((sum, p) => sum + p[1], 0) / points.length,
    ];
    const spread = Math.max(...points.map((p) => metres(p, at)));
    anchors.set(id, {
      at,
      radius: Math.min(maxTrim[mode], Math.max(reach * 1.5, spread * 2 + reach)),
      node: corridors.station(id, at),
    });
  }
  // Stations by place, to find those a route runs through.
  const stationCell = reach * 4;
  const stationGrid = new Map<number, string[]>();
  for (const [id, { at }] of anchors) {
    const key = cellKey(Math.floor(at[0] / stationCell), Math.floor(at[1] / stationCell));
    stationGrid.set(key, [...(stationGrid.get(key) ?? []), id]);
  }
  const laid: Laid[] = [];
  // Each line's own way between stations, untrimmed: what corridors are
  // traced from once laid.
  const drawn = new Map<number, XY[][]>();
  // The ways of the lines stopping at each station.
  const stopping = new Map<string, XY[][]>();
  for (const { hop } of hops)
    for (const id of [group(hop.a), group(hop.b)]) stopping.set(id, [...(stopping.get(id) ?? []), hop.path]);
  // How far either side of the station.
  const beside = reach * 3;
  /**
   * Whether a line passing a station runs on its track: a little way
   * before or after it, it runs where a line stopping there does. Bryn's
   * local trains and the airport trains' tunnel under it cross there at
   * a slant, a few dozen metres apart and nowhere near each other either
   * side: those pass it by. On open water, any boat passing close does.
   */
  const throughStation = (id: string, path: XY[], cumulative: number[], k: number) =>
    !touch ||
    [-beside, beside].some((offset) => {
      const p = pointAlong(path, cumulative, cumulative[k] + offset);
      return stopping.get(id)!.some((way) => offPath(way, p) < reach);
    });
  for (const { hop, index } of hops) {
    const from = group(hop.a);
    const to = group(hop.b);
    if (from === to) continue;
    // A line passing a station without stopping still runs through it,
    // as on any transit map, where it runs on the station's track: its
    // stretch is cut there too.
    const path = densify(hop.path, reach / 2);
    const cumulative = cumulate(path);
    const passing = new Map<string, { k: number; d: number }>();
    path.forEach((p, k) => {
      const ci = Math.floor(p[0] / stationCell);
      const cj = Math.floor(p[1] / stationCell);
      for (let x = ci - 1; x <= ci + 1; x++)
        for (let y = cj - 1; y <= cj + 1; y++)
          for (const id of stationGrid.get(cellKey(x, y)) ?? []) {
            if (id === from || id === to) continue;
            const d = metres(p, anchors.get(id)!.at);
            // As far as laying snaps.
            if (d < reach * 1.5 && d < (passing.get(id)?.d ?? Infinity)) passing.set(id, { k, d });
          }
    });
    const through: { id: string; k: number }[] = [];
    // Stations it runs close by but not through, kept clear of.
    const bypass = new Set<number>();
    for (const [id, { k, d }] of passing) {
      if (!throughStation(id, path, cumulative, k)) bypass.add(anchors.get(id)!.node);
      else if (d < reach) through.push({ id, k });
    }
    const stations = [
      { id: from, k: 0 },
      ...through.sort((x, y) => x.k - y.k),
      { id: to, k: path.length - 1 },
    ];
    for (let s = 1; s < stations.length; s++) {
      const a = anchors.get(stations[s - 1].id)!;
      const b = anchors.get(stations[s].id)!;
      const piece = path.slice(stations[s - 1].k, stations[s].k + 1);
      if (a === b || piece.length < 2) continue;
      let i = 0;
      while (i < piece.length && metres(piece[i], a.at) < a.radius) i++;
      let j = piece.length - 1;
      while (j >= 0 && metres(piece[j], b.at) < b.radius) j--;
      const trimmed = i <= j ? [a.at, ...piece.slice(i, j + 1), b.at] : [a.at, b.at];
      corridors.lay(trimmed, index, a.node, b.node, bypass);
      drawn.set(index, [...(drawn.get(index) ?? []), piece]);
      laid.push({
        path: trimmed,
        line: index,
        from: a.node,
        to: b.node,
        // The hop runs from a to b, as its path does.
        section: sectionKey(stations[s - 1].id, stations[s].id, hop.a, hop.b),
      });
    }
  }
  corridors.collapse();
  corridors.tidy();
  corridors.route(laid);
  corridors.zip();
  corridors.tidy();
  // How far out each station draws its routes in, by node.
  const radii = new Map([...anchors.values()].map(({ node, radius }) => [node, radius]));
  // The corridors as runs of points, stations among them kept in place.
  const runs: Run[] = corridors.chains().map(({ nodes, lines: on }) => {
    const strands = new Map<string, number[]>();
    for (const index of [...on].sort((a, b) => lines[b].weight - lines[a].weight)) {
      const color = lines[index].color;
      strands.set(color, [...(strands.get(color) ?? []), index]);
    }
    let list = [...strands].map(([color, members]) => ({ color, lines: members }));
    if (list.length > maxStrands) {
      list.sort((a, b) => (colorRank.get(`${mode} ${a.color}`) ?? 0) - (colorRank.get(`${mode} ${b.color}`) ?? 0));
      const rest = list.slice(maxStrands - 1).flatMap((s) => s.lines);
      list = [...list.slice(0, maxStrands - 1), { color: list[maxStrands - 1].color, lines: rest }];
    }
    const radius = (n: number) => (corridors.fixed.has(n) ? (radii.get(n) ?? 0) : 0);
    const { points, fixed } = traceChain(nodes, [...on], corridors, drawn, mode, radius);
    const sections = new Map<number, Set<string>>();
    for (let k = 1; k < nodes.length; k++)
      for (const [line, keys] of corridors.served.get(corridors.edgeKey(nodes[k - 1], nodes[k])) ?? [])
        if (on.has(line)) sections.set(line, new Set([...(sections.get(line) ?? []), ...keys]));
    return {
      points,
      fixed,
      strands: list,
      ends: [`${mode}:${nodes[0]}`, `${mode}:${nodes[nodes.length - 1]}`],
      sections,
    };
  });
  curveJunctions(runs, mode);
  // Where each station landed: its chain and point on it.
  const stationAt = new Map<number, { chain: number; vertex: number }[]>();
  for (const run of runs) {
    const { points, fixed } = smoothRun(run.points, run.fixed, smoothing[mode].rounds);
    const keep = simplified(points, smoothing[mode].tolerance, fixed.map((n) => n !== null));
    const path: XY[] = [];
    points.forEach((point, k) => {
      if (!keep[k]) return;
      const station = fixed[k];
      if (station !== null)
        stationAt.set(station, [...(stationAt.get(station) ?? []), { chain: chains.length, vertex: path.length }]);
      path.push(point);
    });
    chains.push({ mode, path, ends: run.ends, strands: run.strands, sections: run.sections });
  }

  // Stations sit on their corridor, across its strands: the widest one
  // where several meet.
  for (const [id, anchor] of anchors) {
    const spots = stationAt.get(anchor.node);
    if (!spots) continue;
    const spot = spots.reduce((best, s) =>
      chains[s.chain].strands.length > chains[best.chain].strands.length ? s : best,
    );
    const chain = chains[spot.chain];
    const before = chain.path[Math.max(0, spot.vertex - 1)];
    const after = chain.path[Math.min(chain.path.length - 1, spot.vertex + 1)];
    // Bearing clockwise from north; mercator y points north.
    const angle = (Math.atan2(after[0] - before[0], after[1] - before[1]) / rad + 360) % 360;
    const stop = named.get(id)!;
    const weight = weights.get(id)!;
    const count = serving.get(id)!.size;
    let rank: number;
    let zoom: number;
    if (mode === "rail") {
      rank = count >= 4 || weight >= 300 ? 4 : count >= 2 || weight >= 80 ? 3 : weight >= 25 ? 2 : 1;
      zoom = [12, 11, 9, 7][rank - 1];
    } else if (mode === "metro") {
      rank = count >= 3 ? 4 : 3;
      zoom = rank === 4 ? 11 : 12;
    } else if (mode === "tram") {
      const light = [...serving.get(id)!].some((index) => lines[index].light);
      rank = count >= 3 || light ? 3 : 2;
      zoom = light ? 12 : rank === 3 ? 13 : 14;
    } else if (mode === "ferry") {
      rank = count >= 3 || weight >= 60 ? 3 : 2;
      zoom = rank === 3 ? 11 : 12;
    } else {
      rank = 2;
      zoom = 12;
    }
    placed.push({
      stop,
      mode,
      at: [corridors.x[anchor.node], corridors.y[anchor.node]],
      angle,
      n: chain.strands.length,
      rank,
      zoom,
      chain: spot.chain,
      vertex: spot.vertex,
      lines: serving.get(id)!,
    });
  }
  // The stations sections run between, where they're drawn.
  for (const [id, anchor] of anchors) {
    const stop = named.get(id)!;
    sectionEnds.set(id, {
      name: stationLabel(stop.parentName ?? stop.name),
      at: [corridors.x[anchor.node], corridors.y[anchor.node]],
    });
  }
  return { chains, placed, ends: sectionEnds };
}

/** A corridor before it's drawn: its points, the stations among them (by node), its strands. */
type Run = {
  points: XY[];
  fixed: (number | null)[];
  strands: Strand[];
  ends: [string, string];
  sections: Map<number, Set<string>>;
};
/** Corners cut this many times, then points this far off the curve dropped (true metres). */
const smoothing: Record<TransitMode, { rounds: number; tolerance: number }> = {
  rail: { rounds: 2, tolerance: 1.5 },
  metro: { rounds: 2, tolerance: 1 },
  tram: { rounds: 1, tolerance: 0.6 },
  ferry: { rounds: 1, tolerance: 15 },
  cable: { rounds: 1, tolerance: 1 },
};
/**
 * Corners cut, a quarter of the way to each neighbour, `rounds` times
 * (Chaikin): a smooth curve near the points. Stations and the ends stay
 * where they are, and the line runs straight through a station: its
 * neighbours are first set in line with it, so no corner is left there.
 */
function smoothRun(points: XY[], fixed: (number | null)[], rounds: number) {
  let path = points;
  let kept = fixed;
  for (let round = 0; round < rounds; round++) {
    path = path.map((p) => [p[0], p[1]] as XY);
    for (let i = 1; i < path.length - 1; i++) {
      if (kept[i] === null) continue;
      const [a, p, b] = [path[i - 1], path[i], path[i + 1]];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const t: XY = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      if (kept[i - 1] === null) {
        const d = Math.hypot(p[0] - a[0], p[1] - a[1]);
        path[i - 1] = [p[0] - t[0] * d, p[1] - t[1] * d];
      }
      if (kept[i + 1] === null) {
        const d = Math.hypot(b[0] - p[0], b[1] - p[1]);
        path[i + 1] = [p[0] + t[0] * d, p[1] + t[1] * d];
      }
    }
    const next: XY[] = [path[0]];
    const nextKept: (number | null)[] = [kept[0]];
    for (let i = 1; i < path.length - 1; i++) {
      if (kept[i] !== null) {
        next.push(path[i]);
        nextKept.push(kept[i]);
        continue;
      }
      const [a, p, b] = [path[i - 1], path[i], path[i + 1]];
      next.push([p[0] + (a[0] - p[0]) * 0.25, p[1] + (a[1] - p[1]) * 0.25]);
      next.push([p[0] + (b[0] - p[0]) * 0.25, p[1] + (b[1] - p[1]) * 0.25]);
      nextKept.push(null, null);
    }
    next.push(path[path.length - 1]);
    nextKept.push(kept[kept.length - 1]);
    path = next;
    kept = nextKept;
  }
  return { points: path, fixed: kept };
}

/**
 * A corridor drawn from the ways its lines actually run, not from the
 * points its routes were snapped to: between each two of its stations and
 * ends, the lines' own routes (Entur's drawings, mended along OSM's
 * tracks) are cut there and averaged. Each piece then eases onto the
 * shared point at either end over a short way (`settleLength`), so a
 * branch leaves its junction parallel to its own track and curves onto
 * it, and double track draws midway between its rails. Where no route can
 * be found for a piece, it keeps the snapped points.
 */
function traceChain(
  nodes: number[],
  on: number[],
  corridors: Corridors,
  drawn: Map<number, XY[][]>,
  mode: TransitMode,
  radius: (node: number) => number,
) {
  const at = (n: number): XY => [corridors.x[n], corridors.y[n]];
  const keys = nodes.flatMap((n, i) => (i === 0 || i === nodes.length - 1 || corridors.fixed.has(n) ? [i] : []));
  const points: XY[] = [];
  const fixed: (number | null)[] = [];
  for (let k = 1; k < keys.length; k++) {
    const [i, j] = [keys[k - 1], keys[k]];
    const a = at(nodes[i]);
    const b = at(nodes[j]);
    const near = settings[mode].reach * 2 + Math.max(radius(nodes[i]), radius(nodes[j]));
    const traced = traceSection(a, b, on, drawn, near, settleLength[mode]);
    tracing.sections++;
    if (traced) tracing.traced++;
    const section = traced ?? nodes.slice(i, j + 1).map(at);
    section.forEach((point, index) => {
      if (k > 1 && index === 0) return;
      points.push(point);
      const node = index === 0 ? nodes[i] : index === section.length - 1 ? nodes[j] : null;
      fixed.push(node !== null && corridors.fixed.has(node) ? node : null);
    });
  }
  return { points, fixed };
}

/** How many corridor pieces were traced from their lines' routes, for the report. */
const tracing = { sections: 0, traced: 0 };

/** Over how far a traced piece eases onto the points it shares at its ends. */
const settleLength: Record<TransitMode, number> = {
  rail: 350,
  metro: 160,
  tram: 45,
  ferry: 300,
  cable: 30,
};

/** Where a point falls along a path: how far along, and how far off it (true metres). */
function along(path: XY[], cumulative: number[], p: XY) {
  let best = { at: 0, off: Infinity };
  for (let i = 0; i < path.length - 1; i++) {
    const { t, d } = project(p, path[i], path[i + 1]);
    const off = d * scaleAt(p[1]);
    if (off < best.off) best = { at: cumulative[i] + t * (cumulative[i + 1] - cumulative[i]), off };
  }
  return best;
}

/** The point `d` metres along a path. */
function pointAlong(path: XY[], cumulative: number[], d: number): XY {
  let i = 1;
  while (i < path.length - 1 && cumulative[i] < d) i++;
  const span = cumulative[i] - cumulative[i - 1] || 1;
  const t = Math.min(1, Math.max(0, (d - cumulative[i - 1]) / span));
  return [path[i - 1][0] + (path[i][0] - path[i - 1][0]) * t, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * t];
}

function cumulate(path: XY[]) {
  const cumulative = [0];
  for (let i = 1; i < path.length; i++) cumulative.push(cumulative[i - 1] + metres(path[i - 1], path[i]));
  return cumulative;
}

/** The lines' own ways from a to b, averaged, and eased onto a and b; null if none is found. */
function traceSection(a: XY, b: XY, on: number[], drawn: Map<number, XY[][]>, near: number, settle: number) {
  const chord = metres(a, b);
  if (chord < 1) return [a, b];
  const box = toBox([a, b]);
  const ways: { path: XY[]; cumulative: number[]; from: number; to: number }[] = [];
  for (const line of on) {
    let best: (typeof ways)[number] | null = null;
    let bestOff = Infinity;
    for (const path of drawn.get(line) ?? []) {
      if (!overlaps(box, toBox(path), near)) continue;
      const cumulative = cumulate(path);
      const from = along(path, cumulative, a);
      if (from.off > near) continue;
      const to = along(path, cumulative, b);
      if (to.off > near || Math.abs(to.at - from.at) < chord * 0.5) continue;
      if (from.off + to.off < bestOff) {
        bestOff = from.off + to.off;
        best = { path, cumulative, from: from.at, to: to.at };
      }
    }
    if (best) ways.push(best);
  }
  if (!ways.length) return null;
  // Each way sampled at the same fractions of its length, then averaged.
  const length = Math.max(...ways.map((way) => Math.abs(way.to - way.from)));
  const count = Math.max(4, Math.min(3000, Math.ceil(length / 6)));
  const mean: XY[] = [];
  for (let k = 0; k <= count; k++) {
    let x = 0;
    let y = 0;
    for (const way of ways) {
      const p = pointAlong(way.path, way.cumulative, way.from + ((way.to - way.from) * k) / count);
      x += p[0];
      y += p[1];
    }
    mean.push([x / ways.length, y / ways.length]);
  }
  // Eased onto the shared points at both ends: flat where it arrives, so
  // it leaves each end along its own way.
  const cumulative = cumulate(mean);
  const total = cumulative[cumulative.length - 1];
  const reach = Math.min(settle, total / 2);
  const shiftA: XY = [a[0] - mean[0][0], a[1] - mean[0][1]];
  const shiftB: XY = [b[0] - mean[count][0], b[1] - mean[count][1]];
  return mean.map((p, k): XY => {
    const d = cumulative[k];
    const wa = d < reach ? 1 - smooth(d / reach) : 0;
    const wb = total - d < reach ? 1 - smooth((total - d) / reach) : 0;
    return [p[0] + shiftA[0] * wa + shiftB[0] * wb, p[1] + shiftA[1] * wa + shiftB[1] * wb];
  });
}

/** How far from a junction a corridor curves from its trunk's line onto its own way. */
const switchLength: Record<TransitMode, number> = {
  rail: 300,
  metro: 150,
  tram: 40,
  ferry: 250,
  cable: 0,
};

/**
 * Corridors leave and join a junction along its trunk, as track leaves a
 * switch: the trunk is the widest corridor there (the one with most lines,
 * of corridors one strand wide), and each one near its
 * line starts out along it, curving onto its own way over a short
 * stretch, short of any station on it. Traced corridors each leave along
 * their own track; this makes them meet the trunk without a corner.
 * Corridors crossing at a wide angle keep theirs.
 */
function curveJunctions(runs: Run[], mode: TransitMode) {
  const reach = switchLength[mode];
  if (!reach) return;
  const at = new Map<string, { run: number; start: boolean }[]>();
  runs.forEach((run, index) => {
    for (const start of [true, false]) {
      const node = run.ends[start ? 0 : 1];
      at.set(node, [...(at.get(node) ?? []), { run: index, start }]);
    }
  });
  const lengths = runs.map((run) => pathMetres(run.points));
  // Widest first, then with most lines: where every corridor is one strand
  // (oneLineModes), the main line the branches leave.
  const rank = runs.map((run) => [run.strands.length, run.strands.reduce((sum, s) => sum + s.lines.length, 0)]);
  const bends: { run: number; start: boolean; along: XY }[] = [];
  const near = Math.cos(80 * rad);
  for (const list of at.values()) {
    if (list.length < 2) continue;
    const trunk = list.reduce((best, item) => {
      const [width, count] = rank[item.run];
      const [bestWidth, bestCount] = rank[best.run];
      if (width !== bestWidth) return width > bestWidth ? item : best;
      if (count !== bestCount) return count > bestCount ? item : best;
      return lengths[item.run] > lengths[best.run] ? item : best;
    });
    const axis = heading(runs[trunk.run].points, !trunk.start, 60);
    for (const item of list) {
      if (item === trunk || runs[item.run].points.length < 2) continue;
      const leaving = heading(runs[item.run].points, !item.start, 60);
      const dot = leaving[0] * axis[0] + leaving[1] * axis[1];
      if (Math.abs(dot) < near) continue;
      bends.push({ run: item.run, start: item.start, along: dot >= 0 ? axis : [-axis[0], -axis[1]] });
    }
  }
  for (const { run, start, along } of bends) bend(runs[run], start, along, reach);
}

/** Replaces a run's first stretch (or last) with a curve leaving its end along `along`. */
function bend(run: Run, start: boolean, along: XY, reach: number) {
  const points = start ? run.points : [...run.points].reverse();
  const fixed = start ? run.fixed : [...run.fixed].reverse();
  let limit = Math.min(reach, pathMetres(points) * 0.4);
  let d = 0;
  for (let k = 1; k < points.length; k++) {
    d += metres(points[k - 1], points[k]);
    if (d >= limit) break;
    // A station on the way: the curve ends short of it.
    if (fixed[k] !== null) {
      limit = Math.min(limit, d * 0.8);
      break;
    }
  }
  if (limit < 10) return;
  // The point `limit` along, and where the run heads from there.
  let travelled = 0;
  let k = 1;
  let q: XY = points[points.length - 1];
  for (; k < points.length; k++) {
    const step = metres(points[k - 1], points[k]);
    if (travelled + step >= limit) {
      const t = (limit - travelled) / (step || 1);
      q = [
        points[k - 1][0] + (points[k][0] - points[k - 1][0]) * t,
        points[k - 1][1] + (points[k][1] - points[k - 1][1]) * t,
      ];
      break;
    }
    travelled += step;
  }
  const ahead = heading([q, ...points.slice(k)], false, limit * 0.5);
  const scale = 1 / scaleAt(points[0][1]);
  const reachOut = limit * 0.42 * scale;
  const p0 = points[0];
  const p1: XY = [p0[0] + along[0] * reachOut, p0[1] + along[1] * reachOut];
  const p2: XY = [q[0] - ahead[0] * reachOut, q[1] - ahead[1] * reachOut];
  const curve: XY[] = [];
  const steps = 16;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    curve.push([
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * q[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * q[1],
    ]);
  }
  const nextPoints = [p0, ...curve, q, ...points.slice(k)];
  const nextFixed = [fixed[0], ...curve.map(() => null), null, ...fixed.slice(k)];
  run.points = start ? nextPoints : nextPoints.reverse();
  run.fixed = start ? nextFixed : nextFixed.reverse();
}

/** Rare lines that run almost all their way beside busier ones. */
function sharedMinors(chains: Chain[], minor: (index: number) => boolean) {
  const total = new Map<number, number>();
  const shared = new Map<number, number>();
  for (const chain of chains) {
    const length = pathMetres(chain.path);
    const on = chain.strands.flatMap((strand) => strand.lines);
    const busy = on.filter((index) => !minor(index));
    for (const index of on) {
      total.set(index, (total.get(index) ?? 0) + length);
      if (busy.some((other) => other !== index))
        shared.set(index, (shared.get(index) ?? 0) + length);
    }
  }
  return new Set(
    [...total].flatMap(([index, length]) =>
      minor(index) && (shared.get(index) ?? 0) >= length * 0.8 ? [index] : [],
    ),
  );
}

/** Where a corridor's end leaves its strands: the bundle's shift from its middle, and how far each lies from its slot in it besides, both in strands. */
type Joint = { shift: number; moved: number[] | null };
/**
 * Where a junction leaves each corridor's strands, at its start and end. At
 * a junction the widest corridor keeps its bundle, and each narrower one's
 * strands lie just where they ran in the wider, so each line carries on from
 * its place. Where they lay side by side there, the narrower bundle is only
 * shifted, and eases back to its middle along the corridor (`shiftAt`);
 * where they lay apart, or in another order, each comes in from its own
 * place besides (`moved`).
 */
function jointsOf(chains: Chain[], arranged: (chain: number, start: boolean) => Strand[]): [Joint, Joint][] {
  const at = new Map<string, { chain: number; start: boolean }[]>();
  chains.forEach((chain, index) => {
    for (const start of [true, false]) {
      const node = chain.ends[start ? 0 : 1];
      at.set(node, [...(at.get(node) ?? []), { chain: index, start }]);
    }
  });
  const lengths = chains.map((chain) => pathMetres(chain.path));
  // Swapped over as they come in, if at all: from the slot each has at the end.
  const joints = chains.map(({ strands }, chain) =>
    [true, false].map((start): Joint => {
      const slots = arranged(chain, start);
      return { shift: 0, moved: strands.map((strand, i) => slots.indexOf(strand) - i) };
    }) as [Joint, Joint],
  );
  for (const list of at.values()) {
    if (list.length < 2) continue;
    const parent = list.reduce((best, item) => {
      const width = chains[item.chain].strands.length;
      const bestWidth = chains[best.chain].strands.length;
      return width > bestWidth || (width === bestWidth && lengths[item.chain] > lengths[best.chain])
        ? item
        : best;
    });
    const wide = arranged(parent.chain, parent.start);
    // Leaving the node along the chain, its left is its low slots; along
    // a chain that ends here, its high ones.
    const sideOfParent = parent.start ? 1 : -1;
    const leaving = ({ chain, start }: { chain: number; start: boolean }) => heading(chains[chain].path, !start, 60);
    const on = leaving(parent);
    for (const item of list) {
      const { strands } = chains[item.chain];
      if (item === parent || strands.length >= wide.length) continue;
      const slots = arranged(item.chain, item.start);
      const side = item.start ? 1 : -1;
      const middle = (strands.length - 1) / 2;
      // Running through the node, a strand keeps its side of the way: the
      // other one as seen leaving it, but where both leave it the same way.
      const own = leaving(item);
      const across = own[0] * on[0] + own[1] * on[1] > 0 ? 1 : -1;
      const places = strands.map((strand) => {
        const j = wide.findIndex((other) => other.color === strand.color);
        return j < 0 ? null : across * side * sideOfParent * (j - (wide.length - 1) / 2);
      });
      const off = strands.flatMap((strand, i) => (places[i] === null ? [] : [places[i] - (slots.indexOf(strand) - middle)]));
      if (!off.length) continue;
      const limit = (wide.length - strands.length) / 2;
      const shift = Math.max(-limit, Math.min(limit, off.reduce((sum, d) => sum + d, 0) / off.length));
      joints[item.chain][item.start ? 0 : 1] = {
        shift,
        moved: strands.map((strand, i) => (places[i] ?? slots.indexOf(strand) - middle + shift) - (i - middle) - shift),
      };
    }
  }
  for (const ends of joints) for (const joint of ends) if (joint.moved!.every((d) => Math.abs(d) < 1e-6)) joint.moved = null;
  return joints;
}

const smooth = (t: number) => t * t * (3 - 2 * t);
/** A bundle's shift `d` metres along a corridor of `length`, easing between its ends' shifts. */
function shiftAt(d: number, length: number, [start, end]: [number, number], reach: number) {
  if (!start && !end) return 0;
  if (length >= 2 * reach) {
    if (d < reach) return start * (1 - smooth(d / reach));
    if (d > length - reach) return end * (1 - smooth((length - d) / reach));
    return 0;
  }
  return start + (end - start) * smooth(Math.min(1, Math.max(0, d / length)));
}
/** Shifts in sixteenths of a strand: steps too small to see, few pieces. */
const quantize = (shift: number) => Math.round(shift * 16) / 16;

/**
 * A corridor cut where its shifts change (the bundle's, then each
 * strand's), each part at one set of them.
 */
function ramp(path: XY[], shift: (d: number) => number[]) {
  const parts: { path: XY[]; shift: number[]; length: number }[] = [];
  const at = (d: number) => shift(d).map(quantize);
  const same = (a: number[], b: number[]) => a.every((value, i) => value === b[i]);
  let current: XY[] = [path[0]];
  let now = at(0);
  let d = 0;
  let partStart = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const length = metres(a, b);
    const steps = Math.max(1, Math.ceil(length / 10));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const next = at(d + length * t);
      if (same(next, now)) continue;
      const p: XY = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      current.push(p);
      parts.push({ path: current, shift: now, length: d + length * t - partStart });
      current = [p];
      partStart = d + length * t;
      now = next;
    }
    const last = current[current.length - 1];
    if (last[0] !== b[0] || last[1] !== b[1]) current.push(b);
    d += length;
  }
  if (current.length > 1) parts.push({ path: current, shift: now, length: d - partStart });
  return parts.filter((part) => part.path.length > 1);
}

/** A corridor's badge: its busiest lines' codes and colours, if worth reading. */
function badgeFor(chain: Chain, length: number, lines: Line[], minor: (index: number) => boolean) {
  if (length < badgeLength[chain.mode]) return null;
  const coded = chain.strands
    .flatMap((strand) => strand.lines)
    .filter((index) => !minor(index) && lines[index].code && lines[index].code.length <= 5)
    .sort((a, b) => lines[b].weight - lines[a].weight);
  const unique = [...new Map(coded.map((index) => [lines[index].code, lines[index]])).values()];
  if (!unique.length) return null;
  const shown = unique.slice(0, badgeCodes).sort((a, b) => natural().compare(a.code, b.code));
  const chips = shown.map((line) => `${line.code}~${line.color.slice(1)}`);
  if (unique.length > shown.length) chips.push(`+${unique.length - shown.length}~8a9096`);
  return chips.join(",");
}

/**
 * How many trips a corridor's lines make on it on the weekday, both ways:
 * each line's between the two stations it runs the most between, whether
 * its trips stop at both or pass one by.
 */
function tripsOn(chain: Chain, lines: Line[]) {
  let total = 0;
  for (const [index, keys] of chain.sections) {
    const between = new Map<string, Set<string>>();
    for (const key of keys) {
      const [x, y, a, b] = key.split("|");
      const pair = [x, y].sort().join("|");
      const hops = between.get(pair) ?? new Set();
      hops.add([a, b].sort().join("|"));
      between.set(pair, hops);
    }
    total += Math.max(
      0,
      ...[...between.values()].map((hops) => [...hops].reduce((sum, key) => sum + (lines[index].hops.get(key)?.trips ?? 0), 0)),
    );
  }
  return total;
}

/** A pattern counts among a line's own once this share of its trips run it. */
const ownPattern = 0.12;

/**
 * Each line's stops from one end to the other, as its longest ordinary
 * pattern calls at them, and its trips on the weekday, both ways, where it
 * runs the most. The stations are those the map draws, by the id
 * departures are read for.
 */
function routesOf(sources: EnturLine[], lines: Line[], placed: Placed[]): TransitRoutes {
  const at = new Map<string, Placed>();
  for (const p of placed) at.set(p.stop.id, p);
  const routes: TransitRoutes = { stations: [], lines: {} };
  const places = new Map<string, number>();
  const placeOf = (p: Placed) => {
    const id = p.stop.parent ?? p.stop.id;
    // A place's quays for one mode apart from another's: each where its own lines call.
    const key = `${id} ${p.mode}`;
    let place = places.get(key);
    if (place === undefined) {
      const [lon, lat] = lonLat(p.at);
      place = routes.stations.push([id, stationLabel(p.stop.parentName ?? p.stop.name), lon, lat]) - 1;
      places.set(key, place);
    }
    return place;
  };
  const byId = new Map(sources.map((source) => [source.id, source]));
  for (const line of lines) {
    const patterns = patternsOf(byId.get(line.id)!).patterns.map(({ pattern, trips, weight }) => ({
      trips,
      weight,
      stops: pattern.quays.flatMap((quay) => (quay.stopPlace ? [quay.stopPlace.id] : [])),
    }));
    const total = patterns.reduce((sum, pattern) => sum + pattern.weight, 0);
    const [main] = patterns
      .filter((pattern) => pattern.weight && pattern.weight >= total * ownPattern)
      .concat(patterns.filter((pattern) => pattern.weight))
      .map((pattern, order) => ({ ...pattern, order: pattern.weight >= total * ownPattern ? 0 : 1 + order }))
      .sort((a, b) => a.order - b.order || new Set(b.stops).size - new Set(a.stops).size || b.weight - a.weight);
    if (!main) continue;
    const stops: number[] = [];
    for (const id of main.stops) {
      const p = at.get(id);
      if (!p) continue;
      const place = placeOf(p);
      if (stops.at(-1) !== place) stops.push(place);
    }
    const trips = Math.max(0, ...[...line.hops.values()].map((hop) => hop.trips));
    if (stops.length > 1) routes.lines[line.id] = [trips, ...stops];
  }
  return routes;
}

/** Ferry routes' ends this close to another route join it (true metres). */
const ferryJoin = 400;
/** A quay finds a ferry route this far out at most. */
const ferryReach = 800;
/** And the way along them is at most this many times the straight line. */
const ferryDetour = 3;

export function buildTransit(input: {
  lines: EnturLine[];
  routes: OsmRoute[];
  tracks?: OsmTrack[];
  /** OpenStreetMap's ferry routes (`route=ferry` ways), drawn like tracks. */
  ferries?: OsmTrack[];
  builtAt?: string;
}): TransitBuild {
  const report: string[] = [];
  tracing.sections = tracing.traced = 0;
  const stops = new Map<string, Stop>();
  const lines: Line[] = [];
  for (const source of input.lines) {
    const mode = modeOf[source.transportMode];
    if (!mode) continue;
    const hops = readHops(source, stops, report);
    if (!hops.size) continue;
    const weight = [...hops.values()].reduce((sum, hop) => sum + hop.weight, 0);
    const area = toBox([...hops.values()].flatMap((hop) => [hop.path[0], hop.path[hop.path.length - 1]]));
    // Boats are one colour too, whoever runs them: a few operators give theirs one, a metro line's among them.
    const color = oneLineModes.has(mode) || mode === "ferry"
      ? transitModeColors[mode]
      : (osmColor(source, mode, area, input.routes) ?? hex(source.presentation?.colour) ?? transitModeColors[mode]);
    lines.push({
      id: source.id,
      code: source.publicCode?.trim() || "",
      name: source.name?.trim() || source.publicCode?.trim() || "",
      mode,
      light: source.transportSubmode === "cityTram",
      color,
      weight,
      hops,
    });
  }
  report.push(`${lines.length} lines, ${stops.size} stops`);

  // Straight stretches of railway follow the tracks instead.
  if (input.tracks?.length) {
    const graph = trackGraph(input.tracks);
    let fixed = 0;
    let straight = 0;
    for (const line of lines) {
      if (line.mode !== "rail" && line.mode !== "metro" && line.mode !== "tram") continue;
      for (const hop of line.hops.values()) {
        if (!isStraight(hop.path)) continue;
        straight++;
        const path = trackPath(graph, hop.path[0], hop.path[hop.path.length - 1]);
        if (path && path.length > 1) {
          hop.path = path;
          fixed++;
        }
      }
    }
    report.push(`${fixed} of ${straight} straight stretches redrawn along OSM tracks`);
  }
  // Boats drawn straight from quay to quay cut across land: they follow
  // OpenStreetMap's ferry routes instead, around the headlands and islands.
  if (input.ferries?.length) {
    const graph = trackGraph(input.ferries, ferryJoin);
    let fixed = 0;
    let straight = 0;
    for (const line of lines) {
      if (line.mode !== "ferry") continue;
      for (const hop of line.hops.values()) {
        if (!isStraight(hop.path)) continue;
        straight++;
        const path = trackPath(graph, hop.path[0], hop.path[hop.path.length - 1], ferryReach, ferryDetour);
        if (path && path.length > 1) {
          hop.path = path;
          fixed++;
        }
      }
    }
    report.push(`${fixed} of ${straight} straight boat stretches redrawn along OSM ferry routes`);
  }

  // Colours: lines whose colours look alike share one, and a strand.
  const colorWeight = new Map<string, number>();
  for (const line of lines) {
    const key = `${line.mode} ${line.color}`;
    colorWeight.set(key, (colorWeight.get(key) ?? 0) + line.weight);
  }
  const canonical = new Map<string, string>();
  const palette: { mode: TransitMode; color: string }[] = [];
  for (const [key] of [...colorWeight].sort((a, b) => b[1] - a[1])) {
    const [mode, color] = key.split(" ") as [TransitMode, string];
    const near = palette.find((p) => p.mode === mode && colorDistance(p.color, color) < sameColor);
    if (near) canonical.set(key, near.color);
    else {
      palette.push({ mode, color });
      canonical.set(key, color);
    }
  }
  for (const line of lines) line.color = canonical.get(`${line.mode} ${line.color}`)!;
  const colorRank = new Map(palette.map((p, i) => [`${p.mode} ${p.color}`, i]));

  // Departures a day, both ways, on a line's busiest stretch.
  const daily = lines.map((line) => Math.max(0, ...[...line.hops.values()].map((hop) => hop.weight)) / 2);
  const minor = (index: number) => daily[index] < minorDaily;

  const chains: Chain[] = [];
  const placed: Placed[] = [];
  const sectionEnds = new Map<string, SectionEnd>();
  let dropped = 0;
  for (const mode of modeOrder) {
    const indices = lines.flatMap((line, index) => (line.mode === mode ? [index] : []));
    if (!indices.length) continue;
    let laid = layMode(mode, indices, lines, stops, colorRank);
    // A line running a train or two a day where busier lines run anyway
    // adds a strand and nothing else: it's left out where it shares its
    // way, and drawn where it runs alone.
    const shared = sharedMinors(laid.chains, minor);
    if (shared.size) {
      dropped += shared.size;
      laid = layMode(mode, indices.filter((index) => !shared.has(index)), lines, stops, colorRank);
    }
    const offset = chains.length;
    chains.push(...laid.chains);
    for (const [id, end] of laid.ends) if (!sectionEnds.has(id)) sectionEnds.set(id, end);
    placed.push(...laid.placed.map((p) => ({ ...p, chain: p.chain + offset })));
    report.push(`${mode}: ${laid.chains.length} corridors`);
  }
  report.push(`${dropped} rare lines left out where busier ones run`);
  report.push(`${tracing.traced} of ${tracing.sections} corridor pieces traced from their lines' own routes`);
  // Strands ordered so lines cross as seldom as they can, and where they
  // must cross on through a node, swapped over as they come in
  // (transit-order.ts).
  const crossings = new Map<TransitMode, number>();
  const swaps = chains.map((): [number[] | null, number[] | null] => [null, null]);
  for (const mode of modeOrder) {
    const own = chains.flatMap((chain, index) => (chain.mode === mode ? [index] : []));
    const ordering = own.map((index) => ({
      ...chainAngles(chains[index]),
      ends: chains[index].ends,
      strands: chains[index].strands,
    }));
    orderStrands(ordering, (_, color) => colorRank.get(`${mode} ${color}`) ?? 0);
    crossings.set(mode, countCrossings(ordering));
    swapTargets(ordering).forEach((targets, i) => (swaps[own[i]] = targets));
  }
  report.push(`crossings: ${modeOrder.map((mode) => `${mode} ${crossings.get(mode)}`).join(", ")}`);
  // Strands as they lie at each end of a corridor, swapped there or not.
  const arranged = (chain: number, start: boolean) => {
    const strands = chains[chain].strands;
    const targets = swaps[chain][start ? 0 : 1];
    if (!targets) return strands;
    const out = [...strands];
    targets.forEach((slot, i) => (out[slot] = strands[i]));
    return out;
  };
  const joints = jointsOf(chains, arranged);

  const features: Feature[] = [];
  // What sections.json refers to by place.
  const sections: TransitSections = { lines: [], stops: [], stations: [], corridors: [] };
  const places = new Map<string, number>();
  const placeOf = (list: string[], id: string) => {
    const key = `${list === sections.lines ? "l" : "s"}${id}`;
    let n = places.get(key);
    if (n === undefined) {
      n = list.push(id) - 1;
      places.set(key, n);
    }
    return n;
  };
  const stationOf = (id: string) => {
    let n = places.get(`t${id}`);
    if (n === undefined) {
      const end = sectionEnds.get(id)!;
      const [lon, lat] = lonLat(end.at);
      n = sections.stations.push([id, end.name, lon, lat]) - 1;
      places.set(`t${id}`, n);
    }
    return n;
  };
  const along = chains.map((chain) => {
    const distances = [0];
    for (let i = 1; i < chain.path.length; i++)
      distances.push(distances[i - 1] + metres(chain.path[i - 1], chain.path[i]));
    return distances;
  });
  // How far along its corridor each station lies.
  const stationsOn = chains.map((): number[] => []);
  for (const { chain, vertex } of placed) stationsOn[chain].push(along[chain][vertex]);
  chains.forEach((chain, c) => {
    const length = along[c][along[c].length - 1];
    // Two nodes on one spot: nothing to draw.
    if (chain.path.length < 2 || length < 3) return;
    const properties: Record<string, string | number> = {
      k: "e",
      m: chain.mode,
      n: chain.strands.length,
    };
    chain.strands.forEach((strand, i) => {
      properties[`c${i}`] = strand.color;
      properties[`l${i}`] = `|${strand.lines.map((index) => lines[index].id).join("|")}|`;
    });
    // Its lines' sections, grouped by line and stations: [line, x, y, a, b, a, b, …].
    const entry: number[][] = [];
    for (const [line, keys] of chain.sections) {
      const between = new Map<string, number[]>();
      for (const key of keys) {
        const [x, y, a, b] = key.split("|");
        const pair = `${x}|${y}`;
        if (!between.has(pair)) between.set(pair, [placeOf(sections.lines, lines[line].id), stationOf(x), stationOf(y)]);
        between.get(pair)!.push(placeOf(sections.stops, a), placeOf(sections.stops, b));
      }
      entry.push(...between.values());
    }
    if (entry.length) properties.h = sections.corridors.push(entry) - 1;
    const trips = tripsOn(chain, lines);
    if (trips) properties.f = trips;
    const badge = badgeFor(chain, length, lines, minor);
    const reach = rampLength[chain.mode];
    const [start, end] = joints[c];
    // Each strand's way to its slot from where the junction at an end has it.
    const [startReach, endReach] = [stationsOn[c], stationsOn[c].map((d) => length - d)].map((stations) =>
      Math.min(swapLength[chain.mode], length / 2, Math.max(25, 0.85 * Math.min(...stations.filter((d) => d > 5), Infinity))),
    );
    const parts = ramp(chain.path, (d) => [
      shiftAt(d, length, [start.shift, end.shift], reach),
      ...chain.strands.map((_, i) => {
        let moved = 0;
        if (start.moved && d < startReach) moved += start.moved[i] * (1 - smooth(d / startReach));
        if (end.moved && length - d < endReach) moved += end.moved[i] * (1 - smooth((length - d) / endReach));
        return moved;
      }),
    ]);
    // The same as it is, not in steps, for the map's own renderer to draw
    // each strand whole (transit-network.ts's `Joints`).
    if (start.shift || end.shift || start.moved || end.moved) {
      const round = (value: number) => Math.round(value * 1000) / 1000;
      properties.j = [
        [reach, round(start.shift), round(end.shift)],
        start.moved ? [Math.round(startReach), ...start.moved.map(round)] : [],
        end.moved ? [Math.round(endReach), ...end.moved.map(round)] : [],
      ].map((list) => list.join(",")).join("|");
    }
    // The badge goes on the longest part, where the bundle sits still.
    const longest = parts.reduce((best, part, i) => (part.length > parts[best].length ? i : best), 0);
    const { j, ...each } = properties;
    parts.forEach((part, i) => {
      const [o, ...moved] = part.shift;
      features.push({
        type: "Feature",
        properties: {
          ...each,
          // Told once, on the first of its parts.
          ...(j && !i ? { j } : {}),
          ...(o ? { o } : {}),
          ...Object.fromEntries(moved.flatMap((d, slot) => (d ? [[`d${slot}`, d]] : []))),
          ...(badge && i === longest ? { b: badge } : {}),
        },
        geometry: { type: "LineString", coordinates: part.path.map(lonLat) },
      });
    });
  });

  // The station's group: its multimodal parent, else itself.
  for (const p of placed) {
    const chain = chains[p.chain];
    const distances = along[p.chain];
    const o = quantize(shiftAt(distances[p.vertex], distances[distances.length - 1], [joints[p.chain][0].shift, joints[p.chain][1].shift], rampLength[chain.mode]));
    features.push({
      type: "Feature",
      properties: {
        k: "s",
        id: p.stop.id,
        p: p.stop.parent ?? p.stop.id,
        name: stationLabel(p.stop.parentName ?? p.stop.name),
        m: p.mode,
        r: p.rank,
        z: p.zoom,
        a: Math.round(p.angle),
        n: p.n,
        ...(o ? { o } : {}),
        l: `|${[...p.lines].map((index) => lines[index].id).join("|")}|`,
      },
      geometry: { type: "Point", coordinates: lonLat(p.at) },
    });
  }
  // One label per name and place: the one shown first keeps it, then the
  // busiest.
  const labelled: Placed[] = [];
  for (const p of [...placed].sort((a, b) => a.zoom - b.zoom || b.rank - a.rank || b.n - a.n)) {
    const name = stationLabel(p.stop.parentName ?? p.stop.name);
    const twin = labelled.find(
      (other) =>
        stationLabel(other.stop.parentName ?? other.stop.name) === name &&
        metres(other.at, p.at) < 600,
    );
    if (twin) {
      for (const line of p.lines) twin.lines.add(line);
      continue;
    }
    labelled.push({ ...p, lines: new Set(p.lines) });
  }
  // A name shows a zoom after its station, but for a busy station's on the
  // rails, and one's where no other station shows near by then: out in
  // the country, a station and its name come together.
  const crowded = (p: Placed) => {
    const name = stationLabel(p.stop.parentName ?? p.stop.name);
    const radius = (lonely * 78_271) / 2 ** p.zoom;
    return placed.some(
      (other) =>
        other.zoom <= p.zoom &&
        metres(other.at, p.at) < radius &&
        stationLabel(other.stop.parentName ?? other.stop.name) !== name,
    );
  };
  for (const p of labelled)
    features.push({
      type: "Feature",
      properties: {
        k: "t",
        p: p.stop.parent ?? p.stop.id,
        name: stationLabel(p.stop.parentName ?? p.stop.name),
        m: p.mode,
        r: p.rank,
        z: p.zoom + ((p.mode === "rail" && p.rank >= 3) || !crowded(p) ? 0 : 1),
        n: p.n,
        l: `|${[...p.lines].map((index) => lines[index].id).join("|")}|`,
      },
      geometry: { type: "Point", coordinates: lonLat(p.at) },
    });
  features.forEach((feature, i) => (feature.id = i));
  report.push(`${placed.length} stations, ${labelled.length} labels, ${features.length} features`);

  const index: TransitIndex = {
    builtAt: input.builtAt ?? new Date().toISOString(),
    lines: lines
      .map(
        (line): TransitLine => ({
          id: line.id,
          code: line.code,
          name: line.name,
          mode: line.mode,
          color: line.color,
          text: textOn(line.color),
        }),
      )
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
  report.push(`${sections.corridors.length} corridors' sections, between ${sections.stations.length} stations`);
  const routes = routesOf(input.lines, lines, placed);
  report.push(`${Object.keys(routes.lines).length} lines' stops, at ${routes.stations.length} stations`);
  return { network: { type: "FeatureCollection", features }, index, sections, routes, report };
}
