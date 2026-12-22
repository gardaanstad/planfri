import { expect, test } from "bun:test";
import type { Point } from "../../app/lib/data";
import { apart as metresApart, bentRoad, interchange, interchangeKinds, joinedAt, meets, movedPoint, tightestTurn, withRamp } from "../../app/lib/interchange-edit";
import { interchangeMesh, interchangePaths } from "../../app/lib/interchange-geometry";
import { interchangesOf } from "../../app/lib/interchange-read";
import { type JunctionRoad, cleanLayout, junctionSummary, roadSummary } from "../../app/lib/junction";
import { junctionsAlong, readJunction } from "../../app/lib/junction-read";
import { osmLanes } from "../../app/lib/osm-lanes";
import { type CrossSection, type Lane, cleanSection, layoutCaption, layoutOf, lineBetween, mainDeck, sectionsChange, turnedLayout } from "../../app/lib/street";
import { cutAcross, roadBeside } from "../../app/lib/street-cut";
import { layoutReach, planMesh, planStretches } from "../../app/lib/street-geometry";
import { buriedRoad, isRoad, oneWay, profileName, stackOf, tunnelOutline, tunnelProfile } from "../../app/lib/street-levels";
import { groundLine, worldOf } from "../../app/lib/street-line";
import { type Way, deck, e99, green, linesOf, roads } from "../street-fixtures";

const strips = (lanes: readonly Lane[]) => lanes.map(({ kind, width, dir }) => `${kind}${dir === "forward" ? "↑" : dir === "backward" ? "↓" : ""}${width}`).join(" ");

test("a tunnel has N500's profile for its width", () => {
  // The table's: how far out and how high the arcs' centres are, and the roof's radius.
  for (const [width, out, up, radius] of [
    [7.5, -0.775, 2.481, 3.594],
    [9.5, 0.225, 1.213, 5.212],
    [10.5, 0.725, 0.664, 5.95],
    [12.5, 1.725, -0.466, 7.458],
    [14, 2.475, -1.294, 8.575],
  ]) {
    const { wall, roof } = tunnelProfile(width);
    expect([wall.out, roof.up, roof.radius]).toEqual([expect.closeTo(out, 2), expect.closeTo(up, 2), expect.closeTo(radius, 2)]);
  }
  // Its outline from edge to edge of the road, the crown in the middle.
  const outline = tunnelOutline(14);
  expect(outline[0]).toEqual([expect.closeTo(-7, 2), expect.closeTo(0, 2)]);
  expect(outline.at(-1)).toEqual([expect.closeTo(7, 2), expect.closeTo(0, 2)]);
  expect(Math.max(...outline.map(([, y]) => y))).toBeCloseTo(7.28, 1);
  // Three lanes and their shoulders are a T14.
  expect(profileName(oneWay("forward", 3))).toBe("T14");
});

