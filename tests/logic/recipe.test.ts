import { expect, test } from "bun:test";
import { mapDrawing as schema } from "../../app/lib/community-rules";
import type { Point } from "../../app/lib/data";
import { adviceOn } from "../../app/lib/map-drawing/advice";
import { planeAt } from "../../app/lib/draw-geometry";
import { type DrawnRoad, type MapDrawing, changedElements, cleanDrawing, isRing, placeKey, placeOf, usualLanes } from "../../app/lib/map-drawing/model";
import { type RecipeContext, asideFor, drawRecipe, keptIn, lanesBetween } from "../../app/lib/map-drawing/recipe";
import { armOut, crossroads, interchange, interchangeKinds, laidIn, parkingBays, roundabout, square, stopAt, treeRows, builtOut } from "../../app/lib/map-drawing/stamps";
import { type Raw, readDrawing, writeDrawing } from "../../app/lib/research-drawing";
import { gridControl } from "../../app/lib/agent-drawing";
import { gridLabels } from "../../app/lib/georef";
import { readStrip } from "../../app/lib/research-sections";
import { readRawInput } from "../../app/lib/raw-input";
import { formatResearch, projectResearch } from "../../app/lib/research-json";
import type { CrossSection, Lane } from "../../app/lib/street";
import { seedProjects } from "../../scripts/seed-data";
import { streetLine } from "../../app/lib/street-geometry";

// The project's street runs 400 m north; Sidegata crosses it half way, Bakgata runs beside it 100 m east.
const plane = planeAt([59.92, 10.75]);
const at = (east: number, north: number): Point => placeOf(plane.from([east, north]));
const place = (point: Point) => plane.to(point);
const way = (id: number, name: string, ...points: [number, number][]) => streetLine(id, { highway: "residential", name, lanes: "2" }, points.flatMap(([east, north]) => at(east, north)))!;
const section: CrossSection = {
  id: "x-1",
  name: "Midt i gata",
  at: at(0, 100),
  bearing: 0,
  after: [{ kind: "walk", width: 3 }, { kind: "car", width: 3, dir: "backward" }, { kind: "car", width: 3, dir: "forward" }, { kind: "green", width: 2, trees: true }, { kind: "walk", width: 3 }],
};
const context: RecipeContext = {
  line: [at(0, 0), at(0, 400)],
  sections: [section],
  streets: [way(1, "Sidegata", [-150, 200], [0, 200]), way(2, "Sidegata", [0, 200], [100, 200], [200, 200]), way(3, "Bakgata", [100, 0], [100, 200], [100, 400])],
};
const drawn = (recipe: Raw, more: Partial<RecipeContext> = {}) => {
  const made = drawRecipe(recipe, { ...context, ...more });
  expect(made.warnings).toEqual([]);
  if (made.drawing) expect(JSON.stringify(schema.parse(made.drawing))).toBe(JSON.stringify(made.drawing));
  return made;
};
const near = (point: Point, east: number, north: number, off = 0.4) => {
  const [x, y] = place(point);
  expect(Math.hypot(x - east, y - north)).toBeLessThan(off);
};
const road = (id: string, drawing: MapDrawing | undefined) => drawing!.roads.find((one) => one.id === id)!;

