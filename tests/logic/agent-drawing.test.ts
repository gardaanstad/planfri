import { expect, test } from "bun:test";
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
  layerNamed,
  lineFromWays,
  namedIn,
  ownerOrg,
  type OsmTags,
  type OsmWay,
  readDrawingSpec,
  ringArea,
  routeAlong,
  sketchLine,
  titleEnds,
  trimLine,
  wayMatches,
} from "../../app/lib/agent-drawing";
import type { Point } from "../../app/lib/data";
import {
  applyTransform,
  closeMask,
  fillRings,
  fitTransform,
  followInk,
  gridLabels,
  gridTransform,
  inkOutline,
  type Mask,
  nearestOnLines,
  project,
  projections,
  refineTransform,
  residuals,
  robustFit,
  thin,
  transformScale,
  unproject,
  type XY,
} from "../../app/lib/georef";
import { distance, pathLength } from "../../app/lib/osm-candidates";
import { placesNear } from "../../app/lib/places";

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
  // A dot on an address, a place, or a spot.
  expect(readDrawingSpec({ dot: "Bodø lufthavn, Bodø" })).toEqual({ method: "dot", at: "Bodø lufthavn, Bodø" });
  expect(readDrawingSpec({ dot: [67.27, 14.37] })).toEqual({ method: "dot", at: [67.27, 14.37] });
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
    { dot: [10, 10] },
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
  // A road on an old railway's bed: whichever is asked for.
  expect(classifyWay({ railway: "razed", highway: "trunk" })).toMatchObject({ kind: "rail", lifecycle: "abandoned" });
  expect(classifyWay({ railway: "razed", highway: "trunk" }, "road")).toMatchObject({ kind: "road", lifecycle: "built" });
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
  // The agent has looked: it's another project there.
  expect(assessDrawing(drawing, { ...facts, distinct: ["prosjekt-test"] }, [existing], dovre).grade).toBe("sure");
  // Nor is it the long line it's a stretch of.
  const long: ExistingProject = { ...existing, geometry: [[61.9, 9.3], [62.6, 9.3]] };
  const stretch = assessDrawing(drawing, facts, [long], dovre);
  expect(stretch.grade).toBe("sure");
  expect(stretch.overlaps[0].share).toBeGreaterThan(0.9);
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

test("a route starts on the line in use, not a stub of removed track beside the station", () => {
  const ways = [
    // The line in use, 300 m from the stations.
    way(1, [[62.4, 9.3], [62.41, 9.3], [62.42, 9.3]], { railway: "rail", name: "Banen" }, [1, 2, 3]),
    // Stubs of removed track, closer, joined to nothing.
    way(2, [[62.4, 9.3055], [62.4005, 9.3055]], { railway: "abandoned" }, [11, 12]),
    way(3, [[62.42, 9.3055], [62.4195, 9.3055]], { railway: "razed" }, [21, 22]),
  ];
  const stops: FoundPlace[] = [
    { asked: "Sør", found: "Sør stasjon", point: [62.4, 9.306] },
    { asked: "Nord", found: "Nord stasjon", point: [62.42, 9.306] },
  ];
  const drawing = routeAlong(ways, stops, { kind: "rail", prefer: ["built"], named: () => false });
  if ("error" in drawing) throw new Error(drawing.error);
  expect(drawing.parts.map((part) => part.names[0])).toEqual(["Banen"]);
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
  // Unspaced dash, and a place spelt a letter apart from the title.
  expect(titleEnds("Langset–Kleverud", [place("Langset"), place("Kleiverud")])).toBe(true);
  expect(titleEnds("Langset – Kleverud", [place("Langset"), place("Kleppe")])).toBe(false);
  expect(titleEnds("Nord-Norgebanen", [place("Nord"), place("Norgebanen")])).toBe(false);
});

