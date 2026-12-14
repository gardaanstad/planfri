import { expect, test } from "@playwright/test";
import {
  areaFromWays,
  assessDrawing,
  classifyWay,
  type Drawing,
  type DrawingFacts,
  drawingProblems,
  drawingSummary,
  type ExistingProject,
  foldRef,
  type FoundPlace,
  lineFromWays,
  namedIn,
  type OsmTags,
  type OsmWay,
  readDrawingSpec,
  ringArea,
  routeAlong,
  sketchLine,
  titleEnds,
  trimLine,
  wayMatches,
} from "../app/lib/agent-drawing";
import type { Point } from "../app/lib/data";
import { pathLength } from "../app/lib/osm-candidates";
import { placesAt } from "../app/lib/places";

// Fixtures in Innlandet, around Dovre, where no project lies.
const metresEast = (metres: number, lat: number) =>
  metres / (111_195 * Math.cos((lat * Math.PI) / 180));

let nextNode = 1;
/** A way through `points`, its nodes numbered afresh unless given (shared ends join ways). */
function way(id: number, points: Point[], tags: OsmTags, nodes?: number[]): OsmWay {
  return { id, points, tags, nodes: nodes ?? points.map(() => nextNode++) };
}
/** A straight track north from `[lat, lng]`, `km` long, in ways of `per` segments sharing their end nodes. */
function track(idBase: number, [lat, lng]: Point, km: number, tags: OsmTags, per = 10) {
  const count = Math.round(km * 4);
  const points = Array.from({ length: count + 1 }, (_, i): Point => [lat + (i * km) / count / 111.195, lng]);
  const nodes = points.map(() => nextNode++);
  const ways: OsmWay[] = [];
  for (let start = 0, id = idBase; start < count; start += per, id++)
    ways.push(way(id, points.slice(start, start + per + 1), tags, nodes.slice(start, start + per + 1)));
  return ways;
}

const rail = { railway: "rail", name: "Testbanen" };
const facts: DrawingFacts = {
  title: "Testbanen",
  categories: ["Jernbane"],
  city: "Innlandet",
  phase: "completed",
};
const dovre = [{ municipality: "Dovre", county: "Innlandet" }];

/** Double track: two parallel tracks 30 m apart, as OSM maps it. */
function doubleTrack(tags: OsmTags = rail) {
  const start: Point = [62.2, 9.3];
  return [...track(1000, start, 5, tags), ...track(2000, [start[0], start[1] + metresEast(30, start[0])], 5, tags)];
}

const named = (tags: OsmTags) => wayMatches(tags, { name: "Testbanen" }) || namedIn(tags, facts.title);

test("reads a drawing's spec, and says what's wrong with one", () => {
  expect(readDrawingSpec({ osm: "r3200969" })).toEqual({ method: "osm", ids: ["r3200969"] });
  expect(readDrawingSpec({ osm: ["w1", "w2"], from: "Lysaker", to: "Sandvika" })).toEqual({
    method: "osm",
    ids: ["w1", "w2"],
    from: "Lysaker",
    to: "Sandvika",
  });
  // The kind from the categories when left out.
  expect(readDrawingSpec({ name: "Follobanen" }, ["Jernbane"])).toEqual({
    method: "name",
    name: "Follobanen",
    kind: "rail",
  });
  expect(readDrawingSpec({ name: "Bybanen", kind: "tram", status: "proposed", near: "Bergen" })).toEqual({
    method: "name",
    name: "Bybanen",
    kind: "tram",
    status: "proposed",
    near: "Bergen",
  });
  expect(readDrawingSpec({ follow: "road", via: ["Lysaker", [59.9, 10.5]], ref: "E18" })).toEqual({
    method: "follow",
    kind: "road",
    via: ["Lysaker", [59.9, 10.5]],
    ref: "E18",
  });
  expect(readDrawingSpec({ building: "Kirkegata 3, 1530 Moss" })).toEqual({
    method: "building",
    address: "Kirkegata 3, 1530 Moss",
  });
  for (const wrong of [
    "r1",
    {},
    { osm: "x12" },
    { osm: ["r1", "r2"] },
    { osm: "r1", from: "A" },
    { follow: "any", via: ["A", "B"] },
    { follow: "rail", via: ["A"] },
    { follow: "rail", via: ["A", [10, 10]] },
    { name: "X", kind: "boat" },
    { name: "X", status: "planned" },
    { sketch: ["A"] },
    { dot: "" },
    { osm: "r1", via: ["A", "B"] },
  ])
    expect(readDrawingSpec(wrong)).toHaveProperty("error");
});

