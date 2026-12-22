/**
 * Puts the transit layer's live vehicles on their lines. Entur's positions
 * come from GPS, a few metres to tens of metres off, or from a trip's
 * timetable placed along its pattern's own path, which can run well apart
 * from OpenStreetMap's track; and the diagram draws a double track as one
 * line, and a bundle of lines side by side. So a vehicle is moved to the
 * nearest point of a corridor its line runs, and onto its own strand
 * there, if one is near enough; a corridor of its mode that its line
 * doesn't run (the diagram leaves a rare line out where a busier one runs)
 * takes it only nearer still. A train further off has lost its GPS, in a
 * tunnel, or stands in a yard: it's put on the nearest of its line's track
 * (`strayedOff`), and said to be about there. Anything else further off, a
 * tram in a depot, stays where it says it is. A vehicle moving from one place
 * to the next follows the track between them, round curves and through
 * junctions, not the straight line across.
 *
 * Positions are world pixels at zoom 0 (spherical Mercator, 256 across, the
 * map's zoom; see map-view.ts), as the vehicle layer draws them. A strand's place is a shift
 * sideways from its corridor's middle, in strands, as transit-style.ts
 * offsets them: the layer scales it by the spacing at the map's zoom.
 */
import type { TransitMode } from "./transit";

/** World pixels at zoom 0 (256 across) for a latitude and longitude. */
export function worldPoint(lat: number, lon: number): [number, number] {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return [((lon + 180) / 360) * 256, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256];
}

/** How many metres one world pixel at zoom 0 spans at a latitude. */
export const metresPerPixel = (lat: number) => (40_075_016.686 / 256) * Math.cos((lat * Math.PI) / 180);

/** Degrees clockwise from north of a step in world pixels (y grows south). */
export const bearingOf = (dx: number, dy: number) => ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;

type Corridor = {
  mode: TransitMode;
  /** Each strand's lines, between bars: `|RUT:Line:1|RUT:Line:2|`. */
  strands: string[];
  /** Each strand's shift from the corridor's middle, in strands; and a line not on it, the bundle's. */
  shifts: number[];
  middle: number;
  /** x, y pairs. */
  xy: Float64Array;
  /** How far along each point is, in world pixels. */
  along: Float64Array;
  /** The nodes at its first and last point. */
  ends: [number, number];
  /** Its extent: west, north, east, south. */
  box: [number, number, number, number];
};

export type SnapNetwork = {
  corridors: Corridor[];
  /** For each node, the corridors ending there. */
  nodes: number[][];
  /**
   * Each grid cell's segments: corridor and segment, in pairs. Filled a
   * block of cells at a time, as lookups first reach it (`cellAt`): every
   * cell of the country would cost a few hundred milliseconds at once,
   * where vehicles are only ever looked up in view.
   */
  grid: Map<number, number[]>;
  /** The blocks filled so far. */
  blocks: Set<number>;
};

/** A grid cell's side, in world pixels: some 120 m in southern Norway. */
const cell = 0.0015;
const cellKey = (gx: number, gy: number) => gx * 1_000_000 + gy;
/** A block's side, in cells: some 8 km. */
const block = 64;

type NetworkFeature = {
  properties: Record<string, string | number | undefined>;
  geometry: { type: string; coordinates: unknown };
};

/** Corridors as they're given to snap to: each strand's place and lines, and their points on the world, x and y in turn. */
type GivenCorridor = { mode: TransitMode; shift: number; strands: { at: number; lines: string[] }[]; points: readonly number[] };

