/**
 * Railways being built, for the transit layer's speed view (see transit.ts's
 * `TransitConstructionProperties`): OpenStreetMap's tracks under
 * construction in Norway, drawn dashed at the limit they're built for, and
 * matched on the map to the projects Planfri has for them.
 *
 * The build joins the ways mapped for each line end to end, and keeps one
 * line where a line is built with two tracks or more side by side, as the
 * network draws one line a corridor. Limits are read and tidied as on the
 * lines that run (transit-speeds.ts).
 *
 * Pure and dependency-free: scripts/transit.ts fetches and writes, and the
 * map matches what it reads to the projects (`matchConstruction`).
 */
import type { TransitConstructionProperties, TransitMode } from "./transit";
import { inNorway, type OsmTrack } from "./transit-build";
import { away, cut, fromXY, metres, pointAt, scaleAt, tidyRuns, toXY, trackSpeed } from "./transit-speeds";

type XY = [number, number];
type Line = { type: "LineString"; coordinates: [number, number][] };
export type ConstructionFeature = { type: "Feature"; properties: TransitConstructionProperties; geometry: Line };

/** What's built, by the track it'll be. */
const modeOf: Record<string, TransitMode> = {
  rail: "rail",
  narrow_gauge: "rail",
  subway: "metro",
  light_rail: "tram",
  tram: "tram",
};
/** A track this close beside a line already kept, running its way, is another of its tracks. */
const besides = 16;
/** What's left of a line beside another, kept if at least this long. */
const leftOver = 150;
/** Stretches labelled with their limit: at least this long. */
const labelled: Record<string, number> = { rail: 1500, metro: 450, tram: 350 };
const step = 20;

type Way = { nodes: number[]; points: XY[]; mode: TransitMode; speed: number; name: string };
type Chain = { mode: TransitMode; points: XY[]; speeds: number[]; names: string[] };

/** Ways end to end, wherever exactly two of a mode meet. */
function chains(ways: Way[]): Chain[] {
  const ends = new Map<number, number[]>();
  ways.forEach((way, i) => {
    for (const node of [way.nodes[0], way.nodes[way.nodes.length - 1]])
      ends.set(node, [...(ends.get(node) ?? []), i]);
  });
  const used = new Set<number>();
  const out: Chain[] = [];
  for (let start = 0; start < ways.length; start++) {
    if (used.has(start)) continue;
    used.add(start);
    const first = ways[start];
    let nodes = [...first.nodes];
    let points = [...first.points];
    let speeds = first.points.slice(1).map(() => first.speed);
    const names = [first.name];
    // On from each end in turn, while one way of the mode goes on.
    for (const forward of [true, false]) {
      for (;;) {
        const end = forward ? nodes[nodes.length - 1] : nodes[0];
        const next = (ends.get(end) ?? []).filter((i) => !used.has(i) && ways[i].mode === first.mode);
        if (next.length !== 1 || (ends.get(end) ?? []).length !== 2) break;
        const way = ways[next[0]];
        used.add(next[0]);
        names.push(way.name);
        // Turned to run on from this end.
        const runsOn = forward ? way.nodes[0] === end : way.nodes[way.nodes.length - 1] === end;
        const wayNodes = runsOn ? way.nodes : [...way.nodes].reverse();
        const wayPoints = runsOn ? way.points : [...way.points].reverse();
        const waySpeeds = wayPoints.slice(1).map(() => way.speed);
        if (forward) {
          nodes = [...nodes, ...wayNodes.slice(1)];
          points = [...points, ...wayPoints.slice(1)];
          speeds = [...speeds, ...waySpeeds];
        } else {
          nodes = [...wayNodes.slice(0, -1), ...nodes];
          points = [...wayPoints.slice(0, -1), ...points];
          speeds = [...waySpeeds, ...speeds];
        }
      }
    }
    out.push({ mode: first.mode, points, speeds, names });
  }
  return out;
}

