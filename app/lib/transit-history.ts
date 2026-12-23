/**
 * When the railways, metros and trams there are today opened: a table of
 * sections, each by the stations along it (assets/transit-history.json, with
 * its sources), walked along the network from station to station onto its
 * corridors, stretch by stretch; and the track the network hasn't, most of
 * it gone, each by its own line. For the map to show the network as it stood in any year.
 * Pure; scripts/transit.ts and scripts/transit-history.ts read and write.
 */
import type { TransitFar, TransitHistory, TransitMode } from "./transit";

/**
 * A section that opened at one time, by today's stations along it: `Name`,
 * or `Name@lat,lon` where two share it. Where the track between two stations
 * is of several years (a tunnel through what the line went round), `parts`
 * say so, each from one place to another along it.
 */
export type OpenedSection = {
  mode: TransitMode;
  line: string;
  stations: string[];
  opened: number;
  parts?: { line: string; opened: number; from: [lat: number, lon: number]; to: [lat: number, lon: number] }[];
  source?: string;
  note?: string;
};
/** Track the network hasn't, by its own line (latitude and longitude): from when it opened to when its last passenger train ran, or still there (null), with no trains in the timetable the network's made from. A railway, where `mode` doesn't say. */
export type OtherRailway = { mode?: TransitMode; line: string; opened: number; closed: number | null; path: [lat: number, lon: number][]; source?: string; note?: string; rough?: boolean };
export type HistoryTable = { opened: OpenedSection[]; others: OtherRailway[] };

type EdgeFeature = { id?: number; properties: Record<string, string | number>; geometry: { type: string; coordinates: unknown } };
type Stretch = { corridor: number; from: number; to: number; length: number; ends: [number, number] };

const metres = ([ax, ay]: readonly number[], [bx, by]: readonly number[]) => {
  const across = Math.cos((((ay + by) / 2) * Math.PI) / 180);
  return Math.hypot((bx - ax) * across, by - ay) * 111_320;
};

const lengthOf = (points: [number, number][]) => points.reduce((sum, point, i) => sum + (i ? metres(points[i - 1], point) : 0), 0);
/** Track no section names is a link between those it joins up to this long, in metres; longer, it's a line someone is to look up. */
const longestLink = 4000;

/** What's told of a section that couldn't be walked: between which stations. */
export type Unwalked = { line: string; opened: number; from: string; to: string; why: string };