/** The corridors of public/transit/edges.json (transit-network.ts), ready to snap to. */
export function snapCorridors(given: readonly GivenCorridor[]): SnapNetwork {
  const nodes: number[][] = [];
  const nodeIds = new Map<string, number>();
  const nodeAt = (x: number, y: number, corridor: number) => {
    const key = `${x},${y}`;
    let id = nodeIds.get(key);
    if (id === undefined) {
      id = nodes.length;
      nodeIds.set(key, id);
      nodes.push([]);
    }
    nodes[id].push(corridor);
    return id;
  };
  const corridors = given.map(({ mode, shift, strands, points }, index): Corridor => {
    const xy = Float64Array.from(points);
    const last = xy.length - 2;
    const along = new Float64Array(xy.length / 2);
    const box: Corridor["box"] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < xy.length; i += 2) {
      if (i) along[i / 2] = along[i / 2 - 1] + Math.hypot(xy[i] - xy[i - 2], xy[i + 1] - xy[i - 1]);
      box[0] = Math.min(box[0], xy[i]);
      box[1] = Math.min(box[1], xy[i + 1]);
      box[2] = Math.max(box[2], xy[i]);
      box[3] = Math.max(box[3], xy[i + 1]);
    }
    return {
      mode,
      strands: strands.map(({ lines }) => `|${lines.join("|")}|`),
      shifts: strands.map(({ at }) => at),
      middle: shift,
      xy,
      along,
      ends: [nodeAt(xy[0], xy[1], index), nodeAt(xy[last], xy[last + 1], index)],
      box,
    };
  });
  return { corridors, nodes, grid: new Map(), blocks: new Set() };
}

/** The same from GeoJSON, as MapLibre reads the network. */
export const snapNetwork = (features: NetworkFeature[]) =>
  snapCorridors(
    features.flatMap(({ properties: p, geometry }) => {
      if (p.k !== "e" || geometry.type !== "LineString" || (geometry.coordinates as number[][]).length < 2) return [];
      const count = Number(p.n) || 1;
      const shift = Number(p.o ?? 0) || 0;
      return {
        mode: p.m as TransitMode,
        shift,
        strands: Array.from({ length: count }, (_, i) => ({
          at: i - (count - 1) / 2 + shift + (Number(p[`d${i}`] ?? 0) || 0),
          lines: String(p[`l${i}`] ?? "").split("|").filter(Boolean),
        })),
        points: (geometry.coordinates as [number, number][]).flatMap(([lon, lat]) => worldPoint(lat, lon)),
      };
    }),
  );

/** A grid cell's segments, its block filled first if it isn't yet. */
function cellAt(network: SnapNetwork, gx: number, gy: number) {
  const [bx, by] = [Math.floor(gx / block), Math.floor(gy / block)];
  const key = cellKey(bx, by);
  if (!network.blocks.has(key)) {
    network.blocks.add(key);
    fillBlock(network, bx, by);
  }
  return network.grid.get(cellKey(gx, gy));
}

/**
 * Puts each segment in the cells of a block it passes, found by stepping
 * along it half a cell at a time: a lookup searches a cell further out.
 */
function fillBlock({ corridors, grid }: SnapNetwork, bx: number, by: number) {
  const [x0, y0] = [bx * block, by * block];
  const [west, north, east, south] = [x0 * cell, y0 * cell, (x0 + block) * cell, (y0 + block) * cell];
  corridors.forEach(({ xy, box }, index) => {
    if (box[0] > east || box[2] < west || box[1] > south || box[3] < north) return;
    for (let s = 0; s < xy.length / 2 - 1; s++) {
      const [ax, ay, bx2, by2] = [xy[s * 2], xy[s * 2 + 1], xy[s * 2 + 2], xy[s * 2 + 3]];
      if (Math.min(ax, bx2) > east || Math.max(ax, bx2) < west || Math.min(ay, by2) > south || Math.max(ay, by2) < north)
        continue;
      const steps = Math.max(1, Math.ceil(Math.hypot(bx2 - ax, by2 - ay) / (cell / 2)));
      let last = NaN;
      for (let k = 0; k <= steps; k++) {
        const gx = Math.floor((ax + ((bx2 - ax) * k) / steps) / cell);
        const gy = Math.floor((ay + ((by2 - ay) * k) / steps) / cell);
        if (gx < x0 || gx >= x0 + block || gy < y0 || gy >= y0 + block) continue;
        const key = cellKey(gx, gy);
        if (key === last) continue;
        last = key;
        let list = grid.get(key);
        if (!list) grid.set(key, (list = []));
        if (list[list.length - 2] !== index || list[list.length - 1] !== s) list.push(index, s);
      }
    }
  });
}

/** A place on a corridor. */
export type Snap = {
  corridor: number;
  /** Its segment, and how far along it, 0 to 1. */
  segment: number;
  t: number;
  x: number;
  y: number;
  /** How far along the corridor, in world pixels. */
  along: number;
  /** How far it was moved, in metres. */
  off: number;
  /** Which way the corridor runs here, degrees clockwise from north. */
  heading: number;
};