/** The most common of a line's names, if its ways have any. */
function nameOf(names: string[]) {
  const counts = new Map<string, number>();
  for (const name of names) if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** Douglas–Peucker, `tolerance` in true metres. */
function simplify(path: XY[], tolerance: number): XY[] {
  if (path.length < 3) return path;
  const keep = new Uint8Array(path.length);
  keep[0] = keep[path.length - 1] = 1;
  const stack: [number, number][] = [[0, path.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    let worst = 0;
    let index = 0;
    for (let i = first + 1; i < last; i++) {
      const d = away(path[i], path[first], path[last]) * scaleAt(path[i][1]);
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
  return path.filter((_, i) => keep[i]);
}

/** The speed view's railways being built, from OpenStreetMap's `railway=construction` ways. */
export function buildConstruction(tracks: OsmTrack[]) {
  const ways: Way[] = [];
  for (const track of tracks) {
    const tags = track.tags ?? {};
    if (tags.railway !== "construction") continue;
    const service = tags.service;
    if (service === "yard" || service === "siding" || service === "spur") continue;
    const mode = modeOf[tags.construction ?? tags["construction:railway"] ?? "rail"];
    const geometry = track.geometry.filter(Boolean);
    if (!mode || geometry.length < 2) continue;
    const middle = geometry[geometry.length >> 1];
    if (!inNorway(middle.lat, middle.lon)) continue;
    ways.push({
      nodes: track.nodes,
      points: geometry.map(({ lat, lon }) => toXY(lon, lat)),
      mode,
      // The limit it's built for, as mapped either way.
      speed: Math.max(
        trackSpeed(tags),
        trackSpeed({ maxspeed: tags["construction:maxspeed"] ?? "" }),
      ),
      name: tags.name ?? "",
    });
  }
  const lengthOf = (points: XY[]) => points.reduce((sum, p, i) => (i ? sum + metres(points[i - 1], p) : 0), 0);
  // Longest first: a line's other tracks, mapped beside it, give way to it.
  const all = chains(ways).sort((a, b) => lengthOf(b.points) - lengthOf(a.points));
  const kept: { mode: TransitMode; points: XY[] }[] = [];
  const near = (mode: TransitMode, p: XY, heading: XY) => {
    const reach = besides / scaleAt(p[1]);
    return kept.some(
      (line) =>
        line.mode === mode &&
        line.points.some((a, i) => {
          if (!i) return false;
          const b = line.points[i - 1];
          if (Math.abs(a[0] - p[0]) > reach + Math.abs(a[0] - b[0]) || Math.abs(a[1] - p[1]) > reach + Math.abs(a[1] - b[1]))
            return false;
          if (away(p, b, a) > reach) return false;
          const length = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
          return Math.abs(((a[0] - b[0]) * heading[0] + (a[1] - b[1]) * heading[1]) / length) > 0.8;
        }),
    );
  };
  const features: ConstructionFeature[] = [];
  let line = 0;
  for (const chain of all) {
    const { points, speeds, mode } = chain;
    const along = [0];
    for (let i = 1; i < points.length; i++) along.push(along[i - 1] + metres(points[i - 1], points[i]));
    const length = along[along.length - 1];
    if (length < leftOver) continue;
    // Samples every `step` metres: beside a line kept already, or not.
    const count = Math.max(1, Math.round(length / step));
    const samples: { d: number; speed: number; beside: boolean }[] = [];
    let segment = 0;
    for (let k = 0; k <= count; k++) {
      const d = (length * k) / count;
      while (segment < speeds.length - 1 && along[segment + 1] < d) segment++;
      const p = pointAt(points, along, d);
      const s = pointAt(points, along, Math.max(0, d - 15));
      const e = pointAt(points, along, Math.min(length, d + 15));
      const norm = Math.hypot(e[0] - s[0], e[1] - s[1]) || 1;
      samples.push({ d, speed: speeds[segment], beside: near(mode, p, [(e[0] - s[0]) / norm, (e[1] - s[1]) / norm]) });
    }
    // What runs on its own, in stretches long enough to draw.
    const stretches: [number, number][] = [];
    let from: number | null = null;
    samples.forEach((sample, k) => {
      if (!sample.beside && from === null) from = k;
      if ((sample.beside || k === samples.length - 1) && from !== null) {
        const to = sample.beside ? k - 1 : k;
        if (samples[to].d - samples[from].d >= leftOver) stretches.push([from, to]);
        from = null;
      }
    });
    if (!stretches.length) continue;
    const name = nameOf(chain.names);
    for (const [first, last] of stretches) {
      const own = samples.slice(first, last + 1);
      const path = cut(points, along, own[0].d, own[own.length - 1].d);
      kept.push({ mode, points: path });
      for (const run of tidyRuns(own, mode)) {
        const span = run.to - run.from;
        features.push({
          type: "Feature",
          properties: {
            m: mode,
            v: run.speed,
            c: line,
            ...(name ? { n: name } : {}),
            ...(run.speed && span >= labelled[mode] ? { t: 1 as const } : {}),
          },
          geometry: { type: "LineString", coordinates: simplify(cut(points, along, run.from, run.to), 1.5).map(fromXY) },
        });
      }
    }
    line++;
  }
  return {
    construction: { type: "FeatureCollection" as const, features },
    report: `construction: ${line} lines being built, ${features.length} stretches`,
  };
}

// ---------------------------------------------------------------------------
// Projects: which of Planfri's a line being built is.

/** What the map knows of a project, to match a line to it. */
export type MatchProject = {
  id: string;
  /** `[lat, lng]` points. */
  geometry: [number, number][];
  geometryType: "area" | "line";
  categories: string[];
  status: string;
};
/** The categories railways are drawn in. */
const railCategories = new Set(["Jernbane", "T-bane", "Sporvei"]);
/** A line lies along a project's drawing where it's this close to it, drawn by hand as it is. */
const drawnWithin = 120;
/** And it's the project's where at least this much of it does. */
const enough = 0.5;
/** Between projects along it alike, the one being built first. */
const statusRank: Record<string, number> = { construction: 3, planned: 2, completed: 1, proposed: 0 };

/**
 * For each line being built (`c`), the project Planfri has for it: a
 * railway drawn as a line along most of it. Points are compared in flat
 * metres, near enough over a line's length.
 */
export function matchConstruction(
  features: { properties: { c: number }; geometry: { coordinates: [number, number][] } }[],
  projects: MatchProject[],
): Map<number, string> {
  const flat = (lat: number, lng: number): XY => [lng * 111_320 * Math.cos((lat * Math.PI) / 180), lat * 110_574];
  const candidates = projects
    .filter(
      (project) =>
        project.geometryType === "line" &&
        project.geometry.length > 1 &&
        project.categories.some((category) => railCategories.has(category)),
    )
    .map((project) => {
      const points = project.geometry.map(([lat, lng]) => flat(lat, lng));
      const xs = points.map(([x]) => x);
      const ys = points.map(([, y]) => y);
      return {
        project,
        points,
        box: [Math.min(...xs) - drawnWithin, Math.min(...ys) - drawnWithin, Math.max(...xs) + drawnWithin, Math.max(...ys) + drawnWithin],
      };
    });
  // Each line's points, every 50 m or so.
  const lines = new Map<number, XY[]>();
  for (const feature of features) {
    const own = lines.get(feature.properties.c) ?? [];
    const coordinates = feature.geometry.coordinates.map(([lng, lat]) => flat(lat, lng));
    for (let i = 0; i < coordinates.length; i++) {
      const [a, b] = [coordinates[i - 1], coordinates[i]];
      if (!a) {
        own.push(b);
        continue;
      }
      const parts = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 50));
      for (let k = 1; k <= parts; k++) own.push([a[0] + ((b[0] - a[0]) * k) / parts, a[1] + ((b[1] - a[1]) * k) / parts]);
    }
    lines.set(feature.properties.c, own);
  }
  const matched = new Map<number, string>();
  for (const [c, samples] of lines) {
    let best: { id: string; share: number; rank: number } | null = null;
    for (const { project, points, box } of candidates) {
      if (!samples.some(([x, y]) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3])) continue;
      let along = 0;
      for (const p of samples)
        for (let i = 1; i < points.length; i++)
          if (away(p, points[i - 1], points[i]) <= drawnWithin) {
            along++;
            break;
          }
      const share = along / samples.length;
      const rank = statusRank[project.status] ?? 0;
      if (share < enough) continue;
      // A clearly better fit wins; between near equals, the one being built.
      if (!best || share > best.share + 0.15 || (share > best.share - 0.15 && rank > best.rank))
        best = { id: project.id, share, rank };
    }
    if (best) matched.set(c, best.id);
  }
  return matched;
}