test("tells ways apart by what they carry and how far along they are", () => {
  expect(classifyWay({ railway: "rail" })).toMatchObject({ kind: "rail", lifecycle: "built", rank: 3 });
  expect(classifyWay({ railway: "rail", service: "siding" })).toMatchObject({ rank: 1 });
  expect(classifyWay({ railway: "construction", construction: "rail" })).toMatchObject({
    kind: "rail",
    lifecycle: "construction",
  });
  expect(classifyWay({ "proposed:highway": "motorway" })).toMatchObject({
    kind: "road",
    lifecycle: "proposed",
    rank: 3,
  });
  expect(classifyWay({ railway: "subway" })).toMatchObject({ kind: "metro" });
  expect(classifyWay({ railway: "light_rail" })).toMatchObject({ kind: "tram" });
  expect(classifyWay({ railway: "abandoned" })).toMatchObject({ kind: "rail", lifecycle: "abandoned" });
  expect(classifyWay({ highway: "cycleway" })).toMatchObject({ kind: "cycle" });
  expect(classifyWay({ power: "line" })).toMatchObject({ kind: "power" });
  expect(classifyWay({ railway: "platform" })).toBeNull();
  expect(classifyWay({ railway: "rail", service: "crossover" })).toBeNull();
  expect(classifyWay({ building: "yes" })).toBeNull();
});

test("matches names and road numbers as they're written", () => {
  expect(foldRef("E 18")).toEqual(["e18"]);
  expect(foldRef("EV18;E 6")).toEqual(["e18", "e6"]);
  expect(foldRef("Rv. 4")).toEqual(["rv4"]);
  expect(wayMatches({ ref: "E 18" }, { ref: "E18" })).toBe(true);
  expect(wayMatches({ ref: "E 16" }, { ref: "E18" })).toBe(false);
  expect(wayMatches({ "tunnel:name": "Romeriksporten", name: "Gardermobanen" }, { name: "romeriksporten" })).toBe(true);
  expect(namedIn({ ref: "E 18" }, "E18 Lysaker – Ramstadsletta")).toBe(true);
  expect(namedIn({ ref: "E 18" }, "E 18 Lysaker – Ramstadsletta")).toBe(true);
  expect(namedIn({ ref: "E 1" }, "E18 Lysaker – Ramstadsletta")).toBe(false);
  expect(namedIn({ name: "Østfoldbanen" }, "Sandbukta – Såstad")).toBe(false);
  expect(namedIn({ name: "Østfoldbanen" }, "InterCity Østfoldbanen")).toBe(true);
});

test("a line through double track runs midway between the tracks, and is sure when it bears the project out", () => {
  const drawing = lineFromWays(doubleTrack(), { method: "name", named });
  if ("error" in drawing) throw new Error(drawing.error);
  expect(drawing.shape).toBe("line");
  // Once, not out along one track and back along the other.
  expect(pathLength(drawing.points) / 1000).toBeCloseTo(5, 0);
  const offset = metresEast(15, 62.2);
  for (const [, lng] of drawing.points.slice(2, -2)) expect(lng).toBeCloseTo(9.3 + offset, 4);
  expect(drawing.gap).toBe(0);
  expect(drawing.parts[0]).toMatchObject({ kind: "rail", lifecycle: "built", named: true });

  const sure = assessDrawing(drawing, facts, [], dovre);
  expect(sure).toMatchObject({ grade: "sure", issues: [] });
  expect(drawingSummary(drawing, sure.size)).toBe(`Fra OpenStreetMap: Testbanen (jernbane), ${sure.size}`);

  // Each of these keeps it from sure.
  const issue = (assessment: ReturnType<typeof assessDrawing>) => {
    expect(assessment.grade).toBe("likely");
    return assessment.issues.map((item) => item.text).join(" | ");
  };
  expect(issue(assessDrawing(drawing, { ...facts, city: "Trøndelag" }, [], dovre))).toContain(
    "ligger i Innlandet, ikke Trøndelag",
  );
  expect(issue(assessDrawing(drawing, { ...facts, categories: ["Vei"] }, [], dovre))).toContain("går langs vei");
  // Built for a project of another name, no way bears it out.
  const unnamed = lineFromWays(doubleTrack(), {
    method: "name",
    named: (tags) => namedIn(tags, "Nordlandsbanen"),
  });
  if ("error" in unnamed) throw new Error(unnamed.error);
  expect(issue(assessDrawing(unnamed, { ...facts, title: "Nordlandsbanen" }, [], dovre))).toContain(
    "Ingen del bærer prosjektets navn",
  );
  const building = lineFromWays(doubleTrack({ railway: "construction", construction: "rail", name: "Testbanen" }), {
    method: "name",
    named,
  });
  if ("error" in building) throw new Error(building.error);
  expect(issue(assessDrawing(building, facts, [], dovre))).toContain("men prosjektet er ferdigstilt");
  expect(assessDrawing(building, { ...facts, phase: "construction" }, [], dovre).grade).toBe("sure");

  // A project Planfri has along it: the same one, likely, named.
  const existing: ExistingProject = {
    id: "prosjekt-test",
    title: "Testbanen (Planfri)",
    categories: ["Jernbane"],
    geometryType: "line",
    geometry: [
      [62.201, 9.3],
      [62.24, 9.3],
    ],
  };
  const over = assessDrawing(drawing, facts, [existing], dovre);
  expect(issue(over)).toContain("Ligger over «Testbanen (Planfri)» (prosjekt-test)");
  expect(over.overlaps[0]).toMatchObject({ id: "prosjekt-test" });
  // Nor is a road beside it the same kind of project.
  expect(assessDrawing(drawing, facts, [{ ...existing, categories: ["Vei"] }], dovre).grade).toBe("sure");
  // Its own project, when it's a change, is no overlap.
  expect(assessDrawing(drawing, facts, [existing], dovre, "prosjekt-test").grade).toBe("sure");
});