/**
 * How far off, in metres, each mode's vehicles are taken onto their lines:
 * trains' tracks run in bundles drawn as one; trams in streets, where GPS
 * strays least far before another street is nearer; boats anywhere on
 * the water. Those placed by a timetable, along a path of Entur's, twice
 * as far.
 */
const reach: Record<TransitMode, number> = { rail: 80, metro: 60, tram: 40, ferry: 150, cable: 50 };

/** Whether a corridor carries a line. */
const carries = (corridor: Corridor, line: string) => {
  const bar = `|${line}|`;
  return corridor.strands.some((strand) => strand.includes(bar));
};

/**
 * The place on the network a vehicle at world point (x, y) at latitude
 * `lat` is shown at, or null where it's too far from any corridor of its
 * mode to be taken onto one. `bearing`, if known, prefers corridors
 * running its way at a junction; `last`, the corridor it was on, keeps
 * it there between two that run close.
 */
export function snapVehicle(
  network: SnapNetwork,
  [x, y]: [number, number],
  lat: number,
  {
    mode,
    line,
    bearing = null,
    estimated = false,
    last = null,
  }: { mode: TransitMode; line: string; bearing?: number | null; estimated?: boolean; last?: number | null },
): Snap | null {
  const metres = metresPerPixel(lat);
  const far = reach[mode] * (estimated ? 2 : 1);
  const lineOf = new Map<number, boolean>();
  const span = Math.ceil(far / metres / cell) + 1;
  const gx = Math.floor(x / cell);
  const gy = Math.floor(y / cell);
  let best: Snap | null = null;
  let bestScore = Infinity;
  const seen = new Set<number>();
  for (let i = gx - span; i <= gx + span; i++)
    for (let j = gy - span; j <= gy + span; j++) {
      const list = cellAt(network, i, j);
      if (!list) continue;
      for (let k = 0; k < list.length; k += 2) {
        const c = list[k];
        const s = list[k + 1];
        const corridor = network.corridors[c];
        if (corridor.mode !== mode) continue;
        const id = c * 100_000 + s;
        if (seen.has(id)) continue;
        seen.add(id);
        let own = lineOf.get(c);
        if (own === undefined) {
          own = carries(corridor, line);
          lineOf.set(c, own);
        }
        const { xy } = corridor;
        const [ax, ay, bx, by] = [xy[s * 2], xy[s * 2 + 1], xy[s * 2 + 2], xy[s * 2 + 3]];
        const dx = bx - ax;
        const dy = by - ay;
        const length2 = dx * dx + dy * dy;
        const t = length2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length2)) : 0;
        const px = ax + dx * t;
        const py = ay + dy * t;
        const off = Math.hypot(px - x, py - y) * metres;
        // Another line's corridor takes it only from nearer.
        if (off > (own ? far : far / 2)) continue;
        const heading = bearingOf(dx, dy);
        // Its own line much the likelier, the one it was on a little.
        let score = off - (own ? far * 0.75 : 0) - (c === last ? 10 : 0);
        if (bearing !== null && length2) {
          // Across the way it heads, less likely its track.
          const turn = ((heading - bearing) * Math.PI) / 180;
          score += (1 - Math.abs(Math.cos(turn))) * far * 0.4;
        }
        if (score < bestScore) {
          bestScore = score;
          best = { corridor: c, segment: s, t, x: px, y: py, along: corridor.along[s] + Math.sqrt(length2) * t, off, heading };
        }
      }
    }
  return best;
}

/**
 * How far off, in metres, a train that's on no track (`snapVehicle`) is
 * still put on its line's: in a long tunnel its GPS stands still, runs on
 * straight ahead or jumps about, kilometres off its track (Lieråsen,
 * Romeriksporten, Follobanen), and it's surely on the track. Past this
 * it's abroad, or going round by track that isn't drawn.
 */
const astray = 8000;
/** Another line's track takes one no further off than this, in metres, where its own's is further by more than as much: in a yard past its line's end. */
const elsewhere = 250;