test("the server's own check of a drawing: valid, in its place, and no copy of a project", () => {
  const line: Point[] = [
    [62.2, 9.3],
    [62.25, 9.3],
  ];
  const project = { title: "Testbanen", categories: ["Jernbane"], city: "Innlandet", geometry: line, geometryType: "line" as const };
  expect(drawingProblems(project, [], placesNear)).toEqual([]);
  expect(drawingProblems({ ...project, city: "Oslo" }, [], placesNear)).toEqual(["Tegningen ligger ikke i Oslo, men i Innlandet"]);
  // A long line is in every place along it, and only begins in Norway when it's a cable abroad.
  const north: Point[] = [[61.2, 10.4], [62.3, 9.6], [63.4, 10.4]];
  expect(drawingProblems({ ...project, geometry: north }, [], placesNear)).toEqual([]);
  expect(drawingProblems({ ...project, city: "Agder", geometry: [[58.2, 6.8], [53.4, 6.9]] }, [], placesNear)).toEqual([]);
  expect(drawingProblems({ ...project, geometry: [[53.4, 6.9], [53.6, 6.9]] }, [], placesNear)).toEqual(["Tegningen ligger utenfor Norge"]);
  expect(drawingProblems({ ...project, geometry: [[62.2, 9.3], [62.2, 9.3]] }, [], placesNear)).toContain("Linjen er for kort");
  const there: ExistingProject = { id: "p1", title: "Testbanen", categories: ["Jernbane"], geometry: line, geometryType: "line" };
  expect(drawingProblems(project, [there], placesNear)).toEqual(["Ligger der «Testbanen» (p1) gjør: er det samme prosjekt?"]);
  expect(drawingProblems(project, [there], placesNear, { distinct: ["p1"] })).toEqual([]);
  expect(drawingProblems(project, [there], placesNear, { change: true })).toEqual([]);
  // A stretch of a longer line is no copy of it.
  expect(drawingProblems(project, [{ ...there, geometry: [[61.9, 9.3], [62.6, 9.3]] }], placesNear)).toEqual([]);
  // An outline crossing itself.
  const bow: Point[] = [
    [62.2, 9.3],
    [62.201, 9.302],
    [62.201, 9.3],
    [62.2, 9.302],
  ];
  expect(drawingProblems({ ...project, geometryType: "area", geometry: bow }, [], placesNear)).toContain(
    "Området er ikke et gyldig omriss",
  );
  // A dot on its address.
  expect(drawingProblems({ ...project, geometryType: "area", geometry: [[62.2, 9.3]] }, [], placesNear)).toEqual([]);
});

// ------------------------------------------------- what OSM doesn't have

test("reads plan drawings, map traces, plots, layers and NVDB in a drawing's spec", () => {
  expect(
    readDrawingSpec({
      plan: "https://example.no/kart.jpg",
      control: [
        { at: [755, 80], place: "Stokke stasjon" },
        { at: [435, 651], map: "m1.png", px: [484, 687] },
        { at: [10, 10], point: [59.1, 10.2] },
      ],
      match: [{ ink: "#b49650", osm: "rail" }],
      line: [
        [755, 80],
        [435, 651],
      ],
      ink: "#a80000",
    }),
  ).toEqual({
    method: "plan",
    pieces: [
      {
        plan: "https://example.no/kart.jpg",
        control: [
          { at: [755, 80], place: "Stokke stasjon" },
          { at: [435, 651], map: "m1.png", px: [484, 687] },
          { at: [10, 10], point: [59.1, 10.2] },
        ],
        match: [{ ink: "#b49650", osm: "rail" }],
        line: [
          [755, 80],
          [435, 651],
        ],
        ink: "#a80000",
      },
    ],
  });
  expect(readDrawingSpec({ map: "m1.png", area: [[1, 1], [9, 1], [9, 9]] })).toEqual({
    method: "plan",
    pieces: [{ map: "m1.png", area: [[1, 1], [9, 1], [9, 9]] }],
  });
  expect(
    readDrawingSpec({ pieces: [{ plan: "a.pdf", page: 3, crop: [0, 0, 100, 100], line: [[1, 1], [2, 2]] }, { map: "m.png", line: [[3, 3], [4, 4]] }] }),
  ).toMatchObject({ method: "plan", pieces: [{ plan: "a.pdf", page: 3, crop: [0, 0, 100, 100] }, { map: "m.png" }] });
  expect(readDrawingSpec({ plot: "4067/15, Larvik" })).toEqual({ method: "plot", plots: ["4067/15, Larvik"] });
  expect(readDrawingSpec({ plot: ["3909-4067/15", "Vassvikveien 5, 3263 Larvik"] })).toEqual({
    method: "plot",
    plots: ["3909-4067/15", "Vassvikveien 5, 3263 Larvik"],
  });
  expect(readDrawingSpec({ layer: "https://services.example.com/x/arcgis/rest/services/A/FeatureServer/0", where: "parsell = 'X'" })).toEqual({
    method: "layer",
    url: "https://services.example.com/x/arcgis/rest/services/A/FeatureServer/0",
    where: "parsell = 'X'",
  });
  expect(readDrawingSpec({ nvdb: 1017729339 })).toEqual({ method: "nvdb", id: 1017729339 });
  for (const wrong of [
    { plan: "a.jpg" },
    { plan: "a.jpg", line: [[1, 1]] },
    { plan: "a.jpg", line: [[1, 1], [2, 2]], area: [[1, 1], [2, 2], [3, 3]] },
    { plan: "a.jpg", fill: [[1, 1]] },
    { plan: "a.jpg", line: [[1, 1], [2, 2]], control: [{ at: [1, 1] }] },
    { plan: "a.jpg", line: [[1, 1], [2, 2]], control: [{ at: [1, 1], place: "A", address: "B" }] },
    { plan: "a.jpg", line: [[1, 1], [2, 2]], match: [{ ink: "#000", osm: "river" }] },
    { plan: "a.jpg", line: [[1, 1], [2, 2]], crop: [10, 10, 5, 5] },
    { plan: "a.jpg", line: [[-1, 1], [2, 2]] },
    { map: "m.png", fill: [[1, 1]] },
    { map: "m.png", line: [[1, 1], [2, 2]], ink: "#000" },
    { pieces: [{ plan: "a.jpg", area: [[1, 1], [2, 2], [3, 3]] }, { map: "m.png", line: [[1, 1], [2, 2]] }] },
    { plot: [] },
    { layer: "https://example.com/layer" },
    { nvdb: "x" },
  ])
    expect(readDrawingSpec(wrong)).toHaveProperty("error");
});

