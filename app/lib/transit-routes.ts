/**
 * Where the transit layer's lines go (routes.json), read once: each line's
 * stations from one end to the other, and which lines call at a station;
 * and the projects drawn along a line or by a station.
 */
import { type ListProject, type Point, statusOrder } from "./data";
import { railCategories } from "./categories";
import { transitFiles, type TransitRoutes } from "./transit";

export type RouteStop = { id: string; name: string; point: Point };
export type Routes = {
  /** A line's stations in order, and its trips on an ordinary weekday, both ways. */
  of: (line: string) => { stops: RouteStop[]; trips: number } | null;
  /** The lines calling at a station. */
  at: (station: string) => string[];
};

let loading: Promise<Routes> | null = null;
/** The lines' stations, read once; again after a failure. */
export function loadRoutes() {
  loading ??= fetch(transitFiles.routes)
    .then((response) => {
      if (!response.ok) throw new Error(`${response.status}`);
      return response.json() as Promise<TransitRoutes>;
    })
    .then(({ stations, lines }) => {
      const at = new Map<string, Set<string>>();
      for (const [line, [, ...stops]] of Object.entries(lines))
        for (const stop of stops) at.set(stations[stop][0], (at.get(stations[stop][0]) ?? new Set()).add(line));
      return {
        of(line) {
          const route = lines[line];
          if (!route) return null;
          const [trips, ...stops] = route;
          return { trips, stops: stops.map((stop) => ({ id: stations[stop][0], name: stations[stop][1], point: [stations[stop][3], stations[stop][2]] })) };
        },
        at: (station) => [...(at.get(station) ?? [])],
      } satisfies Routes;
    })
    .catch((error) => {
      loading = null;
      throw error;
    });
  return loading;
}

/** A line's trips on a weekday in words, each way: "ca. 12 i timen hver vei", "4 om dagen hver vei"; none if they aren't counted. */
export function tripsInWords(trips: number) {
  if (!trips) return "";
  const each = trips / 2;
  // From five in the morning to eleven at night.
  const anHour = each / 18;
  return anHour >= 0.8 ? `ca. ${Math.round(anHour)} i timen hver vei` : `${Math.max(1, Math.round(each))} om dagen hver vei`;
}

/** What the transit layer's own projects are filed under: what runs on rails, and public transport. */
const transitCategories = new Set<string>([...railCategories, "Kollektiv"]);
export const isTransitProject = (project: Pick<ListProject, "categories">) => project.categories.some((category) => transitCategories.has(category));

/** How near a line's stations a project is drawn to be along it, in metres; and how near a station. */
const alongWithin = 700;
const byWithin = 1000;

/**
 * The transit projects drawn along a line's stations, or by one station,
 * being built first, then planned, proposed and done: those within reach
 * of the straight way between two stations, or of the station.
 */
export function projectsAlong(stops: Point[], projects: readonly ListProject[]): ListProject[] {
  if (!stops.length) return [];
  const [lat0] = stops[0];
  const flat = ([lat, lng]: Point) => [lng * 111_320 * Math.cos((lat0 * Math.PI) / 180), lat * 110_574] as const;
  const way = stops.map(flat);
  const within = stops.length > 1 ? alongWithin : byWithin;
  const box = [Math.min(...way.map(([x]) => x)) - within, Math.min(...way.map(([, y]) => y)) - within, Math.max(...way.map(([x]) => x)) + within, Math.max(...way.map(([, y]) => y)) + within];
  const near = ([x, y]: readonly [number, number]) => {
    if (x < box[0] || y < box[1] || x > box[2] || y > box[3]) return false;
    if (way.length === 1) return Math.hypot(x - way[0][0], y - way[0][1]) < within;
    for (let i = 1; i < way.length; i++) {
      const [[ax, ay], [bx, by]] = [way[i - 1], way[i]];
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(x - ax - dx * t, y - ay - dy * t) < within) return true;
    }
    return false;
  };
  return projects
    .filter((project) => {
      if (project.programme || !isTransitProject(project) || !project.geometry.length) return false;
      const points = project.geometry.map((point) => flat(point));
      // Along a line, most of it; by a station, any.
      const hits = points.filter(near).length;
      return stops.length > 1 ? hits >= Math.max(1, points.length * 0.3) : hits > 0;
    })
    .sort((a, b) => order(a) - order(b) || (a.year ?? "").localeCompare(b.year ?? "") || a.title.localeCompare(b.title, "nb"));
}
const order = ({ status }: ListProject) => ({ construction: 0, planned: 1, proposed: 2, completed: 3 })[status] ?? statusOrder.indexOf(status);