/** The nearest place on its line's track for a train too far from any to be on it as it says, or null where there's none about. */
export function strayedOff(network: SnapNetwork, [x, y]: [number, number], lat: number, line: string): Snap | null {
  const metres = metresPerPixel(lat);
  let best: Snap | null = null;
  let bestScore = astray;
  network.corridors.forEach((corridor, id) => {
    if (corridor.mode !== "rail") return;
    const { xy, along, box } = corridor;
    const own = carries(corridor, line);
    const extra = own ? 0 : elsewhere;
    const within = () => Math.min(bestScore - extra, own ? astray : elsewhere) / metres;
    if (box[0] - x > within() || x - box[2] > within() || box[1] - y > within() || y - box[3] > within()) return;
    for (let s = 0; s < along.length - 1; s++) {
      const [ax, ay, dx, dy] = [xy[s * 2], xy[s * 2 + 1], xy[s * 2 + 2] - xy[s * 2], xy[s * 2 + 3] - xy[s * 2 + 1]];
      const length = Math.hypot(dx, dy);
      if (!length) continue;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (length * length)));
      const off = Math.hypot(ax + dx * t - x, ay + dy * t - y) * metres;
      if (off + extra >= bestScore || (!own && off > elsewhere)) continue;
      bestScore = off + extra;
      best = { corridor: id, segment: s, t, x: ax + dx * t, y: ay + dy * t, along: along[s] + length * t, off, heading: bearingOf(dx, dy) };
    }
  });
  return best;
}

/** The nearest point of every segment within `far` world pixels of a point, of corridors of the modes asked for; `heading` in radians, y growing south. */
export function cornersNear(network: SnapNetwork, [x, y]: [number, number], far: number, wanted: (mode: TransitMode) => boolean) {
  const found: { corridor: number; along: number; off: number; heading: number }[] = [];
  const seen = new Set<number>();
  const span = Math.ceil(far / cell);
  const [gx, gy] = [Math.floor(x / cell), Math.floor(y / cell)];
  for (let i = gx - span; i <= gx + span; i++)
    for (let j = gy - span; j <= gy + span; j++) {
      const list = cellAt(network, i, j) ?? [];
      for (let k = 0; k < list.length; k += 2) {
        const [c, s] = [list[k], list[k + 1]];
        const id = c * 100_000 + s;
        if (seen.has(id)) continue;
        seen.add(id);
        const { mode, xy, along } = network.corridors[c];
        if (!wanted(mode)) continue;
        const [ax, ay, dx, dy] = [xy[s * 2], xy[s * 2 + 1], xy[s * 2 + 2] - xy[s * 2], xy[s * 2 + 3] - xy[s * 2 + 1]];
        const length = Math.hypot(dx, dy);
        if (!length) continue;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (length * length)));
        const off = Math.hypot(ax + dx * t - x, ay + dy * t - y);
        if (off <= far) found.push({ corridor: c, along: along[s] + length * t, off, heading: Math.atan2(dy, dx) });
      }
    }
  return found;
}

/** A way along the network: x, y pairs, and each point's shift sideways, in strands, as x, y pairs. */
export type Way = { points: number[]; shifts: number[]; length: number };

/** A line's shift on a corridor: its strand's, or the bundle's middle where it isn't on it. */
function shiftOn(corridor: Corridor, line: string) {
  const bar = `|${line}|`;
  const slot = corridor.strands.findIndex((strand) => strand.includes(bar));
  return slot < 0 ? corridor.middle : corridor.shifts[slot];
}

/** The right of segment s of a corridor, as a unit step (y grows south). */
function normalOf(corridor: Corridor, s: number): [number, number] {
  const { xy } = corridor;
  const dx = xy[s * 2 + 2] - xy[s * 2];
  const dy = xy[s * 2 + 3] - xy[s * 2 + 1];
  const length = Math.hypot(dx, dy) || 1;
  return [-dy / length, dx / length];
}

/** The right at point i of a corridor, between the segments either side. */
function normalAt(corridor: Corridor, i: number): [number, number] {
  const last = corridor.along.length - 1;
  const before = normalOf(corridor, Math.max(0, i - 1));
  const after = normalOf(corridor, Math.min(last - 1, i));
  const x = before[0] + after[0];
  const y = before[1] + after[1];
  const length = Math.hypot(x, y);
  return length > 1e-9 ? [x / length, y / length] : after;
}

