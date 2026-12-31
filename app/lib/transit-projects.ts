/**
 * Which of Planfri's projects made each stretch of the transit network:
 * Follobanen's track is the project Follobanen's. A project is drawn by
 * hand, a few points or a few hundred, tens of metres off the track and
 * more in the bends, and often beside another line (Follobanen leaves Oslo
 * along Østfoldbanen); the network is drawn from OpenStreetMap's tracks. So
 * a drawing is followed along the network as a trip's positions are
 * matched to a map: every few metres of it could be on any corridor of its
 * kind nearby, or on none, and the way through them all that costs least,
 * for how far off it is, how it's turned and whether one corridor goes on
 * into the next, is the track it's of.
 *
 * Worked out in the browser from the projects as they are, so one added or
 * drawn anew is found at once: in a worker (transit-worker.ts), and what's
 * asked of them on the page. Pure: the network is transit-snap.ts's.
 */
import type { ListProject, Point } from "./data";
import type { TransitMode, TransitRailways } from "./transit";
import { cornersNear, metresPerPixel, type SnapNetwork, worldPoint } from "./transit-snap";
import { projectsAlong } from "./transit-routes";

/** What of a project its track is found by. */
export type Drawing = Pick<ListProject, "id" | "categories" | "geometry" | "geometryType" | "programme">;

/** What each category's projects are built for. */
const modesOf: Record<string, TransitMode[]> = { Jernbane: ["rail"], "T-bane": ["metro"], Sporvei: ["tram"] };
/** Whether a project may have a track: a line, of something that runs on rails. */
export const mayHaveTrack = ({ categories, geometry, geometryType, programme }: Drawing) =>
  !programme && geometryType === "line" && geometry.length > 1 && categories.some((category) => category in modesOf);

/** A stretch of a corridor (its place among the network's), from and to so far along it, in world pixels. */
export type TrackPiece = { corridor: number; from: number; to: number };
/** A project's track: what of the network it's drawn along. */
export type ProjectTrack = {
  id: string;
  pieces: TrackPiece[];
  /** How much track it is, in metres, and how much of the drawing is on it, 0 to 1. */
  length: number;
  share: number;
};

/** A drawing is read this often, in metres, a long one less: as many steps at most. */
const step = 40;
const mostSteps = 700;
/** Track further off than this isn't it, in metres; nor track turned more than this from it, in degrees. */
const reach = 220;
const turned = 42;
/**
 * What a step costs: for each `offBy` metres off the track; on no track; for
 * leaving or joining the network; for each `detour` metres the network's
 * way is longer or shorter than the drawing's; and for a leap to track that
 * isn't joined to it.
 */
const cost = { offBy: 50, none: 4, leave: 6, detour: 60, leap: 14, turn: 1.5 };
/** Junctions are looked through this far for how one corridor goes on into another, in metres. */
const throughJunctions = 700;
/** A stretch the drawing strays from the track is still the track's, up to this long, if the track goes on as far as the drawing does. */
const strays = 4000;
/** What's left in one run is at least this long, in metres, or this much of the drawing. */
const shortestRun = 300;
const leastOfDrawing = 0.3;

type Sample = { x: number; y: number; /** Which way it goes, in radians. */ way: number; /** Metres from the one before. */ on: number };
type State = { corridor: number; along: number; off: number; price: number };

/** The drawing every few metres, in world pixels. */
function samplesOf(points: [number, number][], metres: number): Sample[] {
  const out: Sample[] = [];
  const whole = points.reduce((sum, [x, y], i) => (i ? sum + Math.hypot(x - points[i - 1][0], y - points[i - 1][1]) * metres : 0), 0);
  const every = Math.max(step, whole / mostSteps);
  const last = { x: NaN, y: NaN };
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1];
    const [dx, dy] = [points[i][0] - ax, points[i][1] - ay];
    const length = Math.hypot(dx, dy) * metres;
    if (length < 0.5) continue;
    const parts = Math.max(1, Math.round(length / every));
    for (let k = out.length ? 1 : 0; k <= parts; k++) {
      const [x, y] = [ax + (dx * k) / parts, ay + (dy * k) / parts];
      out.push({ x, y, way: Math.atan2(dy, dx), on: out.length ? Math.hypot(x - last.x, y - last.y) * metres : 0 });
      Object.assign(last, { x, y });
    }
  }
  return out;
}