test("a place is said by what it's beside", () => {
  const spots: [unknown, number, number][] = [
    [at(20, 30), 20, 30],
    [{ on: "line", along: 120 }, 0, 120],
    [{ on: "line", along: "25 %", right: 5 }, 5, 100],
    [{ on: "line", along: "Sidegata -20", right: -4 }, -4, 180],
    [{ on: "line", along: "Sidegata", ahead: 10 }, 0, 210],
    // By the planned strips: the kerb is 3 m from the line, the grass from there to 5.
    [{ on: "line", along: 100, right: "kerb" }, 3, 100],
    [{ on: "line", along: 100, right: "-edge +1" }, -7, 100],
    [{ on: "line", along: 100, right: "strip 4" }, 4, 100],
    [{ cross: ["Bakgata", "Sidegata"] }, 100, 200],
    // Today's streets run eastward, so their right is south.
    [{ on: "Sidegata", along: "Bakgata +10", right: 3 }, 110, 197],
    [{ from: { cross: ["line", "Sidegata"] }, north: 12, east: -7 }, -7, 212],
    [{ from: at(10, 10), bearing: "east", ahead: 30, right: 5 }, 40, 5],
    [{ plan: "C1", px: [10, 20] }, 10, -20],
  ];
  for (const [said, east, north] of spots) {
    const { places } = drawn({ places: { her: said } }, { plans: { C1: ([x, y]) => at(x, -y) } });
    near(places[0].at, east, north);
  }
  const wrong = (said: unknown) => drawRecipe({ places: { her: said } }, context).warnings.join();
  expect(wrong({ on: "Storgata", along: 5 })).toContain("fant ingen linje «Storgata»");
  expect(wrong({ on: "Storgata", along: 5 })).toContain("Sidegata");
  expect(wrong({ on: "line", along: 900 })).toContain("er 400 m");
  expect(wrong({ on: "line", along: "Bakgata" })).toContain("møter ikke");
  expect(wrong({ on: "line" })).toContain(`"along"`);
  expect(wrong({ on: "line", along: 100, right: "strip 9" })).toContain("4 green");
});

test("a road follows lines, meets what it's placed on, and changes along the way", () => {
  const { drawing, said } = drawn({
    roads: [
      { as: "gata", section: "Midt i gata", path: [{ follow: "line", from: 50, to: 350 }], changes: [{ from: 220, to: 260, level: 1 }] },
      { as: "ny", strips: ["car 3 backward", "car 3 forward"], path: [{ on: "gata", along: 60 }, { from: { on: "gata", along: 60 }, right: 50 }, { on: "Bakgata", along: 110 }] },
      { as: "ved", kind: "path", path: { follow: "gata", from: "end", to: "start", right: 12 } },
    ],
  });
  // Its strips are its section's, and it's cut where it's a bridge.
  expect(road("r-gata", drawing).lanes.map(({ kind }) => kind)).toEqual(["walk", "car", "car", "green", "walk"]);
  const pieces = ["r-gata", "r-gata-2", "r-gata-3"].map((id) => road(id, drawing));
  expect(pieces.map(({ level }) => level)).toEqual([0, 1, 0].slice(0, pieces.length));
  expect(pieces[0].line.at(-1)).toEqual(pieces[1].line[0]);
  // Sidegata's own point is one of its: they meet there.
  expect(pieces[0].line.map(placeKey)).toContain(placeKey(at(0, 200)));
  expect(said.join()).toContain("Sidegata");
  // The new one begins in a point of the street, and ends on Bakgata.
  const ny = road("r-ny", drawing);
  expect(pieces[0].line.map(placeKey)).toContain(placeKey(ny.line[0]));
  near(ny.line.at(-1)!, 100, 110);
  const ved = road("r-ved", drawing);
  near(ved.line[0], 12, 350);
  near(ved.line.at(-1)!, 12, 50);
});