/** The segment `along` lies on. */
function segmentAt(corridor: Corridor, along: number) {
  const a = corridor.along;
  let low = 0;
  let high = a.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (a[mid] <= along) low = mid;
    else high = mid;
  }
  return low;
}

/** Adds the stretch of a corridor from `from` to `to` (along it, either way) to a way, a line's strand shifted. */
function addStretch(way: Way, corridor: Corridor, from: number, to: number, line: string) {
  const shift = shiftOn(corridor, line);
  const push = (x: number, y: number, normal: [number, number]) => {
    way.points.push(x, y);
    way.shifts.push(normal[0] * shift, normal[1] * shift);
  };
  const pointAt = (along: number) => {
    const s = segmentAt(corridor, along);
    const span = corridor.along[s + 1] - corridor.along[s];
    const t = span > 0 ? Math.max(0, Math.min(1, (along - corridor.along[s]) / span)) : 0;
    const { xy } = corridor;
    push(xy[s * 2] + (xy[s * 2 + 2] - xy[s * 2]) * t, xy[s * 2 + 1] + (xy[s * 2 + 3] - xy[s * 2 + 1]) * t, normalOf(corridor, s));
  };
  pointAt(from);
  const { along, xy } = corridor;
  if (to >= from) {
    for (let i = 0; i < along.length; i++)
      if (along[i] > from && along[i] < to) push(xy[i * 2], xy[i * 2 + 1], normalAt(corridor, i));
  } else {
    for (let i = along.length - 1; i >= 0; i--)
      if (along[i] < from && along[i] > to) push(xy[i * 2], xy[i * 2 + 1], normalAt(corridor, i));
  }
  pointAt(to);
  way.length += Math.abs(to - from);
}

/**
 * The way along the network from one place to another for a line's
 * vehicle, no longer than `limit` world pixels, or null if there's none:
 * along the one corridor both are on, or the shortest through the
 * junctions between, by corridors of the same mode, its own line's first.
 */
export function wayBetween(network: SnapNetwork, a: Snap, b: Snap, line: string, limit: number): Way | null {
  const way: Way = { points: [], shifts: [], length: 0 };
  const first = network.corridors[a.corridor];
  const target = network.corridors[b.corridor];
  if (a.corridor === b.corridor) {
    if (Math.abs(b.along - a.along) > limit) return null;
    addStretch(way, first, a.along, b.along, line);
    return way;
  }
  const mode = first.mode;
  const total = (c: Corridor) => c.along[c.along.length - 1];
  // Dijkstra over the nodes, from either end of a's corridor.
  const cost = new Map<number, number>();
  const came = new Map<number, { corridor: number; from: number } | null>();
  const open: number[] = [];
  const reach = (node: number, value: number, via: { corridor: number; from: number } | null) => {
    if (value > limit || value >= (cost.get(node) ?? Infinity)) return;
    cost.set(node, value);
    came.set(node, via);
    open.push(node);
  };
  reach(first.ends[0], a.along, null);
  reach(first.ends[1], total(first) - a.along, null);
  let best = Infinity;
  let bestEnd = -1;
  let bestNode = -1;
  const done = new Set<number>();
  while (open.length) {
    let pick = 0;
    for (let i = 1; i < open.length; i++) if (cost.get(open[i])! < cost.get(open[pick])!) pick = i;
    const node = open.splice(pick, 1)[0];
    if (done.has(node)) continue;
    done.add(node);
    const here = cost.get(node)!;
    if (here >= best) break;
    for (const [end, rest] of [
      [0, b.along],
      [1, total(target) - b.along],
    ] as const)
      if (target.ends[end] === node && here + rest < best) {
        best = here + rest;
        bestEnd = end;
        bestNode = node;
      }
    for (const c of network.nodes[node]) {
      if (c === a.corridor || c === b.corridor) continue;
      const corridor = network.corridors[c];
      if (corridor.mode !== mode) continue;
      const next = corridor.ends[0] === node ? corridor.ends[1] : corridor.ends[0];
      // Other lines' corridors a little dearer, so a line keeps to its own.
      reach(next, here + total(corridor) * (carries(corridor, line) ? 1 : 1.2), { corridor: c, from: node });
    }
  }
  if (bestNode < 0 || best > limit) return null;
  // Back from b's corridor to a's.
  const chain: { corridor: number; from: number; to: number }[] = [];
  let node = bestNode;
  for (let via = came.get(node); via; via = came.get(node)) {
    chain.unshift({ corridor: via.corridor, from: via.from, to: node });
    node = via.from;
  }
  addStretch(way, first, a.along, first.ends[0] === node && (first.ends[1] !== node || a.along < total(first) / 2) ? 0 : total(first), line);
  for (const step of chain) {
    const corridor = network.corridors[step.corridor];
    const forward = corridor.ends[0] === step.from;
    addStretch(way, corridor, forward ? 0 : total(corridor), forward ? total(corridor) : 0, line);
  }
  addStretch(way, target, bestEnd === 0 ? 0 : total(target), b.along, line);
  return way;
}