/** How far apart two directions are, whichever way each is run, in degrees: 0 to 90. */
const apart = (a: number, b: number) => {
  const d = Math.abs((((a - b) * 180) / Math.PI) % 180);
  return Math.min(d, 180 - d);
};

/** The way from one node to those near it along corridors of a mode: how far, and by which corridor from where. */
type Reached = Map<number, { far: number; by: number; from: number }>;

/** Finds projects' tracks in a network; what's been worked out of its junctions is kept between them. */
export function trackFinder(network: SnapNetwork) {
  const { corridors, nodes } = network;
  const lengthOf = (corridor: number) => corridors[corridor].along[corridors[corridor].along.length - 1];
  const around = new Map<string, Reached>();
  const from = (node: number, mode: TransitMode, limit: number) => {
    const key = `${node} ${mode}`;
    let reached = around.get(key);
    if (reached) return reached;
    around.set(key, (reached = new Map([[node, { far: 0, by: -1, from: -1 }]])));
    const open = [node];
    while (open.length) {
      open.sort((a, b) => reached!.get(b)!.far - reached!.get(a)!.far);
      const at = open.pop()!;
      const { far } = reached.get(at)!;
      for (const by of nodes[at]) {
        if (corridors[by].mode !== mode) continue;
        const next = corridors[by].ends[0] === at ? corridors[by].ends[1] : corridors[by].ends[0];
        const total = far + lengthOf(by);
        if (total > limit || total >= (reached.get(next)?.far ?? Infinity)) continue;
        reached.set(next, { far: total, by, from: at });
        open.push(next);
      }
    }
    return reached;
  };

  /** The network's way between two places on it: how long, and by which nodes; null if they aren't joined nearby. */
  const between = (a: State, b: State, limit: number) => {
    if (a.corridor === b.corridor) return { far: Math.abs(a.along - b.along), out: -1, in: -1 };
    const [first, last] = [corridors[a.corridor], corridors[b.corridor]];
    if (first.mode !== last.mode) return null;
    let best: { far: number; out: number; in: number } | null = null;
    for (const out of [0, 1]) {
      const leaving = out ? lengthOf(a.corridor) - a.along : a.along;
      const reached = from(first.ends[out], first.mode, limit);
      for (const into of [0, 1]) {
        const through = reached.get(last.ends[into]);
        if (!through) continue;
        const far = leaving + through.far + (into ? lengthOf(b.corridor) - b.along : b.along);
        if (!best || far < best.far) best = { far, out: first.ends[out], in: last.ends[into] };
      }
    }
    return best;
  };

  function trackOf(project: Drawing): ProjectTrack | null {
    if (!mayHaveTrack(project)) return null;
    const modes = new Set(project.categories.flatMap((category) => modesOf[category] ?? []));
    const metres = metresPerPixel(project.geometry[project.geometry.length >> 1][0]);
    const samples = samplesOf(project.geometry.map(([lat, lng]) => worldPoint(lat, lng)), metres);
    if (samples.length < 2) return null;
    const limit = throughJunctions / metres;

    // What each step could be on: the nearest of each corridor, and none.
    const states = samples.map(({ x, y, way }): State[] => {
      const nearest = new Map<number, State>();
      for (const { corridor, along, off, heading } of cornersNear(network, [x, y], reach / metres, (mode) => modes.has(mode))) {
        const turn = apart(way, heading);
        if (turn > turned) continue;
        const price = (off * metres) / cost.offBy + (turn / turned) * cost.turn;
        const known = nearest.get(corridor);
        if (!known || price < known.price) nearest.set(corridor, { corridor, along, off, price });
      }
      return [{ corridor: -1, along: 0, off: 0, price: cost.none }, ...nearest.values()];
    });

    // The way through them that costs least.
    let totals = states[0].map(({ price }) => price);
    const came: Int16Array[] = [new Int16Array(states[0].length)];
    for (let i = 1; i < samples.length; i++) {
      const drawn = samples[i].on;
      const before = states[i - 1];
      const next = states[i].map(() => Infinity);
      const via = new Int16Array(states[i].length);
      states[i].forEach((to, t) => {
        before.forEach((at, a) => {
          let change = 0;
          if (at.corridor < 0 !== to.corridor < 0) change = cost.leave;
          else if (to.corridor >= 0) {
            const way = between(at, to, limit);
            change = way ? Math.min(cost.leap, Math.abs(way.far * metres - drawn) / cost.detour + (at.corridor === to.corridor ? 0 : 0.4)) : cost.leap;
          }
          const total = totals[a] + change + to.price;
          if (total < next[t]) {
            next[t] = total;
            via[t] = a;
          }
        });
      });
      totals = next;
      came.push(via);
    }
    const path: State[] = [];
    let at = totals.indexOf(Math.min(...totals));
    for (let i = samples.length - 1; i >= 0; i--) {
      path[i] = states[i][at];
      at = came[i][at];
    }

    // What of the network it goes along, run by run.
    type Run = { pieces: TrackPiece[]; drawn: number; first: number; last: number };
    const runs: Run[] = [];
    let run: Run | null = null;
    const add = (pieces: TrackPiece[], a: State, b: State, far: number) => {
      const way = between(a, b, far);
      if (!way) return false;
      const put = (corridor: number, one: number, other: number) => pieces.push({ corridor, from: Math.min(one, other), to: Math.max(one, other) });
      if (a.corridor === b.corridor) put(a.corridor, a.along, b.along);
      else {
        put(a.corridor, a.along, way.out === corridors[a.corridor].ends[0] ? 0 : lengthOf(a.corridor));
        put(b.corridor, b.along, way.in === corridors[b.corridor].ends[0] ? 0 : lengthOf(b.corridor));
        const reached = from(way.out, corridors[a.corridor].mode, far);
        for (let node = way.in; node !== way.out; ) {
          const { by, from: prior } = reached.get(node)!;
          put(by, 0, lengthOf(by));
          node = prior;
        }
      }
      return true;
    };
    path.forEach((state, i) => {
      const before = path[i - 1];
      if (state.corridor < 0) return void (run = null);
      if (run && before?.corridor >= 0 && add(run.pieces, before, state, limit)) {
        run.drawn += samples[i].on;
        run.last = i;
        return;
      }
      // Come back from a stray: the track between is its own, if it goes on as the drawing does.
      const prior = runs.at(-1);
      if (prior && prior.last < i) {
        const drawn = samples.slice(prior.last + 1, i + 1).reduce((sum, { on }) => sum + on, 0);
        const [a, b] = [path[prior.last], state];
        const way = drawn <= strays && a.corridor === b.corridor ? between(a, b, limit) : null;
        if (way && Math.abs(way.far * metres - drawn) <= Math.max(150, drawn * 0.2)) {
          add(prior.pieces, a, b, limit);
          prior.drawn += drawn;
          prior.last = i;
          run = prior;
          return;
        }
      }
      runs.push((run = { pieces: [], drawn: 0, first: i, last: i }));
    });

    const total = samples.reduce((sum, { on }) => sum + on, 0);
    const kept = runs.filter(({ drawn }) => drawn >= Math.min(shortestRun, total * leastOfDrawing));
    const pieces = joined(kept.flatMap((each) => each.pieces));
    if (!pieces.length) return null;
    return {
      id: project.id,
      pieces,
      length: pieces.reduce((sum, piece) => sum + (piece.to - piece.from), 0) * metres,
      share: kept.reduce((sum, { drawn }) => sum + drawn, 0) / total,
    };
  }
  return { trackOf };
}