test("a section's levels are told, compared, stacked and turned round", () => {
  const layout = { lanes: [green], decks: [deck(), deck({ id: "d-2", form: "box", level: 8, offset: 3, tubes: [oneWay("backward", 2), oneWay("forward", 2)] })] };
  expect(layoutCaption(layout)).toBe("3 + 3 kjørefelt i tunnel · 2 + 2 kjørefelt under lokk · 20 m på bakken");
  // Levels of one form are told together, and what only lies between the lanes is left to the drawing.
  expect(layoutCaption({ lanes: oneWay("forward", 2), decks: [] })).toBe("2 kjørefelt · 10,5 m");
  expect(layoutCaption({ lanes: [], decks: [deck(), deck({ id: "d-2", tubes: [oneWay("forward", 1)] })] })).toBe("3 + 3 + 1 kjørefelt i tunnel");
  // The road is the level with most lanes abreast, not the one with most beside each other.
  expect(mainDeck(layout)?.id).toBe("d-1");
  expect(mainDeck({ lanes: [...oneWay("backward", 4), ...oneWay("forward", 4)], decks: [deck()] })).toBeUndefined();
  const turned = turnedLayout(layout).decks[1];
  expect(turned.offset).toBe(-3);
  expect(strips(turned.tubes[0])).toBe("shoulder1.75 car↓3.5 car↓3.5 shoulder1.75");
  // One over the other, and the rock between them no one needs left out.
  const { at, down, cuts } = stackOf([deck({ level: 30 }), layout.decks[1]], 2);
  expect(at.get("d-2")!).toBeLessThan(at.get("d-1")!);
  expect(at.get("d-1")!).toBeLessThan(30);
  expect(down).toBeGreaterThan(at.get("d-1")!);
  expect(cuts).toHaveLength(1);

  // Stored clean, and a level's change is its layout's.
  const section: CrossSection = { id: "x-1", at: [60, 10], bearing: 0, after: [green], afterDecks: [deck({ name: " Høviktunnelen ", offset: 0 })] };
  expect(cleanSection(section).afterDecks![0]).toEqual(expect.objectContaining({ name: "Høviktunnelen", level: 22 }));
  expect(cleanSection(section).afterDecks![0]).not.toHaveProperty("offset");
  expect(sectionsChange([section], [{ ...section, afterDecks: [deck({ level: 25 })] }])).toBe("Snitt A: planlagt gate.");
  expect(layoutOf({ afterDecks: [deck()] }, "after")).toEqual({ lanes: [], decks: [deck()] });
  expect(layoutOf(section, "before")).toBeUndefined();

  // A road taken under a lid: its lanes in a tube each way, trees where they ran, what lay beside them left.
  const today: Lane[] = [{ kind: "walk", width: 3 }, { kind: "shoulder", width: 1 }, { kind: "car", width: 3.25, dir: "backward" }, { kind: "median", width: 2 }, { kind: "car", width: 3.25, dir: "forward" }, { kind: "cycleway", width: 3, dir: "both" }];
  const buried = buriedRoad({ lanes: today, decks: [] }, "box");
  expect(strips(buried.lanes)).toBe("walk3 green9.5 cycleway3");
  expect(buried.decks[0].tubes.map(strips)).toEqual(["shoulder1.75 car↓3.5 shoulder1.75", "shoulder1.75 car↑3.5 shoulder1.75"]);
  expect(isRoad({ title: "E18 Lysaker–Ramstadsletta" })).toBe(true);
  expect(isRoad({ title: "Toftes gate" })).toBe(false);
});

test("a motorway's shoulders and lines are as Norway has them", () => {
  // Broad on the driver's right, narrow on the left, and none where it's tagged so.
  expect(strips(osmLanes({ highway: "motorway", lanes: "3" })!.lanes)).toBe("shoulder0.75 car↑3.5 car↑3.5 car↑3.5 shoulder2.5");
  expect(strips(osmLanes({ highway: "motorway", lanes: "2", shoulder: "right", "shoulder:right:width": "3" })!.lanes)).toBe("car↑3.5 car↑3.5 shoulder3");
  expect(strips(osmLanes({ highway: "motorway_link", lanes: "1" })!.lanes)).toBe("shoulder0.5 car↑3.5 shoulder1.5");
  // A trunk road through town, with sidewalks, is a street.
  expect(strips(osmLanes({ highway: "trunk", lanes: "2", oneway: "yes", sidewalk: "both" })!.lanes)).toBe("walk:2 car↑3.5 car↑3.5 walk:2".replaceAll(":", ""));
  // Yellow on a driver's left, white on the right and between lanes the same way.
  const [shoulder, away, towards]: Lane[] = [{ kind: "shoulder", width: 1 }, { kind: "car", width: 3.5, dir: "forward" }, { kind: "car", width: 3.5, dir: "backward" }];
  expect([lineBetween(shoulder, away), lineBetween(away, shoulder), lineBetween(shoulder, towards), lineBetween(towards, shoulder), lineBetween(towards, away), lineBetween(away, away)]).toEqual(["yellow", "white", "white", "yellow", "yellow", "white"]);
});

const { place, way } = e99;