test("a plan drawing or a trace is likely right, and one that fits badly is a sketch", () => {
  const line: Point[] = [
    [62.2, 9.3],
    [62.25, 9.3],
  ];
  const plan: Drawing = {
    shape: "line",
    points: line,
    method: "plan",
    parts: [{ kind: "plan", names: ["kart.jpg"], refs: [], size: pathLength(line), ids: [], named: false }],
    gap: 0,
    leftOut: 0,
    places: [],
    notes: ["Tegnet etter kart.jpg, lagt på kartet etter 3 kontrollpunkter (avvik opptil 20 m)"],
    misfit: 20,
  };
  const fair = assessDrawing(plan, facts, [], dovre);
  expect(fair.grade).toBe("likely");
  // Not held to OSM's names or kinds: it isn't made of OSM's ways.
  expect(fair.issues.map((issue) => issue.text)).toEqual(["Tegnet etter en plantegning lagt på kartet, ikke fra OpenStreetMap"]);
  expect(assessDrawing({ ...plan, misfit: 600 }, facts, [], dovre).grade).toBe("rough");
  expect(drawingSummary(plan)).toBe("Tegnet etter kart.jpg, lagt på kartet etter 3 kontrollpunkter (avvik opptil 20 m), 5,6 km");
  // A developer's layer naming the project is as sure as OSM; one that doesn't name it isn't.
  const layer: Drawing = { ...plan, method: "layer", misfit: undefined, parts: [{ ...plan.parts[0], kind: "layer", named: true }] };
  expect(assessDrawing(layer, facts, [], dovre).grade).toBe("sure");
  expect(assessDrawing({ ...layer, parts: [{ ...layer.parts[0], named: false }] }, facts, [], dovre).grade).toBe("likely");
});

test("knows the developers' own map layers and when they name the project", () => {
  expect(ownerOrg("ole.magnus.tonsberg@nyeveier.no_nyeveieras")).toBe("Nye Veier");
  expect(ownerOrg("kirhog_kart_vegves")).toBe("Statens vegvesen");
  expect(ownerOrg("admin_banenor")).toBe("Bane NOR");
  expect(ownerOrg("Norconsult")).toBeUndefined();
  expect(ownerOrg(undefined)).toBeUndefined();
  // The project's two ends among the layer's names: two parcels of one road.
  expect(layerNamed(["E16 Skaret-Høgkastet", "E16 Høgkastet-Hønefoss", "RP"], "E16 Skaret – Hønefoss")).toBe(true);
  expect(layerNamed(["Ringeriksbanen"], "Ringeriksbanen")).toBe(true);
  expect(layerNamed(["E6 GSV Enebakkveien, delstrekning 1 fra Ryen til Sandstuveien"], "E6 Enebakkveien Ryen - Sandstuveien")).toBe(true);
  expect(layerNamed(["E39 Mandal-Lyngdal"], "E16 Skaret – Hønefoss")).toBe(false);
  expect(layerNamed(["Rv.80 Sykkelvei med fortau, Thallekrysset-Snippen (Politihuset)"], "Rv. 80 Thallekrysset–Snippen")).toBe(true);
});