test("a road that changes keeps an edge where it was, by itself or as it's told", () => {
  const strips = ["walk 3", "car 3 backward", "car 3 forward", "walk 3"];
  const turning = ["walk 3", "car 3 backward", "car 3 forward", "car 3 forward", "walk 3"];
  const lanes = (all: string[]) => all.map((one) => readStrip(one) as Lane);
  expect(keptIn(lanes(strips), lanes(turning))).toBe("left");
  expect(keptIn(lanes(strips), lanes(["walk 3", "parking 2", ...strips.slice(1)]))).toBe("right");
  expect(keptIn(lanes(strips), lanes(["walk 2", "car 3 backward", "car 3 forward", "walk 2"]))).toBe("middle");
  expect(asideFor(lanes(strips), lanes(turning), "left")).toBeCloseTo(1.5, 5);
  expect(lanesBetween(lanes(strips), lanes(turning), 1 / 3).map(({ width }) => width)).toEqual([3, 3, 3, 1, 3]);
  const middleAt = (change: Raw, path: unknown = [{ follow: "line" }]) => {
    const { drawing } = drawn({ roads: [{ as: "a", strips, path, changes: [{ from: 100, to: 300, strips: turning, ...change }] }] }, { streets: [] });
    const whole = drawing!.roads.find(({ lanes }) => lanes.length === 5 && lanes[3].width === 3)!;
    const line = whole.line.map(place);
    return line[line.length >> 1][0];
  };
  expect(middleAt({})).toBeCloseTo(1.5, 0);
  expect(middleAt({ keep: "right" })).toBeCloseTo(-1.5, 0);
  expect(middleAt({ keep: "middle" })).toBeCloseTo(0, 0);
  // Read off a plan along there, its path says where the middle is.
  expect(middleAt({}, [at(0, 0), at(0, 200), at(0, 400)])).toBeCloseTo(0, 0);
  // Said to take 60 m it takes them within the stretch, by steps.
  const { drawing } = drawn({ roads: [{ as: "a", strips, path: [{ follow: "line" }], changes: [{ from: 100, to: 300, strips: turning, over: 60 }] }] }, { streets: [] });
  expect(drawing!.roads.map(({ lanes }) => (lanes.length === 5 ? lanes[3].width : 0))).toEqual([0, 1, 2, 3, 2, 1, 0]);
});

test("a road is said by its kerbs, and one strip gives", () => {
  const side = (east: number) => [at(east, 50), at(east, 150)];
  const one = drawn({ roads: [{ as: "a", strips: ["walk 2", "car 3 backward", "car 3 forward"], left: side(20) }] }, { streets: [] });
  near(road("r-a", one.drawing).line[0], 23, 50);
  const both = drawn({ roads: [{ as: "a", strips: ["car 3 backward", "car 3 forward *"], left: side(20), right: side(27) }] }, { streets: [] });
  expect(road("r-a", both.drawing).lanes[0].width).toBe(3);
  expect(road("r-a", both.drawing).lanes[1].width).toBeCloseTo(4, 0);
  near(road("r-a", both.drawing).line[0], 23.5, 50);
});

test("today's streets go by the stretch that's said, a road may have a street's name, and a roundabout cuts its arms alone", () => {
  const gone = drawn({ things: [{ kind: "tree", at: at(50, 50) }], gone: [{ street: "Sidegata", from: { on: "line", along: 200 }, to: "Bakgata" }] });
  expect(gone.drawing!.gone).toEqual([{ way: 2, name: "Sidegata" }]);
  expect(gone.said.join()).toContain("w2 Sidegata (whole: 100 of its 200 m");
  expect(drawRecipe({ gone: [{ street: "Bakgata", at: at(-150, 160) }] }, context).warnings.join()).toContain("w1 Sidegata");
  const own = drawn({ roads: [{ as: "Bakgata", path: [{ on: "Bakgata", along: 50 }, { on: "Bakgata", along: 300 }] }] });
  near(road("r-bakgata", own.drawing).line[0], 100, 50);
  const round = drawn({
    roads: [
      { as: "vest", path: [at(20, 300), at(60, 300)] },
      { as: "ost", path: [at(60, 300), at(100, 300)] },
      { as: "sti", kind: "path", path: [at(20, 320), at(100, 320)] },
    ],
    stamps: [{ stamp: "roundabout", as: "rkj", at: at(60, 300), diameter: 28, reach: 5 }],
  }, { streets: [] });
  expect(round.said.join()).toContain("cuts r-vest, r-ost");
  expect(road("r-sti", round.drawing).line).toHaveLength(2);
  expect(round.drawing!.roads.some(({ lanes }) => lanes.some(({ kind }) => kind === "median"))).toBe(true);
});