test("a cut across a motorway has both its carriageways, one over a tunnel both levels", () => {
  const lines = linesOf(roads);
  const main = lines.find(({ tags }) => tags.ref === "E99" && !tags.tunnel)!;
  const cut = cutAcross(lines, main, worldOf(place(7, -300)));
  expect(strips(cut.lanes)).toBe("shoulder2.5 car↓3.5 car↓3.5 shoulder0.75 median5.5 shoulder0.75 car↑3.5 car↑3.5 shoulder2.5");
  expect(cut.lanes.find(({ kind }) => kind === "median")?.barrier).toBe(true);
  expect(cut.decks).toEqual([]);
  // Over the tunnel, looked at from the street or from the tunnel itself: the same two levels.
  const street = lines.find(({ tags }) => tags.name === "Oververien")!;
  const tunnel = lines.find((line) => line.tunnel)!;
  for (const from of [street, tunnel]) {
    const { lanes, decks } = cutAcross(lines, from, worldOf(place(2, 650)));
    expect(strips(lanes)).toBe("walk2 car↓2.75 car↑2.75 walk2");
    expect(decks).toHaveLength(1);
    expect(decks[0]).toMatchObject({ form: "bore", name: "Prøvetunnelen" });
    expect(decks[0].tubes.map((tube) => tube.filter(({ kind }) => kind === "car").map(({ dir }) => dir))).toEqual([["backward", "backward"], ["forward", "forward"]]);
  }
});

test("a street pressed has its own levels, stops and sidewalk, and a sidewalk pressed is its street's", () => {
  const north = (tags: Record<string, string>, east: number) => way(tags, [east, -900], [east, -700]);
  const walk = { highway: "footway", footway: "sidewalk" };
  const street = { highway: "residential", name: "Stoppgata", lanes: "2" };
  const at = worldOf(place(0, -800));
  // A tunnel some way off to the side isn't its; one that reaches under it is.
  const tunnel = { highway: "trunk", lanes: "2", tunnel: "yes", "tunnel:name": "Fjerntunnelen" };
  const under = (east: number, paved: boolean) => {
    const lines = linesOf([north(street, 0), north(tunnel, east)]);
    return cutAcross(lines, lines[0], at, { paved }).decks.length;
  };
  expect([under(20, true), under(5, true), under(20, false)]).toEqual([0, 1, 1]);
  // Between the street and a track of its own, a sidewalk is a platform; a sliver by the other is its.
  const lines = linesOf([north(street, 0), north({ ...walk, width: "3" }, 4.25), north({ railway: "tram" }, 7.25), north({ ...walk, width: "2" }, -4.2)]);
  expect(strips(cutAcross(lines, lines[0], at, { paved: true }).lanes)).toBe("walk2.5 car↓2.75 car↑2.75 platform3 tram3");
  // The sidewalk's street, not the driveway behind it; a path of its own, and one far off, are themselves.
  const [road, side, , , drive, path] = linesOf([north(street, 0), north(walk, 8), north(walk, 30), north({ ...walk, name: "Stien" }, 7), north({ highway: "service" }, 11), north({ highway: "footway", name: "Turveien" }, 7)]);
  expect(roadBeside([road, drive], side, at)?.id).toBe(road.id);
  expect(roadBeside([road, drive], path, at)).toBeUndefined();
  const [far, unnamed] = linesOf([north(walk, 30), north({ highway: "footway" }, 14)]);
  expect([roadBeside([road], far, at), roadBeside([road], unnamed, at)]).toEqual([undefined, undefined]);
});

test("a tram's tracks are the lanes they run in, and a street ends with its sidewalk", () => {
  // Drawn as ways of their own a little past our lanes, as Thorvald Meyers gate is; a park's path past the sidewalk.
  const north = (tags: Record<string, string>, east: number) => way(tags, [east, -900], [east, -700]);
  const track = { railway: "tram", oneway: "yes" };
  const walk = { highway: "footway", footway: "sidewalk" };
  const beside = [north(track, 1.9), way(track, [-1.9, -700], [-1.9, -900]), north(walk, 5.2), north(walk, -9), north({ highway: "footway" }, -14)];
  const cut = (tags: Record<string, string>, ways: Way[], paved?: boolean) => {
    const lines = linesOf([north({ highway: "residential", lanes: "2", ...tags }, 0), ...ways]);
    return cutAcross(lines, lines[0], worldOf(place(0, -800)), { paved }).lanes;
  };
  const railed = (lanes: Lane[]) => lanes.filter(({ rails }) => rails).map(({ kind, dir }) => `${kind} ${dir}`);
  const street = cut({ embedded_rails: "tram" }, beside);
  expect(strips(street)).toBe("walk2 unknown4.8 car↓3.25 car↑3.25 walk3");
  expect(railed(street)).toEqual(["car backward", "car forward"]);
  // Beside the map, what it paves is the sidewalk's.
  expect(strips(cut({ embedded_rails: "tram" }, beside, true))).toBe("walk6.8 car↓3.25 car↑3.25 walk3");
  // Not tagged as the tram's, the tracks still say so; tagged, one with a track of its own has the one.
  expect(railed(cut({}, beside))).toEqual(["car backward", "car forward"]);
  expect(railed(cut({ embedded_rails: "tram" }, beside.slice(0, 1)))).toEqual(["car forward"]);
  // Beside the street it runs in a strip of its own.
  expect(strips(cut({}, [north(track, 5)]))).toBe("car↓2.75 car↑2.75 unknown0.8 tram↑3");
});