// ---------------------------------------------------- putting it on the map

test("projects to and from UTM and NTM as Kartverket does", () => {
  // Karl Johans gate 22, Oslo, as Kartverket's address register gives it in each.
  const at: Point = [59.9132131480396, 10.740325239380262];
  for (const [name, easting, northing] of [
    ["UTM32", 597317.9998384, 6643025.0027438],
    ["UTM33", 261892.4039421, 6649409.8763595],
    ["NTM10", 113445.2367662, 1213145.4885117],
  ] as const) {
    const [e, n] = project(projections[name], at);
    expect(Math.abs(e - easting)).toBeLessThan(0.01);
    expect(Math.abs(n - northing)).toBeLessThan(0.01);
    const [lat, lng] = unproject(projections[name], [easting, northing]);
    expect(distance([lat, lng], at)).toBeLessThan(0.01);
  }
});

test("fits a drawing to its control points, and leaves out a wrong one", () => {
  // A drawing at 2 m a pixel, turned 20°, its y running down.
  const turn = (20 * Math.PI) / 180;
  const truth = { kind: "similarity" as const, m: [2 * Math.cos(turn), 2 * Math.sin(turn), 1000, 2 * Math.sin(turn), -2 * Math.cos(turn), 5000] as [number, number, number, number, number, number] };
  const spots: [number, number][] = [
    [0, 0],
    [800, 50],
    [100, 900],
    [700, 700],
    [400, 400],
  ];
  const pairs = spots.map((u) => ({ u, x: applyTransform(truth, u) }));
  const fit = fitTransform(pairs)!;
  expect(transformScale(fit)).toBeCloseTo(2, 6);
  expect(Math.max(...residuals(fit, pairs))).toBeLessThan(1e-6);
  // One paired with the wrong spot, 900 m off: dropped, the rest fit exactly.
  const wrong = pairs.map((pair, i) => (i === 2 ? { ...pair, x: [pair.x[0] + 900, pair.x[1]] as [number, number] } : pair));
  const robust = robustFit(wrong);
  expect(robust.kept).toEqual([0, 1, 3, 4]);
  expect(Math.max(...residuals(robust.transform!, pairs.filter((_, i) => i !== 2)))).toBeLessThan(1e-6);
});

test("reads a plankart's printed grid, its inset's and other numbers aside", () => {
  // A 1:1000 sheet at 72 dpi: 0.3528 m a pixel, labels by the grid lines 100 m apart.
  const metres = 0.3528;
  const label = (text: string, x: number, y: number) => ({ text, x: x - 4, y: y - 4, w: 8, h: 8 });
  const labels = [
    ...[0, 1, 2, 3].map((i) => label(`Ø${595600 + i * 100}`, 50 + (i * 100) / metres, 2900)),
    ...[0, 1, 2, 3].map((i) => label(`N ${6647400 - i * 100}`, 2330, 160 + (i * 100) / metres)),
    // An overview inset at another scale, a date, a scale bar.
    label("595700", 1860, 3340),
    label("595800", 1980, 3340),
    label("6646600", 2340, 3330),
    label("6646700", 2340, 3210),
    label("17.06.2019", 100, 2970),
    label("500", 300, 3100),
  ];
  const found = gridLabels(labels);
  expect(found.filter((l) => l.axis === "e")).toHaveLength(6);
  const grid = gridTransform(found)!;
  expect(grid.used).toBe(8);
  expect(grid.error).toBeLessThan(0.01);
  expect(transformScale(grid.transform)).toBeCloseTo(metres, 6);
  const [e, n] = applyTransform(grid.transform, [50, 160]);
  expect(Math.round(e)).toBe(595600);
  expect(Math.round(n)).toBe(6647400);
});