test("a line leaving out much of the ways given, or jumping a gap, isn't sure", () => {
  const north = track(3000, [62.3, 9.3], 3, rail);
  // A second piece 2 km beyond the first's end.
  const beyond = track(4000, [62.3 + 5 / 111.195, 9.3], 3, rail);
  const drawing = lineFromWays([...north, ...beyond], { method: "name", named });
  if ("error" in drawing) throw new Error(drawing.error);
  const assessment = assessDrawing(drawing, facts, [], dovre);
  expect(assessment.grade).not.toBe("sure");
});

test("routes along the network, keeping to ways of the name asked for and the project's phase", () => {
  const s: Point = [62.4, 9.3];
  const m: Point = [62.41, 9.3];
  const e: Point = [62.42, 9.3];
  const bend: Point = [62.41, 9.302];
  const [ns, nm, ne, nb] = [nextNode++, nextNode++, nextNode++, nextNode++];
  const ways = [
    way(1, [s, m], { railway: "rail", name: "Gamlebanen" }, [ns, nm]),
    way(2, [m, e], { railway: "rail", name: "Gamlebanen" }, [nm, ne]),
    way(3, [s, bend], { railway: "construction", construction: "rail", name: "Nybanen" }, [ns, nb]),
    way(4, [bend, e], { railway: "construction", construction: "rail", name: "Nybanen" }, [nb, ne]),
    way(5, [s, [62.4, 9.31]], { highway: "primary" }),
  ];
  const stops: FoundPlace[] = [
    { asked: "Sør", found: "Sør stasjon", point: [62.4002, 9.3001] },
    { asked: "Nord", found: "Nord stasjon", point: [62.4199, 9.2999] },
  ];
  const route = (options: { name?: string; prefer: ("built" | "construction")[] }) => {
    const drawing = routeAlong(ways, stops, { kind: "rail", named: () => false, ...options });
    if ("error" in drawing) throw new Error(drawing.error);
    return drawing;
  };
  // Shortest, as built.
  expect(route({ prefer: ["built"] }).parts.map((part) => part.names[0])).toEqual(["Gamlebanen"]);
  // The new line's name, or its phase, takes it the longer way.
  expect(route({ name: "Nybanen", prefer: ["built"] }).parts.map((part) => part.names[0])).toEqual(["Nybanen"]);
  expect(route({ prefer: ["construction"] }).parts.map((part) => part.names[0])).toEqual(["Nybanen"]);
  const named = route({ name: "Nybanen", prefer: ["built"] });
  expect(named.parts[0]).toMatchObject({ named: true, lifecycle: "construction" });
  expect(named.points[0][0]).toBeCloseTo(62.4, 4);
  expect(named.points.at(-1)![0]).toBeCloseTo(62.42, 4);

  // A place far from any railway is said so, not routed to.
  const far = routeAlong(ways, [stops[0], { asked: "Fjell", found: "Fjell", point: [62.6, 9.3] }], {
    kind: "rail",
    prefer: ["built"],
    named: () => false,
  });
  expect(far).toHaveProperty("error");
  expect((far as { error: string }).error).toContain("«Fjell»");
});

test("trims a line to the stretch between two places, from the first to the second", () => {
  const line: Point[] = [
    [62.5, 9.3],
    [62.51, 9.3],
    [62.52, 9.3],
    [62.53, 9.3],
  ];
  const { line: cut } = trimLine(line, [62.525, 9.3001], [62.505, 9.2999]);
  expect(cut[0][0]).toBeCloseTo(62.525, 4);
  expect(cut.at(-1)![0]).toBeCloseTo(62.505, 4);
  expect(cut.length).toBe(4);
});