test("an interchange is read as its roads, each on its level, and listed as one", () => {
  const lines = linesOf(roads);
  expect(interchangesOf(lines)).toHaveLength(1);
  // Along the motorway one junction, not one for each ramp that leaves it.
  expect(junctionsAlong(lines, groundLine([place(0, -380), place(0, 380)])).map(({ streets }) => streets)).toEqual([["Tverrveien"]]);
  const { at, layout } = readJunction(lines, worldOf(place(5, 5)))!;
  expect(at[0]).toBeCloseTo(place(0, 0)[0], 4);
  expect(junctionSummary(layout)).toBe("Toplanskryss · 4 ramper · 1 bru");
  const bridge = layout.roads!.find(({ level }) => level === 1)!;
  expect(roadSummary(bridge)).toBe("Tverrveien · 2 kjørefelt · ca. 6,5 m · på bru");
  // Where ramps leave the main road, and end at the other, they share its point.
  const points = layout.roads!.flatMap(({ line }) => line.map(String));
  // Mapped in two pieces, a ramp is still one.
  const [ramp, ...rest] = layout.roads!.filter(({ ramp }) => ramp);
  const pieces = [{ ...ramp, line: ramp.line.slice(0, 2) }, { ...ramp, id: "r-half", line: ramp.line.slice(1) }];
  expect(junctionSummary({ ...layout, roads: [...pieces, ...rest, ...layout.roads!.filter(({ ramp }) => !ramp)] })).toBe("Toplanskryss · 4 ramper · 1 bru");
  for (const ramp of layout.roads!.filter(({ ramp }) => ramp)) for (const end of [ramp.line[0], ramp.line.at(-1)!]) expect(points.filter((point) => point === String(end)).length).toBeGreaterThan(1);
  expect(cleanLayout(layout)).toEqual(layout);
});

