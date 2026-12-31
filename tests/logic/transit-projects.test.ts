import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Drawn, eased, stance, stanceAt } from "../../app/components/transit-vehicle-glide";
import type { ListProject, Point } from "../../app/lib/data";
import { type TransitFile, transitFiles } from "../../app/lib/transit";
import { buildTransit, type EnturLine } from "../../app/lib/transit-build";
import { cutAlong, stationsOn } from "../../app/lib/transit-network";
import { projectTracks, trackFinder } from "../../app/lib/transit-projects";
import { metresPerPixel, snapCorridors, worldPoint } from "../../app/lib/transit-snap";
import { unpackFeatures } from "../../app/lib/transit-pack";

/** The network as it's served, and what the page makes of it. */
const served = <T>(file: TransitFile) => JSON.parse(readFileSync(join(import.meta.dir, "../../public", transitFiles[file]), "utf8")) as T;
const corridors = unpackFeatures(served<Parameters<typeof unpackFeatures>[0]>("edges")).features.map(({ id, properties: p, geometry }) => {
  const points = (geometry.coordinates as [number, number][]).flatMap(([lng, lat]) => worldPoint(lat, lng));
  const [xs, ys] = [points.filter((_, i) => i % 2 === 0), points.filter((_, i) => i % 2)];
  return {
    id: Number(id),
    mode: p.m as "rail",
    shift: Number(p.o) || 0,
    section: typeof p.h === "number" ? p.h : null,
    strands: Array.from({ length: Number(p.n) || 1 }, (_, i) => ({ at: 0, lines: String(p[`l${i}`] ?? "").split("|").filter(Boolean) })),
    points,
    box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
  };
});
const network = snapCorridors(corridors);
const finder = trackFinder(network);
const railways = served<[string, number, number, number][]>("railways");

const project = (id: string, geometry: Point[], fields: Partial<ListProject> = {}) =>
  ({ id, title: id, categories: ["Samferdsel", "Jernbane"], status: "completed", year: "2022", geometry, geometryType: "line", center: geometry[0], timeline: [], updates: [], ...fields }) as unknown as ListProject;
const tracksOf = (...projects: ListProject[]) =>
  projectTracks(
    corridors,
    railways,
    projects.flatMap((each) => {
      const track = finder.trackOf(each);
      return track ? [{ project: each, track }] : [];
    }),
    projects,
  );

// Drawn by hand: Oslo S to Ski by the tunnel, eleven points in 23 km, each
// some tens of metres off.
const follo = project("follo", [[59.9116, 10.7535], [59.9077, 10.7662], [59.9, 10.7634], [59.8962, 10.7632], [59.8825, 10.7818], [59.8588, 10.8056], [59.8422, 10.8187], [59.8255, 10.8266], [59.7586, 10.8495], [59.7352, 10.8441], [59.7191, 10.8345]]);
/** The corridor and its entry nearest a place. */
const near = ([lat, lng]: Point, line: string) => {
  const [x, y] = worldPoint(lat, lng);
  const away = (points: number[]) => Math.min(...points.filter((_, i) => i % 2 === 0).map((px, i) => Math.hypot(px - x, points[i * 2 + 1] - y)));
  return corridors.filter(({ strands }) => strands.some(({ lines }) => lines.includes(line))).sort((a, b) => away(a.points) - away(b.points))[0];
};
const inTunnel: Point = [59.83, 10.8255];
const kolbotn: Point = [59.8102, 10.8003];