/** A stretch gone along a corridor, from one place along it to another: back, where `to` is the less. */
type Stretch = { corridor: number; from: number; to: number };

/** Which way a corridor runs at one of its ends, gone along forward or back. */
function headingAtEnd({ xy, along }: Corridor, first: boolean, forward: boolean) {
  const a = first ? 0 : along.length - 2;
  const heading = bearingOf(xy[a * 2 + 2] - xy[a * 2], xy[a * 2 + 3] - xy[a * 2 + 1]);
  return forward ? heading : (heading + 180) % 360;
}

/**
 * The track on from a place, the way `heading` points, for `far` world
 * pixels or to where it ends. At a junction it goes on along a corridor of
 * its mode, one the line runs if there is, and the straightest.
 */
function stretchesOn(network: SnapNetwork, snap: Snap, heading: number, line: string, far: number): Stretch[] {
  const stretches: Stretch[] = [];
  let at = snap.corridor;
  let from = snap.along;
  let forward = turnBetween(heading, snap.heading) <= 90;
  let left = far;
  // As many corridors as could be, should some have no length.
  for (let step = 0; step < 100; step++) {
    const corridor = network.corridors[at];
    const end = forward ? corridor.along[corridor.along.length - 1] : 0;
    const length = Math.min(left, Math.abs(end - from));
    stretches.push({ corridor: at, from, to: length < left ? end : from + (forward ? length : -length) });
    left -= length;
    if (left <= 0) break;
    const arrived = headingAtEnd(corridor, !forward, forward);
    const node = corridor.ends[forward ? 1 : 0];
    let best: { corridor: number; forward: boolean } | null = null;
    let bestScore = Infinity;
    for (const id of network.nodes[node]) {
      const next = network.corridors[id];
      if (id === at || next.mode !== corridor.mode) continue;
      const own = carries(next, line);
      for (const first of [true, false]) {
        if (next.ends[first ? 0 : 1] !== node) continue;
        const turn = turnBetween(arrived, headingAtEnd(next, first, first));
        // Its own line may turn a street's corner; another's goes on, or not at all.
        if (turn > (own ? 100 : 60)) continue;
        const score = turn - (own ? 180 : 0);
        if (score < bestScore) {
          bestScore = score;
          best = { corridor: id, forward: first };
        }
      }
    }
    if (!best) break;
    ({ corridor: at, forward } = best);
    const next = network.corridors[at].along;
    from = forward ? 0 : next[next.length - 1];
  }
  return stretches;
}

/** The track on from a place (`stretchesOn`), as x, y pairs from the place itself. */
export function onward(network: SnapNetwork, snap: Snap, heading: number, line: string, far: number): number[] {
  const way: Way = { points: [], shifts: [], length: 0 };
  for (const { corridor, from, to } of stretchesOn(network, snap, heading, line, far)) addStretch(way, network.corridors[corridor], from, to, line);
  return way.points;
}

/** The difference between two headings, in degrees, 0 to 180. */
export const turnBetween = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

/** A line's shift onto its strand at a place on the network, in strands, as an x, y step. */
export function shiftAt(network: SnapNetwork, snap: Snap, line: string): [number, number] {
  const corridor = network.corridors[snap.corridor];
  const shift = shiftOn(corridor, line);
  const [x, y] = normalOf(corridor, snap.segment);
  return [x * shift, y * shift];
}