/** Pieces of the same corridor that meet, as one. */
function joined(pieces: TrackPiece[]) {
  const by = new Map<number, TrackPiece[]>();
  for (const piece of pieces) by.set(piece.corridor, [...(by.get(piece.corridor) ?? []), piece]);
  const out: TrackPiece[] = [];
  for (const own of by.values()) {
    own.sort((a, b) => a.from - b.from);
    let last: TrackPiece | null = null;
    for (const piece of own) {
      if (last && piece.from <= last.to + 1e-9) last.to = Math.max(last.to, piece.to);
      else if (piece.to > piece.from || own.length === 1) out.push((last = { ...piece }));
    }
  }
  return out.filter(({ from, to }) => to > from);
}

// ---------------------------------------------------------------------------
// What the map and its panels ask of them.

/** A corridor as transit-network.ts reads it, as far as this needs: in the network's order. */
type Corridor = { id: number; section: number | null; points: ArrayLike<number>; box: readonly number[]; strands: { lines: string[] }[] };
/** A stretch between two stations, as the map picks it (`TransitSection`): on which entry of sections.json, where it was pressed, and its ends. */
type Stretch = { corridor: number; point: Point; ends: { point: Point }[] };

/** Not finished, a project is on a stretch only if this much of its drawing is on track there is: else it's a new line beside it. */
const plannedShare = 0.3;
/** Drawn on track this much, where it lies is known: it isn't looked for by how near it's drawn too. */
const settled = 0.9;
/** A project's track ends within this of a place that's still on it, in metres: drawings end short of a station, or past it. */
const slack = 80;
/** A station's on a project's track within this of it, in metres. */
const atStation = 200;