test("a project's drawing is followed along its own track, not the older line beside it", () => {
  const track = finder.trackOf(follo)!;
  expect(track.share).toBeGreaterThan(0.95);
  expect(track.length).toBeGreaterThan(21_000);
  expect(track.length).toBeLessThan(24_500);
  const tracks = tracksOf(follo);
  expect(tracks.madeBy(near(inTunnel, "VYG:Line:R21").section!, inTunnel)?.id).toBe("follo");
  // Østfoldbanen, a kilometre or two west, is another's.
  expect(tracks.madeBy(near(kolbotn, "VYG:Line:L2").section!, kolbotn)).toBeNull();
  expect(tracks.railwayAt(near(kolbotn, "VYG:Line:L2").section!, kolbotn)).toBe("Østfoldbanen");
  // The trains that take the tunnel run along it, the one stopping at every station doesn't.
  const stops: Point[] = [[59.911, 10.7528], [59.7195, 10.8346]];
  expect(tracks.alongLine("VYG:Line:R21", stops).map(({ id }) => id)).toEqual(["follo"]);
  expect(tracks.alongLine("VYG:Line:L2", stops)).toEqual([]);
  // As the renderer's told: corridors by their id, and from and to along them.
  const pieces = tracks.pieces("follo")!;
  const metres = metresPerPixel(59.8);
  const drawn = pieces.reduce((sum, [id, from, to]) => {
    const points = cutAlong(corridors.find((corridor) => corridor.id === id)!.points, from, to);
    return sum + points.reduce((all, _, i) => (i > 1 && i % 2 === 0 ? all + Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1]) * metres : all), 0);
  }, 0);
  expect(drawn).toBeCloseTo(track.length, -2);
});

test("track isn't a project's that's of another kind, an area, or drawn away from any", () => {
  expect(finder.trackOf(project("vei", follo.geometry, { categories: ["Samferdsel", "Vei"] }))).toBeNull();
  expect(finder.trackOf(project("bane", follo.geometry, { categories: ["Samferdsel", "T-bane"] }))).toBeNull();
  expect(finder.trackOf(project("flate", follo.geometry, { geometryType: "area" }))).toBeNull();
  expect(finder.trackOf(project("øde", [[61.9, 8.2], [61.95, 8.3]]))).toBeNull();
  // Across the line, it only passes it.
  expect(finder.trackOf(project("tvers", [[59.83, 10.77], [59.83, 10.88]]))).toBeNull();
});

test("of several projects on a stretch, the one most of it made it, and plans come after", () => {
  const whole = project("elektrifisering", follo.geometry, { year: "2026" });
  const part = project("tunnelen", follo.geometry.slice(5, 9), { year: "2020" });
  const plan = project("plan", follo.geometry.slice(4, 10), { status: "planned" });
  const tracks = tracksOf(whole, plan, part);
  const section = near(inTunnel, "VYG:Line:R21").section!;
  expect(tracks.madeBy(section, inTunnel)?.id).toBe("tunnelen");
  const ends = [{ point: [59.911, 10.7528] as Point }, { point: [59.7195, 10.8346] as Point }];
  expect(tracks.on({ corridor: section, point: inTunnel, ends }).here.map(({ id }) => id)).toEqual(["tunnelen", "elektrifisering", "plan"]);
  // Pressed where the tunnel's doesn't reach, that one is only along the stretch.
  const south: Point = [59.7420, 10.8468];
  const { here, along } = tracks.on({ corridor: section, point: south, ends });
  expect(here.map(({ id }) => id)).not.toContain("tunnelen");
  expect(here[0].id).toBe("elektrifisering");
  expect(along.map(({ id }) => id)).toContain("tunnelen");
});

test("a train's replacement buses aren't its railway, and one run by bus all day is drawn as its trains go", () => {
  const stop = (id: number, name: string, longitude: number, mode: string, latitude = 60) => ({ stopPlace: { id: `NSR:StopPlace:${id}`, name, latitude, longitude, transportMode: [mode] } });
  const trips = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `${i}` }));
  const line = (trains: number): EnturLine =>
    ({
      id: "TST:Line:R",
      publicCode: "R",
      name: "R",
      transportMode: "rail",
      presentation: null,
      journeyPatterns: [
        { id: "tog", weekday: trips(trains), saturday: trips(trains), pointsOnLink: null, quays: [stop(1, "Vest", 10, "rail"), stop(2, "Midt", 10.1, "rail"), stop(3, "Øst", 10.2, "rail")] },
        { id: "buss", weekday: trips(8), saturday: trips(8), pointsOnLink: null, quays: [stop(11, "Vest", 10, "bus", 60.01), stop(12, "Sentrum", 10.1, "bus", 60.05), stop(3, "Øst", 10.2, "rail")] },
      ],
    }) as unknown as EnturLine;
  for (const trains of [12, 0]) {
    const { routes } = buildTransit({ lines: [line(trains)], routes: [] });
    expect(Object.values(routes.stations).map(([, name]) => name).sort()).toEqual(["Midt", "Vest", "Øst"]);
    // Trips are its trains'.
    expect(routes.lines["TST:Line:R"][0]).toBe(trains);
  }
});

