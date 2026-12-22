import { describe, expect, test } from "bun:test";
import type { Point, Project } from "../../app/lib/data";
import { buildOsmCandidates, type OverpassWay } from "../../app/lib/osm-build";
import {
  covered,
  distanceToLine,
  formatRef,
  matchProject,
  pathLength,
  osmDraft,
  osmTitles,
  samples,
} from "../../app/lib/osm-candidates";
import { standing } from "../../app/lib/timeline";

/** Evenly spaced points from one place to another. */
function straight(from: Point, to: Point, count: number): Point[] {
  return Array.from({ length: count }, (_, i): Point => [
    from[0] + ((to[0] - from[0]) * i) / (count - 1),
    from[1] + ((to[1] - from[1]) * i) / (count - 1),
  ]);
}

let nextNode = 1;

/**
 * A way through `points`; `ends` pins the first and last node ids, so ways
 * can meet. Other nodes are unique.
 */
function way(
  id: number,
  points: Point[],
  tags: Record<string, string>,
  ends: [number?, number?] = [],
): OverpassWay {
  const nodes = points.map(() => 1_000_000 + nextNode++);
  if (ends[0] !== undefined) nodes[0] = ends[0];
  if (ends[1] !== undefined) nodes[nodes.length - 1] = ends[1];
  return {
    type: "way",
    id,
    nodes,
    geometry: points.map(([lat, lon]) => ({ lat, lon })),
    tags,
  };
}

const construction = (extra: Record<string, string> = {}) => ({
  railway: "construction",
  construction: "rail",
  ...extra,
});

const proposed = (extra: Record<string, string> = {}) => ({
  railway: "proposed",
  proposed: "rail",
  ...extra,
});

const km = (metres: number) => Math.round(metres / 100) / 10;