/** A line runs along a project that shares this much of its track, in metres, or as much of it as a drawing needs: more than the way into a station. */
const runsAlong = 5000;

/** As they're told of a place: the one that made it first. The shortest is the one most of it: a tunnel's own project before the whole line's electrification. */
const made = (a: Found, b: Found) => order(a.project) - order(b.project) || a.track.length - b.track.length || b.project.year.localeCompare(a.project.year);
const order = ({ status }: ListProject) => ({ completed: 0, construction: 1, planned: 2, proposed: 3 })[status];
type Found = { project: ListProject; track: ProjectTrack };

/** The nearest place to a point on each leg of a corridor, in world pixels: how far along it, and how far off. */
function* legsOff({ points }: Corridor, x: number, y: number) {
  let far = 0;
  for (let i = 2; i < points.length; i += 2) {
    const ax = points[i - 2];
    const ay = points[i - 1];
    const dx = points[i] - ax;
    const dy = points[i + 1] - ay;
    const length = Math.hypot(dx, dy);
    const t = length ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (length * length))) : 0;
    yield { along: far + length * t, off: Math.hypot(ax + dx * t - x, ay + dy * t - y) };
    far += length;
  }
}
/** How far along a corridor one of its points is. */
function alongAt({ points }: Corridor, index: number) {
  let far = 0;
  for (let i = 1; i <= index; i++) far += Math.hypot(points[i * 2] - points[i * 2 - 2], points[i * 2 + 1] - points[i * 2 - 1]);
  return far;
}