test("a vehicle lies along its track, bent as it is, turning evenly through a bend", () => {
  // North, then east, with a place near each end of a longer leg.
  const { path, shifts } = eased([0, 20, 0, 0, 20, 0], [1, 0, 1, 0, 0, 1], [4]);
  expect(path).toEqual([0, 20, 0, 16, 0, 4, 0, 0, 4, 0, 16, 0, 20, 0]);
  expect(shifts).toHaveLength(path.length);
  const track = { points: [0, 40, 0, 0, 40, 0], to: 60, along: true, way: 1 };
  const item = { path, shifts, strands: null, start: 0, glide: 40, bearing: 90, track } as unknown as Drawn;
  // Four long: straight up to the corner, across it halfway round, its ends
  // to its right of its middle, and straight again.
  expect(stanceAt(item, 5, 2)).toEqual({ facing: 0, bow: 0 });
  expect(stanceAt(item, 35, 2)).toEqual({ facing: 90, bow: 0 });
  const middle = stanceAt(item, 20, 2)!;
  expect(middle.facing).toBeCloseTo(45, -1);
  expect(middle.bow).toBeCloseTo(0.8, 1);
  // Backing up, it faces the other way, and bends the other way as it sees it.
  const back = stanceAt({ ...item, track: { ...track, way: -1 } } as Drawn, 20, 2)!;
  expect(Math.abs(back.facing - middle.facing)).toBeCloseTo(180);
  expect(back.bow).toBeCloseTo(-middle.bow);
  // Past north, it turns the short way.
  const west = { ...item, path: [10, 10, 0, 0, 10, -10], shifts: null, track: { ...track, points: [10, 10, 0, 0, 10, -10], to: 10 * 2 ** 1.5 } } as Drawn;
  const [before, after] = stance(west, 1, 2)!;
  expect(Math.abs(after.facing - before.facing)).toBeLessThan(90);
  // Drawn in to a stop and back out, the track is across nothing: it lies along it.
  const stop = { ...item, path: [0, 0], shifts: null, glide: 0, track: { points: [0, 10, 0, 0, 0.2, 10], to: 10, along: false, way: 1 } } as Drawn;
  const lies = stanceAt(stop, 0, 2)!;
  expect(lies.facing).toBeCloseTo(0);
  // Off any track, as it says; saying nothing, there's no telling.
  expect(stanceAt({ ...item, track: null } as Drawn, 20, 2)).toEqual({ facing: 90, bow: 0 });
  expect(stanceAt({ ...item, track: null, bearing: null } as Drawn, 20, 2)).toBeNull();
});

test("a project's stations are those on its own track, not on the lines beside it", () => {
  // Lørenbanen: from the ring by Sinsen to Grorudbanen short of Økern, past Hasle on the line below.
  const loren = project("loren", [[59.93385, 10.78235], [59.9318, 10.7845], [59.9297, 10.7894], [59.9284, 10.7925], [59.9262, 10.7934], [59.9244, 10.7961], [59.9249, 10.7995], [59.927, 10.8036]], { categories: ["Samferdsel", "T-bane"] });
  const names = unpackFeatures(served<Parameters<typeof unpackFeatures>[0]>("marks")).features.flatMap(({ properties: p, geometry }) => {
    const [x, y] = worldPoint((geometry.coordinates as number[])[1], (geometry.coordinates as number[])[0]);
    return p.k === "t" ? [{ name: String(p.name), mode: p.m as "metro", x, y }] : [];
  });
  const pieces = tracksOf(loren).pieces("loren")!;
  expect(stationsOn(names, corridors, pieces).map(({ name }) => name)).toEqual(["Løren"]);
});