test("an interchange of any kind draws whole, and its roads are pulled together where they meet", () => {
  for (const kind of interchangeKinds) {
    const { roads: made } = interchange(kind, 30);
    for (const { d } of interchangePaths(made!, 3)) expect(d).not.toMatch(/NaN|Infinity/);
    expect(interchangeMesh("k", [60, 10], { ...interchange(kind, 30) })!.indices.length).toBeGreaterThan(0);
    // Every ramp has both its ends on another road.
    for (const ramp of made!.filter(({ ramp }) => ramp))
      for (const end of [ramp.line[0], ramp.line.at(-1)!]) expect(made!.some((road) => road.id !== ramp.id && road.line.some((point) => metresApart(point, end) === 0)), `${kind}: ${end}`).toBe(true);
  }
  const lane: Lane[] = [{ kind: "car", width: 3.5, dir: "forward" }];
  const road = (id: string, ...line: JunctionRoad["line"]): JunctionRoad => ({ id, line, lanes: lane, level: 0 });
  const [across, ramp] = [road("r-a", [0, 0], [100, 0]), road("r-b", [0, 80], [20, 60], [40, 40], [60, 20], [80, 0.4])];
  // Let go near another road it meets it, and that road gets a point there.
  const at = meets([across, ramp], ramp, [70, 1], 5)!;
  expect(at).toEqual([70, 0]);
  const met = joinedAt(movedPoint([across, ramp], [80, 0.4], at), "r-b", at);
  expect(met[0].line).toEqual([[0, 0], [70, 0], [100, 0]]);
  expect(meets([across, ramp], ramp, [70, 30], 5)).toBeUndefined();
  // Pulled there again, both go.
  expect(movedPoint(met, [70, 0], [70, 10]).map(({ line }) => line.some(([x, y]) => x === 70 && y === 10))).toEqual([true, true]);
  // A curve's middle pulled, the points about it go along, less the further off; its ends stay.
  const [, bent] = bentRoad([across, ramp], "r-b", 2, [0, 4], [50, 50]);
  expect([bent.line[0], bent.line[2], bent.line[4]]).toEqual([[0, 80], [50, 50], [80, 0.4]]);
  expect(bent.line[1][0]).toBeGreaterThan(20);
  expect(bent.line[1][0]).toBeLessThan(30);
  // An end pulled turns and stretches all of it, no part of it folding; the road it met on its way runs on as it did.
  const curve = road("r-c", ...Array.from({ length: 9 }, (_, i): JunctionRoad["line"][number] => [70 + 60 * Math.sin((i / 8) * 1.5), 60 - 60 * Math.cos((i / 8) * 1.5)]));
  const pulled = bentRoad([met[0], curve], "r-c", 0, [0, 1], [40, 30]);
  expect(pulled[0]).toBe(met[0]);
  expect(pulled[1].line[0]).toEqual([40, 30]);
  expect(pulled[1].line[8]).toEqual(curve.line[8]);
  expect(tightestTurn(pulled[1].line)).toBeGreaterThan(20);
  // A new ramp leaves one road and meets another the way they're driven, each with a point there.
  const over = road("r-d", [0, 200], [100, 200], [200, 200]);
  const laid = withRamp([across, over], { road: "r-a", at: [10, 1] }, { road: "r-d", at: [190, 198] })!;
  const made = laid.roads.at(-1)!;
  expect(made).toMatchObject({ id: laid.id, ramp: true, level: 0 });
  expect([made.line[0], made.line.at(-1)]).toEqual([[10, 0], [190, 200]]);
  expect(made.line[1][0] - made.line[0][0]).toBeGreaterThan(Math.abs(made.line[1][1]));
  expect(laid.roads[0].line).toContainEqual([10, 0]);
  expect(tightestTurn(made.line)).toBeGreaterThan(25);
  // From the keyboard no place is said: the gentlest there is.
  expect(withRamp([across, over], { road: "r-a" }, { road: "r-d" })!.roads).toHaveLength(3);
  expect(withRamp([across, over], { road: "r-a" }, { road: "r-a" })).toBeUndefined();
});

test("a plan's levels lie along its line, portals where the road goes under", () => {
  const line: Point[] = [place(0, 0), place(0, 1000)];
  const open = [...oneWay("backward", 2), ...oneWay("forward", 2)];
  const sections = [
    { id: "a", at: place(0, 200), bearing: 0, after: open },
    { id: "b", at: place(0, 500), bearing: 0, from: place(0, 300), afterDecks: [deck()] },
    // Only today's: its stretch is left as it is, and ends the tunnel's.
    { id: "c", at: place(0, 900), bearing: 0, from: place(0, 800) },
  ];
  const stretches = planStretches(line, sections);
  expect(stretches.map(({ section, portals }) => `${section.id} ${portals.join()}`)).toEqual(["a ", "b start,end"]);
  expect(stretches[1].line[0][0]).toBeCloseTo(place(0, 300)[0], 5);
  expect(stretches[1].line.at(-1)![0]).toBeCloseTo(place(0, 800)[0], 5);
  // A tunnel alone, a lid with a park on it and a bridge all draw; the tunnel reaches to both its tubes' walls.
  const layouts = [{ lanes: [], decks: [deck()] }, { lanes: [green], decks: [deck({ form: "box" })] }, { lanes: open, decks: [deck({ form: "bridge", level: 6 })] }];
  for (const layout of layouts) expect(planMesh("p", line, layout)!.indices.length).toBeGreaterThan(0);
  const [left, right] = layoutReach(layouts[0]);
  expect([left, right]).toEqual([expect.closeTo(-19.6, 1), expect.closeTo(19.6, 1)]);
});