/** The projects found on the network, by place, line and station. */
export function projectTracks(corridors: readonly Corridor[], railways: TransitRailways, found: Found[], projects: readonly ListProject[]) {
  const bySection = new Map<number, number[]>();
  corridors.forEach(({ section }, index) => {
    if (section !== null) bySection.set(section, [...(bySection.get(section) ?? []), index]);
  });
  const on = new Map<number, (Found & { piece: TrackPiece })[]>();
  for (const each of found) {
    if (each.project.status !== "completed" && each.track.share < plannedShare) continue;
    for (const piece of each.track.pieces) on.set(piece.corridor, [...(on.get(piece.corridor) ?? []), { ...each, piece }]);
  }
  const known = new Map(found.map((each) => [each.project.id, each]));
  // Those with a place on the network of their own; the rest go by how near they're drawn.
  const loose = projects.filter(({ id }) => (known.get(id)?.track.share ?? 0) < settled);
  const unique = (list: Found[]) => [...new Map(list.map((each) => [each.project.id, each])).values()];

  /** The nearest place to a point on one of a corridor's pieces, by its entry in sections.json. */
  const placeOn = (section: number, [lat, lng]: Point) => {
    const [x, y] = worldPoint(lat, lng);
    let best: { corridor: number; along: number; off: number } | null = null;
    for (const corridor of bySection.get(section) ?? [])
      for (const leg of legsOff(corridors[corridor], x, y)) if (!best || leg.off < best.off) best = { corridor, ...leg };
    return best;
  };
  const at = (section: number, point: Point) => {
    const place = placeOn(section, point);
    if (!place) return [];
    const near = slack / metresPerPixel(point[0]);
    return unique((on.get(place.corridor) ?? []).filter(({ piece }) => place.along >= piece.from - near && place.along <= piece.to + near)).sort(made);
  };
  const self = {
    /** The finished project that made the track at a place, or null; `section` as the map gives it. */
    madeBy(section: number, point: Point): ListProject | null {
      const [first] = at(section, point);
      return first?.project.status === "completed" ? first.project : null;
    },
    /** The projects at the pressed place of a stretch, the one that made it first; then the others on it. */
    on({ corridor: section, point, ends }: Stretch): { here: ListProject[]; along: ListProject[] } {
      const here = at(section, point).map(({ project }) => project);
      const place = placeOn(section, point);
      if (!place) return { here, along: [] };
      const [a, b] = ends.map((end) => placeOn(section, end.point)?.along ?? place.along);
      const [from, to] = [Math.min(a, b, place.along), Math.max(a, b, place.along)];
      const enough = Math.min(shortestRun / metresPerPixel(point[0]), (to - from) * 0.25);
      const along = unique((on.get(place.corridor) ?? []).filter(({ piece }) => Math.min(piece.to, to) - Math.max(piece.from, from) >= enough)).sort(made);
      return { here, along: along.map(({ project }) => project).filter(({ id }) => !here.some((project) => project.id === id)) };
    },
    /** Those along a line's own track, wherever it runs; and those not on any, drawn near its stations. */
    alongLine(line: string, stops: Point[]): ListProject[] {
      const own = found.filter(({ track, project }) => {
        if (project.status !== "completed" && track.share < plannedShare) return false;
        const metres = metresPerPixel(project.center[0]);
        const shared = track.pieces.reduce((sum, { corridor, from, to }) => (corridors[corridor].strands.some(({ lines }) => lines.includes(line)) ? sum + to - from : sum), 0) * metres;
        return shared >= Math.min(runsAlong, track.length * leastOfDrawing);
      });
      return byStanding([...own.map(({ project }) => project), ...projectsAlong(stops, loose)]);
    },
    /** Those whose track passes a station; and those not on any, drawn near it. */
    atStation(point: Point): ListProject[] {
      const metres = metresPerPixel(point[0]);
      const [x, y] = worldPoint(...point);
      const far = atStation / metres;
      const own = [...on].flatMap(([corridor, pieces]) => {
        const { box } = corridors[corridor];
        if (x < box[0] - far || x > box[2] + far || y < box[1] - far || y > box[3] + far) return [];
        const near = [...legsOff(corridors[corridor], x, y)].filter(({ off }) => off <= far);
        return pieces.filter(({ piece }) => near.some(({ along }) => along >= piece.from - slack / metres && along <= piece.to + slack / metres));
      });
      return byStanding([...unique(own).map(({ project }) => project), ...projectsAlong([point], loose)]);
    },
    /** The railway a place is on (Østfoldbanen), if it has a name. */
    railwayAt(section: number, point: Point): string | null {
      const place = placeOn(section, point);
      if (!place) return null;
      const corridor = corridors[place.corridor];
      return railways.find(([, edge, from, to]) => edge === corridor.id && place.along >= alongAt(corridor, from) && place.along <= alongAt(corridor, to))?.[0] ?? null;
    },
    /** A project's track as the renderer draws it: each corridor's id, and how far along it from and to. */
    pieces: (id: string): [id: number, from: number, to: number][] | null => known.get(id)?.track.pieces.map(({ corridor, from, to }) => [corridors[corridor].id, from, to]) ?? null,
    /** Whether a project's whole drawing is on track there is, near enough: that track can stand for it. */
    isWhole: (id: string) => (known.get(id)?.track.share ?? 0) >= settled,
    statusOf: (id: string) => known.get(id)?.project.status ?? "completed",
    /** How much track a project made, in metres. */
    lengthOf: (id: string) => known.get(id)?.track.length ?? null,
  };
  return self;
}
export type ProjectTracks = ReturnType<typeof projectTracks>;

/** Each once: being built first, then planned, proposed and done, by when they're done. */
const byStanding = (list: ListProject[]) => {
  const standing = ({ status }: ListProject) => ({ construction: 0, planned: 1, proposed: 2, completed: 3 })[status];
  return [...new Map(list.map((project) => [project.id, project])).values()].sort((a, b) => standing(a) - standing(b) || a.year.localeCompare(b.year) || a.title.localeCompare(b.title, "nb"));
};