describe("candidates from OpenStreetMap ways", () => {
  test("a line split at a bridge, with a crossover and a platform, is one candidate", () => {
    const a: Point = [69.9, 23.0];
    const b: Point = [69.9, 23.1];
    const c: Point = [69.9, 23.15];
    const d: Point = [69.9, 23.3];
    const candidates = buildOsmCandidates([
      way(1, straight(a, b, 20), construction({ name: "Testbanen" }), [10, 11]),
      // The bridge is named after itself, not the line.
      way(2, straight(b, c, 5), construction({ name: "Testelva bru", bridge: "yes" }), [11, 12]),
      way(3, straight(c, d, 20), construction(), [12, 13]),
      way(4, straight([69.9001, 23.05], [69.9001, 23.06], 3), construction({ service: "crossover" })),
      way(5, straight([69.9002, 23.2], [69.9002, 23.21], 3), construction({ construction: "platform" })),
    ]);
    expect(candidates).toHaveLength(1);
    const [line] = candidates;
    expect(line.name).toBe("Testbanen");
    expect(line.status).toBe("construction");
    expect(line.ways).toEqual([1, 2, 3]);
    expect(km(line.length)).toBeCloseTo(km(pathLength([a, d])), 0);
    // Straight track simplifies to its ends.
    expect(line.path).toHaveLength(2);
  });

  test("double track is travelled once, mapped joined or apart", () => {
    const west: Point = [68.0, 15.0];
    const east: Point = [68.0, 15.4];
    const north = (p: Point): Point => [p[0] + 0.0001, p[1]];
    const joined = buildOsmCandidates([
      way(10, straight(west, east, 30), proposed({ name: "Dobbelt" }), [100, 101]),
      // The second track meets the first at both ends: a loop.
      way(11, [west, ...straight(north(west), north(east), 30), east], proposed({ name: "Dobbelt" }), [100, 101]),
    ]);
    expect(joined).toHaveLength(1);
    expect(km(joined[0].length)).toBeCloseTo(km(pathLength([west, east])), 0);

    // Proposed lines are often two unconnected parallel tracks, one unnamed.
    const apart = buildOsmCandidates([
      way(20, straight(west, east, 30), proposed({ name: "Parallell" })),
      way(21, straight(north(west), north(east), 30), proposed()),
    ]);
    expect(apart).toHaveLength(1);
    expect(apart[0].ways).toEqual([20, 21]);
    expect(km(apart[0].length)).toBeCloseTo(km(pathLength([west, east])), 0);
  });

  test("the alignment runs midway between parallel tracks", () => {
    const west: Point = [68.0, 15.0];
    const east: Point = [68.0, 15.4];
    const length = pathLength([west, east]);
    const shifted = (p: Point, by: number): Point => [p[0] + by, p[1]];
    const midway = (path: Point[], by: number) =>
      Math.max(...path.map((p) => distanceToLine(p, [shifted(west, by), shifted(east, by)])));

    // Unconnected tracks 33 m apart.
    const [apart] = buildOsmCandidates([
      way(20, straight(west, east, 30), proposed({ name: "Parallell" })),
      way(21, straight(shifted(west, 0.0003), shifted(east, 0.0003), 30), proposed()),
    ]);
    expect(midway(apart.path, 0.00015)).toBeLessThan(3);

    // Tunnel tubes 55 m apart, meeting at one portal only: not out along
    // one and back along the other.
    const [tubes] = buildOsmCandidates([
      way(22, straight(west, east, 30), proposed({ name: "Tuben" }), [undefined, 220]),
      way(
        23,
        [east, ...straight([68.0005, 15.39], shifted(west, 0.0005), 30)],
        proposed({ name: "Tuben" }),
        [220],
      ),
    ]);
    expect(km(tubes.length)).toBeCloseTo(km(length), 0);
    const between = samples(tubes.path, 100).filter(([, lng]) => lng < 15.37);
    expect(midway(between, 0.00025)).toBeLessThan(5);
  });

  test("tracks drifting far apart: the alignment keeps to one of them", () => {
    const a = straight([63.0, 10.0], [63.0, 10.3], 61);
    // 22 m beside it, but 670 m off for a stretch in the middle.
    const b = a.map(([lat, lng]): Point => [
      lat + (lng > 10.12 && lng < 10.18 ? 0.006 : 0.0002),
      lng,
    ]);
    const [line] = buildOsmCandidates([
      way(24, a, construction({ name: "Sporet" })),
      way(25, b, construction({ name: "Sporet" })),
    ]);
    const at = (lng: number) =>
      line.path.reduce((best, p) =>
        Math.abs(p[1] - lng) < Math.abs(best[1] - lng) ? p : best,
      );
    // Midway where they run together …
    expect(distanceToLine(at(10.05), [[63.0001, 10.0], [63.0001, 10.3]])).toBeLessThan(3);
    // … and on one track, not out in between, where they're far apart.
    const off = at(10.15);
    expect(Math.min(distanceToLine(off, a), distanceToLine(off, b))).toBeLessThan(5);
    expect(line.length).toBeLessThan(pathLength(b) * 1.02);
  });

  test("a road coming back past itself isn't pulled towards its other leg", () => {
    // East on a dual carriageway, round, back west 165 m away, and north.
    const out = straight([63.0, 10.0], [63.0, 10.04], 20);
    const back = straight([63.0015, 10.04], [63.0015, 10.0], 20);
    const north = straight([63.002, 9.997], [63.04, 9.997], 20);
    const [line] = buildOsmCandidates([
      way(26, [...out, [63.00075, 10.043], ...back, ...north], road("proposed", "trunk", { ref: "706" })),
      way(27, straight([63.0002, 10.0], [63.0002, 10.04], 20), road("proposed", "trunk", { ref: "706" })),
    ]);
    const along = samples(line.path, 50);
    const returning = along.filter(
      ([lat, lng]) => lat > 63.001 && lat < 63.0017 && lng > 10.003 && lng < 10.035,
    );
    expect(returning.length).toBeGreaterThan(0);
    for (const p of returning) expect(distanceToLine(p, back)).toBeLessThan(3);
    // The way out runs between its carriageways.
    const going = along.filter(([lat, lng]) => lat < 63.001 && lng > 10.005 && lng < 10.035);
    for (const p of going) expect(distanceToLine(p, [[63.0001, 10.0], [63.0001, 10.04]])).toBeLessThan(3);
  });

  test("named lines meeting in one network split; gaps within a line close", () => {
    const hub: Point = [59.4, 5.5];
    const candidates = buildOsmCandidates([
      way(30, straight(hub, [59.4, 5.9], 20), proposed({ name: "Kystlinjen" }), [300]),
      way(31, straight(hub, [59.7, 5.5], 20), proposed({ description: "Fjellbanen, alternativ B" }), [300]),
      // A short unnamed spur goes with the line it hangs off.
      way(32, straight([59.4, 5.9], [59.4, 5.905], 4), proposed(), [undefined]),
      // Kystlinjen goes on after a 500 m gap.
      way(33, straight([59.4, 5.909], [59.4, 6.1], 20), proposed({ name: "Kystlinjen" })),
      // Under construction is another candidate, even where it meets.
      way(34, straight([59.7, 5.5], [59.8, 5.5], 10), construction({ name: "Fjellbanen" })),
      // Too short to be a line.
      way(35, straight([60, 6], [60, 6.003], 2), proposed({ name: "Stump" })),
    ]);
    const byName = Object.fromEntries(
      candidates.map((candidate) => [candidate.name || candidate.description, candidate]),
    );
    expect(Object.keys(byName).sort()).toEqual([
      "Fjellbanen",
      "Fjellbanen, alternativ B",
      "Kystlinjen",
    ]);
    expect(byName.Kystlinjen.ways).toEqual([30, 33]);
    expect(byName.Kystlinjen.status).toBe("proposed");
    expect(byName.Fjellbanen.status).toBe("construction");
    // The gap is bridged in the alignment: end to end.
    expect(km(byName.Kystlinjen.length)).toBeCloseTo(
      km(pathLength([hub, [59.4, 6.1]])),
      0,
    );
  });

  test("titles, drafts and matches against existing projects", () => {
    const [line, other, unnamed] = buildOsmCandidates([
      way(40, straight([60.8, 11.0], [60.9, 11.1], 10), proposed({
        name: "Innlandsbanen",
        description: "Dobbeltspor Hamar-Brumunddal",
        operator: "Bane NOR",
        opening_date: "2034-06",
        wikipedia: "no:Innlandsbanen",
      })),
      way(41, straight([61.5, 10.0], [61.6, 10.1], 10), proposed({ name: "Innlandsbanen" })),
      way(42, straight([69.66, 18.9], [69.68, 19.0], 10), construction({ construction: "tram" })),
    ]);
    const titles = osmTitles([line, other, unnamed]);
    expect(titles.get(line.id)).toBe("Dobbeltspor Hamar-Brumunddal");
    // A shared line name gets its place; unnamed ones say what and where.
    expect(titles.get(other.id)).toBe("Innlandsbanen, Innlandet");
    expect(titles.get(unnamed.id)).toBe("Trikk under bygging, Tromsø");

    const draft = osmDraft(line, titles.get(line.id)!);
    expect(draft).toMatchObject({
      title: "Dobbeltspor Hamar-Brumunddal",
      description: "",
      categories: ["Samferdsel", "Jernbane"],
      developer: "Bane NOR",
      website: "https://no.wikipedia.org/wiki/Innlandsbanen",
      geometryType: "line",
      city: "Innlandet",
    });
    // A proposal: "Nå" on Foreslått, and no year, whatever OSM says it opens.
    expect(standing(draft.timeline!)).toEqual({
      status: "proposed",
      shelved: undefined,
      year: "",
    });
    // A note isn't the project's description.
    const noted = { ...other, description: "Part of proposed 'Innlandsbanen' network" };
    expect(osmTitles([noted]).get(noted.id)).toBe("Innlandsbanen");
    expect(osmDraft(noted, "Innlandsbanen").description).toBe("");
    expect(osmDraft(unnamed, "x")).toMatchObject({
      categories: ["Samferdsel", "Kollektiv"],
      city: "Tromsø",
    });
    expect(standing(osmDraft(unnamed, "x").timeline!).status).toBe("construction");

    const project = (
      geometry: Point[],
      geometryType: "line" | "area" = "line",
      categories: Project["categories"] = ["Samferdsel", "Jernbane"],
    ) =>
      ({ id: "p", title: "Eksisterende", geometry, geometryType, categories }) as Project;
    // Drawn by hand a little off the track still counts.
    const drawn = project(straight([60.801, 11.0], [60.901, 11.1], 3));
    expect(covered(matchProject(line, [drawn]))).toBe(true);
    // Half of it: an overlap, not a match.
    const half = matchProject(line, [project(straight([60.8, 11.0], [60.85, 11.05], 3))]);
    expect(half && !covered(half)).toBe(true);
    expect(matchProject(other, [drawn])).toBeNull();
    // A road along the same corridor isn't the railway.
    const road = project(drawn.geometry, "line", ["Samferdsel", "Vei"]);
    expect(matchProject(line, [road])).toBeNull();
    // A station area holding all of a short line.
    const area = project(
      [[69.65, 18.85], [69.65, 19.05], [69.69, 19.05], [69.69, 18.85]],
      "area",
    );
    expect(covered(matchProject(unnamed, [area]))).toBe(true);
  });
});