test("things face the nearest road, and stand in a list of places; a crossing may have a refuge", () => {
  const { drawing } = drawn({
    roads: [{ as: "ny", kind: "street", path: [at(40, 0), at(40, 90)] }],
    things: [{ as: "benk", kind: "bench", at: [at(46, 20), at(34, 20)] }, { as: "langt", kind: "bench", at: at(-100, 20) }],
    lines: [{ as: "over", kind: "crossing", across: { on: "ny", along: 50 }, island: 2 }],
    areas: [{ as: "rund", surface: "grass", curve: true, ring: [at(60, 20), at(80, 20), at(80, 40), at(60, 40)] }],
    stamps: [{ stamp: "bay", as: "lomme", on: "ny", along: 70, length: 10, taper: 5, bus: true }],
  });
  expect(drawing!.things!.map(({ id, bearing }) => [id, bearing])).toEqual([["t-lomme-car-1", 0], ["t-benk", 270], ["t-benk-2", 90], ["t-langt", undefined]]);
  expect(drawing!.lines!.map(({ id }) => id)).toEqual(["l-over", "l-over-2"]);
  expect(drawing!.areas!.filter(({ surface }) => surface === "island")).toHaveLength(2);
  expect(drawing!.areas!.find(({ id }) => id === "f-rund")!.ring.length).toBeGreaterThan(10);
  expect(adviceOn(drawing!, { line: context.line, sections: [section] })).toEqual([]);
});

test("a control point may be the plan's own grid, and the grid is found however it's lettered", () => {
  expect(gridControl({ at: [10, 20], ntm10: [94700, 1590800] })).toEqual({ at: [10, 20], grid: "NTM10", en: [94700, 1590800] });
  expect(gridControl({ at: [10, 20], utm33: [7034800, 594700] })).toEqual({ at: [10, 20], grid: "UTM33", en: [594700, 7034800] });
  expect(gridControl({ at: [10, 20], ntm40: [94700, 1590800] })).toBeUndefined();
  const label = (text: string) => ({ text, x: 0, y: 0, w: 0, h: 0 });
  expect(gridLabels(["N 7034800", "X=1590800,00", "Y94700", "594 700 Ø", "1590900mN", "14.12"].map(label)).map(({ axis, value }) => [axis, value])).toEqual([["n", 7034800], ["n", 1590800], ["e", 94700], ["e", 594700], ["n", 1590900]]);
});

test("each stamp gives plain elements that may be stored", () => {
  const street = usualLanes("street");
  const line = [at(0, 0), at(0, 100)];
  const arms = [0, 90, 180, 270].map((bearing) => armOut(at(0, 0), bearing, street));
  const stamps = {
    roundabout: roundabout(at(0, 0), { arms, crossings: true }),
    crossroads: crossroads(at(0, 0), { arms, signals: true }),
    ...Object.fromEntries(interchangeKinds.map((kind) => [kind, interchange(at(0, 0), kind, { bearing: 30 })])),
    stop: stopAt({ line, from: 20, to: 50, offset: 3 }, { bench: true }),
    trees: treeRows({ line, offsets: [-5, 5], gaps: [{ at: at(0, 50), reach: 10 }] }),
    parking: parkingBays({ line, from: 10, to: 40, offset: -3 }, { cars: true }),
    buildout: builtOut({ line, from: 10, to: 20, offset: 3 }, { tree: true }),
    square: square([at(0, 0), at(30, 0), at(30, 20), at(0, 20)], { trees: 8, benches: 4, fountain: true }),
  };
  for (const [name, stamped] of Object.entries(stamps)) {
    const { roads, areas, lines, things } = stamped;
    const clean = cleanDrawing({ roads, areas, lines, things });
    expect([name, schema.safeParse(clean).success]).toEqual([name, true]);
    expect([name, clean!.roads.length]).toEqual([name, roads.length]);
    const advice = adviceOn(clean!, { line: [] }).filter((one) => !one.includes("carriageway"));
    expect([name, advice]).toEqual([name, []]);
  }
  expect(stamps.trees.lines).toHaveLength(4);
  // Every arm ends in a point of the ring.
  const ring = stamps.roundabout.roads.find(isRing)!;
  const keys = new Set(ring.line.map(placeKey));
  expect(stamps.roundabout.roads.filter(({ line }) => !isRing({ line }) && keys.has(placeKey(line[0])))).toHaveLength(4);
});