export function historyOf(edges: readonly EdgeFeature[], marks: readonly EdgeFeature[], table: HistoryTable): { history: TransitHistory; unwalked: Unwalked[] } {
  const corridors = edges.flatMap(({ id, properties, geometry }) =>
    id !== undefined && geometry.type === "LineString" && properties.m !== "ferry" ? [{ id, mode: properties.m as TransitMode, points: geometry.coordinates as [number, number][] }] : [],
  );
  const stations = marks.flatMap(({ id, properties, geometry }) =>
    (properties.k === "s" || properties.k === "t") && properties.m !== "ferry" && id !== undefined
      ? [{ id, station: properties.k === "s", mode: properties.m as TransitMode, name: String(properties.name), at: geometry.coordinates as [number, number] }]
      : [],
  );

  // Each corridor is cut at its stations, for a walk to begin and end at them.
  const nodes: { stretches: number[] }[] = [];
  const ends = new Map<string, number>();
  const nodeAt = (key: string) => {
    let node = ends.get(key);
    if (node === undefined) {
      ends.set(key, (node = nodes.length));
      nodes.push({ stretches: [] });
    }
    return node;
  };
  const stretches: Stretch[] = [];
  /** Where each station stands on its mode's corridors: the point of each, and its node. */
  const standing = new Map<number, { corridor: number; index: number; node: number }[]>();
  for (const { id, mode, points } of corridors) {
    const box = points.reduce((box, [x, y]) => [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);
    const cuts = new Map<number, number[]>();
    for (const [place, station] of stations.entries()) {
      const { at } = station;
      if (station.mode !== mode || at[0] < box[0] - 0.01 || at[0] > box[2] + 0.01 || at[1] < box[1] - 0.005 || at[1] > box[3] + 0.005) continue;
      let best = { index: -1, away: Infinity };
      for (let i = 1; i < points.length; i++) {
        const away = toSegment(at, points[i - 1], points[i]);
        if (away < best.away) best = { index: metres(at, points[i - 1]) <= metres(at, points[i]) ? i - 1 : i, away };
      }
      if (best.away > 60) continue;
      cuts.set(best.index, [...(cuts.get(best.index) ?? []), place]);
    }
    const last = points.length - 1;
    const nodeOf = (index: number) => nodeAt(index === 0 || index === last ? `${mode} ${points[index].join()}` : `${id} ${index}`);
    for (const [index, places] of cuts) for (const place of places) standing.set(place, [...(standing.get(place) ?? []), { corridor: id, index, node: nodeOf(index) }]);
    const at = [...new Set([0, ...cuts.keys(), last])].sort((a, b) => a - b);
    for (let k = 1; k < at.length; k++) {
      let length = 0;
      for (let i = at[k - 1] + 1; i <= at[k]; i++) length += metres(points[i - 1], points[i]);
      const between: [number, number] = [nodeOf(at[k - 1]), nodeOf(at[k])];
      for (const node of between) nodes[node].stretches.push(stretches.length);
      stretches.push({ corridor: id, from: at[k - 1], to: at[k], length, ends: between });
    }
  }

  const named = (mode: TransitMode, wanted: string) => {
    const [name, place] = wanted.split("@");
    const near = place?.split(",").map(Number);
    return stations.flatMap((station, at) =>
      station.mode === mode && station.name === name && (!near || metres(station.at, [near[1], near[0]]) < 1500) ? (standing.get(at) ?? []).map(({ node }) => node) : [],
    );
  };
  /** The shortest way from any of some nodes to any of others: its stretches in order, and whether each is gone through from its end. */
  const walk = (from: number[], to: number[]): { stretch: number; back: boolean }[] | null => {
    const goal = new Set(to);
    const reached = new Map<number, { far: number; by: number }>(from.map((node) => [node, { far: 0, by: -1 }]));
    const open = [...from];
    while (open.length) {
      open.sort((a, b) => reached.get(b)!.far - reached.get(a)!.far);
      const node = open.pop()!;
      const { far } = reached.get(node)!;
      if (goal.has(node)) {
        const way: { stretch: number; back: boolean }[] = [];
        for (let at = node, { by } = reached.get(at)!; by >= 0; by = reached.get(at)!.by) {
          const back = stretches[by].ends[0] === at;
          way.push({ stretch: by, back });
          at = stretches[by].ends[back ? 1 : 0];
        }
        return way.reverse();
      }
      for (const by of nodes[node].stretches) {
        const { ends, length } = stretches[by];
        const next = ends[0] === node ? ends[1] : ends[0];
        if (far + length >= (reached.get(next)?.far ?? Infinity)) continue;
        if (!reached.has(next) || !open.includes(next)) open.push(next);
        reached.set(next, { far: far + length, by });
      }
    }
    return null;
  };

  type Told = { year: number; line: string };
  /** When each corridor's segments opened, by the point each begins at. */
  const told = new Map(corridors.map(({ id, points }) => [id, new Array<Told | undefined>(points.length - 1)]));
  const pointsOf = new Map(corridors.map(({ id, points }) => [id, points]));
  const unwalked: Unwalked[] = [];
  for (const { mode, line, stations: along, opened, parts = [] } of table.opened) {
    // The section's segments, from its first station to its last.
    const segments: { corridor: number; at: number; middle: [number, number] }[] = [];
    for (let i = 1; i < along.length; i++) {
      const [from, to] = [named(mode, along[i - 1]), named(mode, along[i])];
      const way = from.length && to.length ? walk(from, to) : null;
      if (!way) unwalked.push({ line, opened, from: along[i - 1], to: along[i], why: !from.length ? `${along[i - 1]} isn't on the network` : !to.length ? `${along[i]} isn't on the network` : "no way between them" });
      for (const { stretch, back } of way ?? []) {
        const { corridor, from: first, to: last } = stretches[stretch];
        const points = pointsOf.get(corridor)!;
        const own = Array.from({ length: last - first }, (_, k) => first + k).map((at) => ({ corridor, at, middle: [(points[at][0] + points[at + 1][0]) / 2, (points[at][1] + points[at + 1][1]) / 2] as [number, number] }));
        segments.push(...(back ? own.reverse() : own));
      }
    }
    if (!segments.length) continue;
    const nearest = ([lat, lon]: [number, number]) => segments.reduce((best, { middle }, i) => (metres(middle, [lon, lat]) < metres(segments[best].middle, [lon, lat]) ? i : best), 0);
    const own: Told[] = segments.map(() => ({ year: opened, line }));
    for (const part of parts) {
      const [a, b] = [nearest(part.from), nearest(part.to)].sort((a, b) => a - b);
      own.fill({ year: part.opened, line: part.line }, a, b + 1);
    }
    // Track two sections name is the older's.
    segments.forEach(({ corridor, at }, i) => {
      const before = told.get(corridor)![at];
      if (!before || own[i].year < before.year) told.get(corridor)![at] = own[i];
    });
  }

  // What no section reaches, a curve between two lines, is as old as the younger of those it joins.
  const joining = new Map<string, Told[]>();
  const join = ([lon, lat]: [number, number], one: Told | undefined) => one && joining.set(`${lon} ${lat}`, [...(joining.get(`${lon} ${lat}`) ?? []), one]);
  for (const [corridor, own] of told) {
    const points = pointsOf.get(corridor)!;
    own.forEach((one, at) => {
      if (at === 0 || !own[at - 1]) join(points[at], one);
      if (at === own.length - 1 || !own[at + 1]) join(points[at + 1], one);
    });
  }
  for (const [corridor, own] of told) {
    const points = pointsOf.get(corridor)!;
    for (let from = 0; from < own.length; from++) {
      if (own[from]) continue;
      let to = from;
      while (to < own.length && !own[to]) to++;
      const ends = [points[from], points[to]].map((at) => joining.get(at.join(" "))?.reduce((oldest, one) => (one.year < oldest.year ? one : oldest)));
      const younger = ends.reduce((a, b) => (!a || (b && b.year > a.year) ? b : a));
      if (younger && lengthOf(points.slice(from, to + 1)) < longestLink) own.fill(younger, from, to);
      from = to;
    }
  }

  const lines = [...new Set([...told.values()].flatMap((own) => own.flatMap((one) => (one ? [one.line] : []))))].sort();
  const opened: TransitHistory["opened"] = [];
  // What opened when, a line at a time: how long it is, and where.
  const openings = new Map<string, TransitHistory["openings"][number]>();
  for (const [corridor, own] of told) {
    const points = pointsOf.get(corridor)!;
    own.forEach((one, at) => {
      if (!one) return;
      const line = lines.indexOf(one.line);
      const last = opened.at(-1);
      if (last && last[0] === corridor && last[2] === at && last[3] === one.year && last[4] === line) last[2] = at + 1;
      else opened.push([corridor, at, at + 1, one.year, line]);
      const key = `${one.year} ${line}`;
      let opening = openings.get(key);
      if (!opening) openings.set(key, (opening = [one.year, line, 0, Infinity, Infinity, -Infinity, -Infinity]));
      opening[2] += metres(points[at], points[at + 1]) / 1000;
      for (const [lon, lat] of [points[at], points[at + 1]]) {
        opening[3] = Math.min(opening[3], lat);
        opening[4] = Math.min(opening[4], lon);
        opening[5] = Math.max(opening[5], lat);
        opening[6] = Math.max(opening[6], lon);
      }
    });
  }
  // A station is as old as the first track to it.
  const stationYears: TransitHistory["stations"] = {};
  for (const [place, at] of standing) {
    const year = Math.min(
      ...at.flatMap(({ corridor, index }) => [told.get(corridor)![index - 1], told.get(corridor)![index]].map((one) => one?.year ?? Infinity)),
    );
    if (Number.isFinite(year)) stationYears[stations[place].id] = year;
  }
  const round = (value: number, by: number) => Math.round(value * by) / by;
  // Delta-packed, longitude first, as the network's own files are.
  const others: TransitHistory["others"] = table.others.map(({ mode = "rail", line, opened, closed, path }) => {
    const steps: number[] = [];
    let [x, y] = [0, 0];
    for (const [lat, lon] of path) {
      const [nx, ny] = [Math.round(lon * 1e5), Math.round(lat * 1e5)];
      steps.push(nx - x, ny - y);
      [x, y] = [nx, ny];
    }
    const km = path.reduce((sum, [lat, lon], i) => sum + (i ? metres([path[i - 1][1], path[i - 1][0]], [lon, lat]) : 0), 0) / 1000;
    return [opened, closed ?? 0, steps, line, round(km, 10), mode];
  });
  const inOrder = [...openings.values()]
    .sort((a, b) => a[0] - b[0] || b[2] - a[2])
    .map(([year, line, km, south, west, north, east]): TransitHistory["openings"][number] => [year, line, round(km, 10), round(south, 1e3), round(west, 1e3), round(north, 1e3), round(east, 1e3)]);
  return { history: { lines, opened, stations: stationYears, openings: inOrder, others }, unwalked };
}

/**
 * The railways for far out: all of them, those gone too, in stretches that
 * opened at a time, without the bends that show only closer in. A file small
 * enough to come with any first view, where the network itself waits until
 * the map is near.
 */
export function farOf(edges: readonly EdgeFeature[], { opened, others }: TransitHistory): TransitFar {
  const pointsOf = new Map(edges.flatMap(({ id, properties, geometry }) => (id !== undefined && properties.m === "rail" ? [[id, geometry.coordinates as [number, number][]] as const] : [])));
  const stretches: [opened: number, closed: number, points: [number, number][]][] = [
    ...opened.flatMap(([id, from, to, year]): (typeof stretches)[number][] => {
      const points = pointsOf.get(id);
      return points ? [[year, 0, points.slice(from, to + 1)]] : [];
    }),
    ...others.filter(([, , , , , mode]) => mode === "rail").map(([opened, closed, steps]): (typeof stretches)[number] => {
      const points: [number, number][] = [];
      let [x, y] = [0, 0];
      for (let k = 0; k < steps.length; k += 2) points.push([(x += steps[k]) / 1e5, (y += steps[k + 1]) / 1e5]);
      return [opened, closed, points];
    }),
  ];
  // Each point the change from the one before, through the whole file, in 1e-4 degrees.
  let [x, y] = [0, 0];
  return stretches.map(([opened, closed, points]) => {
    const steps = plainer(points, farDetail).flatMap(([lon, lat]) => {
      const step = [Math.round(lon * 1e4) - x, Math.round(lat * 1e4) - y];
      x += step[0];
      y += step[1];
      return step;
    });
    return [opened, closed, steps];
  });
}
/** How far a line far out may lie from where it runs, in metres: half a pixel at zoom 8.5, where the network itself takes over. */
const farDetail = 110;

/** A line without the bends that move none of it farther than `within` metres. */
function plainer(points: [number, number][], within: number): [number, number][] {
  if (points.length < 3) return points;
  const [a, b] = [points[0], points[points.length - 1]];
  let [worst, at] = [within, -1];
  for (let i = 1; i < points.length - 1; i++) {
    const away = toSegment(points[i], a, b);
    if (away > worst) [worst, at] = [away, i];
  }
  return at < 0 ? [a, b] : [...plainer(points.slice(0, at + 1), within).slice(0, -1), ...plainer(points.slice(at), within)];
}

/** How far a place is from a segment, in metres. */
function toSegment(p: readonly number[], a: readonly number[], b: readonly number[]) {
  const across = Math.cos((p[1] * Math.PI) / 180);
  const [dx, dy] = [(b[0] - a[0]) * across, b[1] - a[1]];
  const [px, py] = [(p[0] - a[0]) * across, p[1] - a[1]];
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, (px * dx + py * dy) / length)) : 0;
  return Math.hypot(px - dx * t, py - dy * t) * 111_320;
}
