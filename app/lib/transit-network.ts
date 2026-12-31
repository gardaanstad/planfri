/**
 * The transit layer's files read into what draws and answers for them: its
 * corridors, its stations and names, the speed view's stretches and the
 * railways being built, in the map's world pixels (zoom 0's, 256 across).
 * Read by the renderer, in its worker, and by the page, for the pointer and
 * the live vehicles: each its own copy, from the browser's one download.
 */
import { retrying } from "./retrying";
import { transitFiles, type TransitFile, type TransitFar, type TransitHistory, type TransitMode, type TransitRailways } from "./transit";
import type { TransitPacked } from "./transit-pack";

type WorldBox = [x0: number, y0: number, x1: number, y1: number];
function boxOf(points: number[]): WorldBox {
  const box: WorldBox = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i += 2) {
    box[0] = Math.min(box[0], points[i]);
    box[1] = Math.min(box[1], points[i + 1]);
    box[2] = Math.max(box[2], points[i]);
    box[3] = Math.max(box[3], points[i + 1]);
  }
  return box;
}

/**
 * Where the junctions at a corridor's ends leave its strands
 * (transit-build.ts's `jointsOf`): its bundle's shift there, in strands,
 * easing to none over `reach` metres; and how far each strand lies from its
 * slot besides, coming in over a reach of its own.
 */
export type Joints = { reach: number; ends: [{ shift: number; reach: number; moved: number[] }, { shift: number; reach: number; moved: number[] }] };
function jointsOf(told: string): Joints {
  const [bundle, ...strands] = told.split("|").map((list) => (list ? list.split(",").map(Number) : []));
  const end = (at: number) => ({ shift: bundle[at + 1], reach: strands[at][0] ?? 0, moved: strands[at].slice(1) });
  return { reach: bundle[0], ends: [end(0), end(1)] };
}

/** A stretch of track or water, and what runs it. */
export type Corridor = {
  id: number;
  mode: TransitMode;
  /** The bundle's shift from its own middle, in strands. */
  shift: number;
  /** Its strands, left to right: each one's place from the middle (in strands), colour and lines. */
  strands: { at: number; color: string; lines: string[] }[];
  /** Its points on the world, x and y in turn, and the box they lie in. */
  points: number[];
  box: WorldBox;
  /** Its lines' badge (`code~hex,…`), where it's long enough to carry one. */
  badge: string | null;
  /** Trips a weekday, both ways; 0 where they aren't counted. */
  trips: number;
  /** Its entry in sections.json. */
  section: number | null;
  /** On the first of the parts a corridor is cut into, a joint at either end: where its strands lie all along it. The parts each have them at one place, in steps. */
  joints: Joints | null;
  /** At rest, the year this much of it opened, and the year it closed, where they're told (gl-map/transit/layer.ts's `stretches`). */
  opened?: number;
  closed?: number;
};

/** A station, or a station's name. */
export type StationPoint = {
  id: number;
  /** The stop place departures are read for. */
  stop: string;
  name: string;
  mode: TransitMode;
  /** From 1, a small stop, to 4, a hub. */
  rank: number;
  /** The zoom it shows from. */
  from: number;
  /** How many strands its pill lies across, and their bundle's shift. */
  strands: number;
  shift: number;
  /** Its corridor's bearing, in degrees. */
  bearing: number;
  /** The year its track opened, where that's told. */
  opened?: number;
  /** A project's name rather than a station's: its ink, how much room what it names takes about its place (px), and how soon it's placed among them. */
  title?: { ink: string; room: number; first: number; /** How broad it is where it's drawn to scale, in world pixels. */ across?: number };
  x: number;
  y: number;
};

/** A stretch of one speed limit, or of a railway being built. */
export type Stretch = {
  mode: TransitMode;
  /** Its limit (km/t; 0 unknown): on a railway being built, the one it's built for. */
  speed: number;
  points: number[];
  box: WorldBox;
  section: number | null;
  /** Long enough for a plate with its limit. */
  plate: boolean;
  /** A railway being built: the line it's part of, and its name in OpenStreetMap. */
  line: number | null;
  name: string | null;
};

/** The world's pixels at zoom 0 for a place in 1e-5 degrees (map-view.ts's `worldOf`, without its page). */
const scale = 1e5;
function addWorld(points: number[], x: number, y: number) {
  const sin = Math.sin((y / scale) * (Math.PI / 180));
  points.push(((x / scale + 180) / 360) * 256, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * 256);
}

/** A file, read again after a failure, a little later each time, until it's in. */
async function read<T>(file: TransitFile, signal?: AbortSignal): Promise<T> {
  return retrying(async () => {
    const response = await fetch(transitFiles[file], { signal });
    if (!response.ok) throw new Error(`${transitFiles[file]}: ${response.status}`);
    return (await response.json()) as T;
  }, signal ?? new AbortController().signal);
}

/** Each feature of a packed file (transit-pack.ts): its properties, its points on the world, and its place among them. */
async function features<T>(file: TransitFile, make: (properties: Record<string, string | number>, points: number[], id: number) => T | null): Promise<T[]> {
  const { f, i = 0 } = await read<TransitPacked>(file);
  const out: T[] = [];
  let x = 0;
  let y = 0;
  f.forEach(([properties, steps], place) => {
    const points: number[] = [];
    for (let k = 0; k < steps.length; k += 2) addWorld(points, (x += steps[k]), (y += steps[k + 1]));
    const made = make(properties, points, i + place);
    if (made) out.push(made);
  });
  return out;
}

const listOf = (ids: string | number | undefined) => String(ids ?? "").split("|").filter(Boolean);