const road = (status: "construction" | "proposed", type: string, extra: Record<string, string> = {}) => ({
  highway: status,
  [status]: type,
  ...extra,
});

describe("roads, and lines to draw", () => {
  test("a dual carriageway is one road; ramps and streets aren't candidates", () => {
    const west: Point = [63.0, 10.0];
    const east: Point = [63.05, 10.4];
    const beside = (p: Point): Point => [p[0] + 0.0003, p[1]];
    const candidates = buildOsmCandidates([
      // One carriageway carries the project's name, the other only the number.
      way(50, straight(west, east, 30), road("construction", "motorway", {
        ref: "E 6",
        description: "E6 Testvik-Prøvdal",
        website: "https://www.nyeveier.no/prosjekter/e6",
        opening_date: "2028-30-09",
      })),
      way(51, straight(beside(west), beside(east), 30), road("construction", "motorway", { ref: "E 6" })),
      way(52, straight(east, [63.06, 10.41], 4), road("construction", "motorway_link")),
      way(53, straight([63.2, 10.0], [63.2, 10.05], 6), road("construction", "residential")),
      // A railway beside the road is another candidate.
      way(54, straight([63.0002, 10.0], [63.0502, 10.4], 30), construction({ name: "Testbanen" })),
    ]);
    expect(candidates.map((candidate) => candidate.kind).sort()).toEqual(["rail", "road"]);
    const e6 = candidates.find((candidate) => candidate.kind === "road")!;
    expect(e6.ways).toEqual([50, 51]);
    expect(e6.mode).toBe("motorway");
    expect(formatRef(e6.ref!)).toBe("E6");
    // Drawn once, not as two carriageways.
    expect(e6.lines).toHaveLength(1);
    const titles = osmTitles(candidates);
    expect(titles.get(e6.id)).toBe("E6 Testvik-Prøvdal");
    expect(osmDraft(e6, titles.get(e6.id)!)).toMatchObject({
      categories: ["Samferdsel", "Vei"],
      // Who builds it, from the project page it links to.
      developer: "Nye Veier",
    });
    // Under construction, Ferdig in the year it opens.
    expect(standing(osmDraft(e6, titles.get(e6.id)!).timeline!)).toEqual({
      status: "construction",
      shelved: undefined,
      year: "2028",
    });

    // Matched against road projects only.
    const project = (categories: Project["categories"]) =>
      ({
        id: "p",
        title: "Eksisterende",
        geometry: straight(west, east, 3),
        geometryType: "line",
        categories,
      }) as Project;
    expect(covered(matchProject(e6, [project(["Samferdsel", "Vei"])]))).toBe(true);
    expect(matchProject(e6, [project(["Samferdsel", "Jernbane"])])).toBeNull();
  });

  test("road numbers read as people write them", () => {
    expect(formatRef("E 39")).toBe("E39");
    expect(formatRef("E 6;E 8")).toBe("E6/E8");
    expect(formatRef("555")).toBe("Vei 555");
    const [unnamed, other] = buildOsmCandidates([
      way(60, straight([60.3, 5.1], [60.35, 5.2], 10), road("proposed", "primary", { ref: "555" })),
      way(61, straight([61.3, 5.1], [61.35, 5.2], 10), road("proposed", "primary", { ref: "555" })),
    ]);
    const titles = osmTitles([unnamed, other]);
    // A number several candidates share gets their places.
    expect(titles.get(unnamed.id)).toMatch(/^Vei 555, /);
  });

  test("ways are drawn as one continuous line where nothing branches", () => {
    const points = straight([67.0, 14.0], [67.0, 14.6], 61);
    const [line] = buildOsmCandidates(
      // Six ways in a row, the third one reversed.
      Array.from({ length: 6 }, (_, i) => {
        const part = points.slice(i * 10, i * 10 + 11);
        const ends: [number, number] = [700 + i, 701 + i];
        return i === 2
          ? way(70 + i, part.toReversed(), proposed({ name: "Rekka" }), [ends[1], ends[0]])
          : way(70 + i, part, proposed({ name: "Rekka" }), ends);
      }),
    );
    expect(line.ways).toHaveLength(6);
    expect(line.lines).toHaveLength(1);
    expect(km(pathLength(line.lines[0]))).toBeCloseTo(km(pathLength(points)), 1);
  });
});