test("an area is its largest outline, joined from pieces; a dot on its address is sure; a sketch is rough", () => {
  const lat = 62.6;
  const corners: Point[] = [
    [lat, 9.3],
    [lat, 9.302],
    [lat + 0.001, 9.302],
    [lat + 0.001, 9.3],
  ];
  // An outer ring in two open ways sharing their ends.
  const [a, b, c, d] = [nextNode++, nextNode++, nextNode++, nextNode++];
  const halves = [
    way(10, [corners[0], corners[1], corners[2]], {}, [a, b, c]),
    way(11, [corners[2], corners[3], corners[0]], {}, [c, d, a]),
  ];
  const area = areaFromWays(halves, { method: "osm", id: "r1", tags: { name: "Testtomta" }, named: true });
  if ("error" in area) throw new Error(area.error);
  expect(area.shape).toBe("area");
  expect(area.points).toHaveLength(4);
  expect(ringArea(area.points)).toBeCloseTo(ringArea(corners), -1);
  expect(
    assessDrawing(area, { ...facts, title: "Testtomta", categories: ["Bolig"] }, [], dovre).grade,
  ).toBe("sure");

  // Two parts as large: only one is kept, so it isn't sure.
  const far = corners.map(([y, x]): Point => [y + 0.01, x]);
  const twice = areaFromWays(
    [way(12, [...corners, corners[0]], {}, [1e6, 1e6 + 1, 1e6 + 2, 1e6 + 3, 1e6]), way(13, [...far, far[0]], {}, [2e6, 2e6 + 1, 2e6 + 2, 2e6 + 3, 2e6])],
    { method: "osm", id: "r2", tags: { name: "Testtomta" }, named: true },
  );
  if ("error" in twice) throw new Error(twice.error);
  expect(twice.notes[0]).toContain("2 deler");
  expect(assessDrawing(twice, { ...facts, title: "Testtomta", categories: ["Bolig"] }, [], dovre).grade).toBe("likely");

  const dot: Drawing = {
    shape: "dot",
    points: [[62.6, 9.3]],
    method: "dot",
    parts: [{ kind: "address", names: ["Testveien 1"], refs: [], size: 0, ids: [], named: true }],
    gap: 0,
    leftOut: 0,
    places: [{ asked: "Testveien 1", found: "Testveien 1", point: [62.6, 9.3] }],
    notes: [],
  };
  expect(assessDrawing(dot, { ...facts, title: "Testhuset", categories: ["Bolig"] }, [], dovre).grade).toBe("sure");

  const sketch = sketchLine([
    { asked: "A", found: "A", point: [62.7, 9.3] },
    { asked: "B", found: "B", point: [62.8, 9.4] },
  ]);
  expect(assessDrawing(sketch, facts, [], dovre).grade).toBe("rough");
});

test("knows a route between the ends its title names", () => {
  const place = (name: string): FoundPlace => ({ asked: name, found: `${name} stasjon`, point: [62, 9] });
  expect(titleEnds("E18 Lysaker – Ramstadsletta", [place("Lysaker"), place("Ramstadsletta")])).toBe(true);
  expect(titleEnds("Sandbukta – Moss – Såstad", [place("Såstad"), place("Moss"), place("Sandbukta")])).toBe(true);
  expect(titleEnds("E18 Lysaker – Ramstadsletta", [place("Lysaker"), place("Sandvika")])).toBe(false);
  expect(titleEnds("Follobanen", [place("Oslo S"), place("Ski")])).toBe(false);
});

test("the server's own check of a drawing: valid, in its place, over no project", () => {
  const line: Point[] = [
    [62.2, 9.3],
    [62.25, 9.3],
  ];
  const project = { title: "Testbanen", categories: ["Jernbane"], city: "Innlandet", geometry: line, geometryType: "line" as const };
  expect(drawingProblems(project, [], placesAt)).toEqual([]);
  expect(drawingProblems({ ...project, city: "Oslo" }, [], placesAt)).toEqual(["Tegningen ligger ikke i Oslo"]);
  expect(drawingProblems({ ...project, geometry: [[62.2, 9.3], [62.2, 9.3]] }, [], placesAt)).toContain("Linjen er for kort");
  expect(
    drawingProblems(project, [{ id: "p1", title: "Testbanen", categories: ["Jernbane"], geometry: line, geometryType: "line" }], placesAt),
  ).toEqual(["Ligger over «Testbanen» (p1)"]);
  // An outline crossing itself.
  const bow: Point[] = [
    [62.2, 9.3],
    [62.201, 9.302],
    [62.201, 9.3],
    [62.2, 9.302],
  ];
  expect(drawingProblems({ ...project, geometryType: "area", geometry: bow }, [], placesAt)).toContain(
    "Området er ikke et gyldig omriss",
  );
  // A dot on its address.
  expect(drawingProblems({ ...project, geometryType: "area", geometry: [[62.2, 9.3]] }, [], placesAt)).toEqual([]);
});