test("a roundabout laid on a drawn road cuts it, and its ends meet the new arms", () => {
  const through: DrawnRoad = { id: "r-1", kind: "street", line: [at(0, -200), at(0, 200)], lanes: usualLanes("street"), level: 0 };
  const { roads } = laidIn({ roads: [through] }, roundabout(at(0, 0), { arms: [0, 180].map((bearing) => armOut(at(0, 0), bearing, through.lanes)) }), (_, piece) => `r-1-${piece}`);
  const pieces = roads.filter(({ id }) => id === "r-1" || id === "r-1-2");
  expect(pieces).toHaveLength(2);
  for (const { line } of pieces) expect(line.some((point) => roads.some((other) => !pieces.includes(other) && other.line.some((one) => placeKey(one) === placeKey(point))))).toBe(true);
});

test("a recipe is the same each time, changes what it names, and comes back as it was written", () => {
  const recipe = {
    source: "https://example.com/plan.pdf",
    stamps: [{ stamp: "square", as: "torget", at: { on: "line", along: 300, right: 20 }, size: [16, 20], trees: 7 }],
    lines: [{ kind: "crossing", across: { on: "line", along: "Sidegata +10" } }, { as: "rad", kind: "trees", path: [{ follow: "line", from: 20, to: 90, right: "strip 4" }], every: 10 }],
    things: [{ as: "benk", kind: "bench", at: { on: "line", along: 50, right: "edge -0.5" } }],
    views: [{ name: "Torget", at: { on: "line", along: 300 }, reach: 60 }],
  };
  const first = drawn(recipe);
  expect(drawn(recipe, { had: first.drawing }).step).toEqual({});
  // What's sent is plain, and makes the same of what was there.
  expect(readDrawing(first.step, undefined, [section], () => {})).toEqual(first.drawing!);
  expect(readDrawing(writeDrawing(first.drawing), undefined, [section], () => {})).toEqual(first.drawing!);
  // From kerb to kerb, and the bench faces the street.
  const crossing = first.drawing!.lines!.find(({ kind }) => kind === "crossing")!;
  near(crossing.line[0], -3, 210);
  near(crossing.line[1], 3, 210);
  expect(first.drawing!.things!.find(({ id }) => id === "t-benk")!.bearing).toBe(270);

  const next = drawn({ things: [{ id: "t-benk", at: { on: "line", along: 60, right: "edge" } }], lines: [{ as: "rad", every: 8 }], remove: ["torget"] }, { had: first.drawing });
  expect(next.drawing!.areas).toBeUndefined();
  expect(next.drawing!.things!.map(({ id }) => id)).toEqual(["t-benk"]);
  expect(next.drawing!.lines!.find(({ id }) => id === "l-rad")!.every).toBeUndefined();
  expect(next.step.things).toHaveLength(1);
  expect((next.step.remove as string[]).length).toBeGreaterThan(3);
  expect(readDrawing(next.step, first.drawing, [section], () => {})).toEqual(next.drawing!);
  // On the site a place said in words is told, not guessed at.
  const warned: string[] = [];
  readDrawing({ things: [{ id: "t-x", kind: "tree", at: { on: "line", along: 5 } }] }, undefined, [], (what) => warned.push(what));
  expect(warned.join()).toContain("kjør research-skriptets check");
});

test("a project's drawing goes out as research and back, changed by id", () => {
  const { drawing } = drawn({ roads: [{ as: "ny", path: [at(30, 0), at(30, 90)] }], things: [{ as: "tre", kind: "tree", at: at(40, 20) }] });
  const project = { ...seedProjects[0], mapDrawing: drawing };
  const text = formatResearch(projectResearch(project));
  // Read back over the project it changes nothing.
  const again = readRawInput(text, project);
  expect("error" in again ? again.error : again.patch.mapDrawing).toBeUndefined();
  const changed = readRawInput(JSON.stringify({ planfri: 2, mapDrawing: { roads: [{ id: "r-ny", name: "Nyveien" }], remove: ["t-tre"] } }), project);
  if ("error" in changed) throw new Error(changed.error);
  expect(changed.filled).toEqual(["mapDrawing"]);
  expect(changed.patch.mapDrawing).toEqual({ roads: [{ ...drawing!.roads[0], name: "Nyveien" }] });
  expect(readRawInput(JSON.stringify({ planfri: 2, mapDrawing: null }), project)).toMatchObject({ patch: { mapDrawing: undefined }, filled: ["mapDrawing"] });
});