export const readCorridors = () =>
  features<Corridor>("edges", (p, points, id) => {
    if (points.length < 4) return null;
    const count = Number(p.n) || 1;
    const shift = Number(p.o) || 0;
    return {
      id,
      mode: p.m as TransitMode,
      shift,
      strands: Array.from({ length: count }, (_, slot) => ({
        at: slot - (count - 1) / 2 + shift + (Number(p[`d${slot}`]) || 0),
        color: String(p[`c${slot}`] ?? "#888888"),
        lines: listOf(p[`l${slot}`]),
      })),
      points,
      box: boxOf(points),
      badge: p.b ? String(p.b) : null,
      trips: Number(p.f) || 0,
      section: typeof p.h === "number" ? p.h : null,
      joints: p.j ? jointsOf(String(p.j)) : null,
    };
  });

export async function readStations() {
  const stations: StationPoint[] = [];
  const names: StationPoint[] = [];
  await features("marks", (p, [x, y], id) => {
    const point: StationPoint = {
      id,
      stop: String(p.p ?? ""),
      name: String(p.name ?? ""),
      mode: p.m as TransitMode,
      rank: Number(p.r) || 1,
      from: Number(p.z) || 0,
      strands: Math.max(1, Number(p.n) || 1),
      shift: Number(p.o) || 0,
      bearing: Number(p.a) || 0,
      x,
      y,
    };
    if (p.k === "s") stations.push(point);
    else if (p.k === "t") names.push(point);
    return null;
  });
  // A name lies clear of its station's pill, across the pill's own corridor.
  const at = new Map(stations.map((station) => [`${station.x} ${station.y} ${station.mode}`, station]));
  for (const name of names) {
    const station = at.get(`${name.x} ${name.y} ${name.mode}`);
    if (station) Object.assign(name, { bearing: station.bearing, shift: station.shift, strands: station.strands });
  }
  return { stations, names };
}

const stretch = (p: Record<string, string | number>, points: number[]): Stretch | null =>
  points.length < 4
    ? null
    : {
        mode: p.m as TransitMode,
        speed: Number(p.v) || 0,
        points,
        box: boxOf(points),
        section: typeof p.h === "number" ? p.h : null,
        plate: "t" in p,
        line: typeof p.c === "number" ? p.c : null,
        name: typeof p.n === "string" ? p.n : null,
      };
export const readRailways = () => read<TransitRailways>("railways");
/** The railways as they're drawn far out, their points on the world. */
export async function readFar(): Promise<{ opened: number; closed: number; points: number[] }[]> {
  let [x, y] = [0, 0];
  return (await read<TransitFar>("far")).map(([opened, closed, steps]) => {
    const points: number[] = [];
    for (let k = 0; k < steps.length; k += 2) addWorld(points, (x += steps[k]) * 10, (y += steps[k + 1]) * 10);
    return { opened, closed, points };
  });
}
export async function readHistory(): Promise<TransitHistory> {
  const history = await read<TransitHistory>("history");
  return {
    ...history,
    others: history.others.map(([opened, closed, steps, name, km, mode]) => {
      const points: number[] = [];
      let [x, y] = [0, 0];
      for (let k = 0; k < steps.length; k += 2) addWorld(points, (x += steps[k]), (y += steps[k + 1]));
      return [opened, closed, points, name, km, mode];
    }),
  };
}
export const readSpeeds = () => features("speeds", stretch);
export const readConstruction = () => features("construction", stretch);

/** A project's track runs to a station this near its end, in metres: drawings end short of them. */
const endsNear = 100;
/** A station is on a corridor this near it, in metres; those of lines beside it are further off. */
const isOn = 30;
/** Which of these stations, or their names, lie on pieces of the network: on the corridors they're of, between their ends. */
export function stationsOn<S extends Pick<StationPoint, "mode" | "x" | "y">>(stations: readonly S[], corridors: readonly Pick<Corridor, "id" | "mode" | "points">[], pieces: readonly (readonly [id: number, from: number, to: number])[]): S[] {
  const byId = new Map(corridors.map((corridor) => [corridor.id, corridor]));
  return stations.filter(({ mode, x, y }) => {
    // Metres to a world pixel, at the place's latitude.
    const metres = 40_075_016.686 / 256 / Math.cosh(Math.PI * (1 - y / 128));
    return pieces.some(([id, from, to]) => {
      const corridor = byId.get(id);
      if (corridor?.mode !== mode) return false;
      const { points } = corridor;
      const slack = endsNear / metres;
      let along = 0;
      for (let i = 2; i < points.length; i += 2) {
        const [ax, ay] = [points[i - 2], points[i - 1]];
        const [dx, dy] = [points[i] - ax, points[i + 1] - ay];
        const length = Math.hypot(dx, dy);
        const t = length ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length ** 2)) : 0;
        const at = along + t * length;
        if (at >= from - slack && at <= to + slack && Math.hypot(ax + dx * t - x, ay + dy * t - y) * metres <= isOn) return true;
        along += length;
      }
      return false;
    });
  });
}

/** A corridor's points from so far along it to so far, in world pixels. */
export function cutAlong(points: readonly number[], from: number, to: number): number[] {
  const out: number[] = [];
  let along = 0;
  for (let i = 2; i < points.length; i += 2) {
    const [ax, ay, bx, by] = [points[i - 2], points[i - 1], points[i], points[i + 1]];
    const length = Math.hypot(bx - ax, by - ay);
    const [start, end] = [Math.max(from, along), Math.min(to, along + length)];
    if (end > start || (!out.length && end === start && length)) {
      const point = (d: number) => [ax + ((bx - ax) * (d - along)) / length, ay + ((by - ay) * (d - along)) / length];
      if (!out.length) out.push(...point(start));
      out.push(...point(end));
    }
    along += length;
  }
  return out;
}