test("pulls a roughly placed drawing onto the features its ink shows", () => {
  // A railway curving through a quarter circle and on, in metres, and the drawing's pixels of it at 5 m a pixel.
  const railway: XY[] = [];
  for (let i = 0; i <= 60; i++) railway.push([i * 20, 0]);
  for (let i = 1; i <= 40; i++) {
    const angle = (i / 40) * (Math.PI / 2);
    railway.push([1200 + 800 * Math.sin(angle), 800 - 800 * Math.cos(angle)]);
  }
  for (let i = 1; i <= 40; i++) railway.push([2000, 800 + i * 20]);
  const truth = { kind: "similarity" as const, m: [5, 0, 0, 0, -5, 0] as [number, number, number, number, number, number] };
  const inverse = ([x, y]: XY): XY => [x / 5, -y / 5];
  const ink = railway.map(inverse);
  // Placed 300 m off and turned 3°, as names would.
  const turn = (3 * Math.PI) / 180;
  const rough = { kind: "similarity" as const, m: [5 * Math.cos(turn), 5 * Math.sin(turn), 250, 5 * Math.sin(turn), -5 * Math.cos(turn), 150] as [number, number, number, number, number, number] };
  const refined = refineTransform(rough, ink, nearestOnLines([railway]), [], { reach: 800 });
  expect(refined.median).toBeLessThan(2);
  for (const u of [[0, 0], [240, 0], [400, -320]] as XY[]) {
    const [a, b] = [applyTransform(refined.transform, u), applyTransform(truth, u)];
    expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(5);
  }
});

test("follows a drawn line and fills a drawn area", () => {
  // A 200 × 120 drawing: an arc of ink 3 px wide, with a gap (a dotted tunnel).
  const width = 200;
  const height = 120;
  const data = new Uint8Array(width * height);
  for (let x = 10; x < 190; x++) {
    if (x > 90 && x < 100) continue;
    const y = Math.round(100 - 0.008 * (x - 100) ** 2 * -1 - 80);
    for (let d = -1; d <= 1; d++) data[(y + d) * width + x] = 1;
  }
  const mask: Mask = { data, width, height };
  const path = followInk(mask, [[10, 85], [189, 85]]);
  // It keeps to the ink, but for the gap.
  const off = path.filter(([x, y]) => !data[y * width + x]).length;
  expect(off).toBeLessThan(15);
  expect(path[0][0]).toBe(10);
  expect(path.at(-1)![0]).toBe(189);

  // A filled square crossed by a thin line and holding a label: one area.
  const square = new Uint8Array(width * height);
  for (let y = 20; y < 100; y++)
    for (let x = 40; x < 160; x++) square[y * width + x] = x === 100 || (y > 50 && y < 60 && x > 60 && x < 80) ? 0 : 1;
  const outline = inkOutline(closeMask({ data: square, width, height }, 1), [[50, 30]])!;
  const xs = outline.map((p) => p[0]);
  const ys = outline.map((p) => p[1]);
  expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([40, 159, 20, 99]);
  // Rings filled side by side, a sliver between them closed, make one.
  const joined = closeMask(fillRings([[[10, 10], [50, 10], [50, 50], [10, 50]], [[50.4, 10], [90, 10], [90, 50], [50.4, 50]]], 100, 60), 1);
  const both = inkOutline(joined, [[20, 20]])!;
  expect(Math.max(...both.map((p) => p[0])) - Math.min(...both.map((p) => p[0]))).toBeGreaterThan(75);
  expect(thin([[0, 0], [1, 0.1], [2, 0], [3, 0]], 0.5)).toEqual([[0, 0], [3, 0]]);
});

test("a name that says the kind another way is the same, another station's isn't", () => {
  const named = (name: string, title: string) => namedIn({ name }, title);
  expect(named("Nore I kraftstasjon", "Nore I kraftverk")).toBe(true);
  expect(named("Saurdal pumpekraftverk", "Saurdal kraftverk")).toBe(true);
  expect(named("Sogndal lufthamn", "Sogndal lufthavn, Haukåsen")).toBe(true);
  expect(named("Nea & Tya kraftverk", "Nea kraftverk")).toBe(true);
  expect(named("Solbergfoss I kraftverk", "Solbergfoss kraftverk")).toBe(true);
  expect(named("Solbergfoss II kraftverk", "Solbergfoss kraftverk")).toBe(false);
  expect(named("Nore II kraftverk", "Nore I kraftverk")).toBe(false);
  expect(named("Tya kraftverk", "Nea kraftverk")).toBe(false);
  expect(named("Flyplassen", "Sogndal lufthavn")).toBe(false);
  expect(named("Kraftstasjon", "Nea kraftverk")).toBe(false);
});