test("a road changed by its id leaves the pieces it goes on in, and those said again as they are stay to the letter", () => {
  const first = drawn({ roads: [{ as: "gata", kind: "main", path: [at(30, 0), at(30.04, 60), at(30, 120), at(30, 300)], changes: [{ from: 100, to: 160, level: 1 }] }] }).drawing!;
  expect(first.roads.map(({ id }) => id)).toEqual(["r-gata", "r-gata-2", "r-gata-3"]);
  const named = drawn({ roads: [{ id: "r-gata", name: "Nygata" }] }, { had: first });
  expect([...changedElements(first, named.drawing)]).toEqual(["r-gata"]);
  expect(road("r-gata", named.drawing)).toEqual({ ...first.roads[0], name: "Nygata" });
  // A point put on a line by hand is on it still.
  const had = { ...first, roads: first.roads.map((one, i) => (i ? one : { ...one, line: [one.line[0], at(30, 40), ...one.line.slice(1)] })) };
  const whole = writeDrawing(had) as { roads: Raw[] };
  expect(drawn(whole, { had }).step).toEqual({});
  expect([...changedElements(had, drawn({ roads: whole.roads.map((one) => (one.id === "r-gata-3" ? { ...one, name: "Sørgata" } : one)) }, { had }).drawing)]).toEqual(["r-gata-3"]);
  // Cut in two by its id, its new piece takes no other's.
  expect(drawn({ roads: [{ id: "r-gata", changes: [{ from: 0, to: 30, name: "Først" }] }] }, { had: first }).drawing!.roads.map(({ id }) => id).sort()).toEqual(["r-gata", "r-gata-2", "r-gata-3", "r-gata-4"]);
  // Drawn anew by its name, the old pieces go.
  expect(drawn({ roads: [{ as: "gata", path: [at(30, 0), at(30, 90)] }] }, { had: first }).drawing!.roads.map(({ id }) => id)).toEqual(["r-gata"]);
});

test("a file with nothing in one of its keys is still JSON", () => {
  expect(JSON.parse(formatResearch({ planfri: 2, title: "Ny vei", events: undefined }))).toEqual({ planfri: 2, title: "Ny vei" });
});

test("what looks wrong is told", () => {
  const one = (more: Partial<DrawnRoad>, ...line: [number, number][]): DrawnRoad => ({ id: "r-a", kind: "main", lanes: usualLanes("main"), level: 0, line: line.map(([east, north]) => at(east, north)), ...more });
  const said = (drawing: MapDrawing) => adviceOn(drawing, { line: context.line, sections: [section], streets: context.streets }).join("\n");
  expect(said({ roads: [one({}, [-80, 300], [-5, 300]), one({ id: "r-b" }, [-3, 250], [-3, 390])] })).toContain("without meeting it");
  expect(said({ roads: [one({ ramp: true }, [-100, 300], [-60, 300], [-60, 340])] })).toContain("tight for a ramp");
  expect(said({ roads: [one({}, [-80, 0], [-80, 200]), one({ id: "r-b" }, [-77, 0], [-77, 200])] })).toContain("lie over each other");
  expect(said({ roads: [one({ lanes: [...usualLanes("main")].reverse() }, [-80, 0], [-80, 200])] })).toContain("driven on the left");
  expect(said({ roads: [one({}, [2000, 0], [2000, 200])] })).toContain("from the project's line");
  expect(said({ roads: [], lines: [{ id: "l-a", kind: "crossing", line: [at(40, 60), at(48, 60)] }] })).toContain("isn't over any carriageway");
  expect(said({ roads: [], things: [{ id: "t-a", kind: "tree", at: at(1.5, 60) }] })).toContain("in the lanes");
});
