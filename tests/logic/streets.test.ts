import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import Pbf from "pbf";
import { alongStreets, type Candidate } from "../../app/components/gl-map/vector/labels";
import { tileGround } from "../../app/components/gl-map/vector/ground";
import { evened, isEven, movedLane, pulledEdge, withKind, withNew } from "../../app/lib/lanes-edit";
import { lanesPainted, osmLanes, turnsOf } from "../../app/lib/osm-lanes";
import { placeForNew, toCorner, withTakeovers } from "../../app/lib/section-places";
import { type CrossSection, type Lane, allocation, allocationChange, changeText, comparedSection, kindLabel, largestChanges, percentages, laneSummary, sectionsChange, sectionsSummary, totalWidth } from "../../app/lib/street";
import { layoutChanges } from "../../app/lib/street-changes";
import { cutAcross } from "../../app/lib/street-cut";
import { needsArrow } from "../../app/lib/street-draw";
import { streetLine, streetTileMesh } from "../../app/lib/street-geometry";
import { cornerOf } from "../../app/lib/street-mesh";
import { groundLine, lengthOf, nearest, pointOf, sectionStretches, worldOf } from "../../app/lib/street-line";
import { sectionPalette, streetPaints, streetPalette, streetZoom } from "../../app/lib/street-look";
import { palettes } from "../../app/components/map-palette";
import { deepens, todayRgba } from "../../app/components/street-palette";
import { isGone } from "../../app/lib/street-gone";
import { planCrossings, planMesh, planStretches } from "../../app/lib/street-plan";
import { goneRoads, laid, layings, replacedOn } from "../../app/lib/street-replaced";
import { slotsOf } from "../../app/lib/street-slots";
import { meetsBox, runsAlong } from "../../app/lib/street-along";
import { streetChoiceIn, streetChoiceParams } from "../../app/lib/street-view";
import { StreetNet } from "../../app/lib/street-net";
import { blockOf, shareOut, streetTileOf } from "../../app/lib/street-tiles";
import { paintAt } from "../street-fixtures";

/** Strips as a line, left to right: `walk:2 cycle↓1.8 car↑3.25`. */
const strips = (lanes: readonly Lane[]) =>
  lanes
    .map((lane) => `${lane.kind}${lane.rails ? "+rails" : ""}${lane.dir === "forward" ? "↑" : lane.dir === "backward" ? "↓" : lane.dir === "both" ? "↕" : ":"}${lane.width}`)
    .join(" ");

test("a street's strips are read off its OpenStreetMap tags", () => {
  // Toftes gate: two lanes, a cycle lane each side, sidewalks drawn apart.
  expect(strips(osmLanes({ highway: "secondary", lanes: "2", cycleway: "lane", "sidewalk:both": "separate" })!.lanes)).toBe(
    "cycle↓1.8 car↓3.25 car↑3.25 cycle↑1.8",
  );
  // A one-way with a cycle lane against it on the left (Markveien).
  expect(
    strips(osmLanes({ highway: "residential", oneway: "yes", "oneway:bicycle": "no", "cycleway:left": "lane", "cycleway:left:oneway": "-1", sidewalk: "both" })!.lanes),
  ).toBe("walk:2 cycle↓1.8 car↑2.75 walk:2");
  // A bus lane by `psv:lanes`, the tram in the lane the tags say, parking on the left.
  const trondheimsveien = osmLanes({
    highway: "tertiary",
    lanes: "3",
    "lanes:forward": "1",
    "lanes:backward": "2",
    "psv:lanes:backward": "designated|",
    "embedded_rails:lanes:backward": "tram|",
    "embedded_rails:forward": "tram",
    "parking:left": "lane",
    "parking:left:orientation": "parallel",
  })!;
  // A lane the tram runs in is as wide as its tracks lie apart.
  expect(strips(trondheimsveien.lanes)).toBe("parking:2 car↓3 bus+rails↓3.25 car+rails↑3.25");
  // The way is drawn along the carriageway's middle, parking included.
  expect(trondheimsveien.centre).toBe(5.75);
  // A tagged width shares out over the lanes; a street for buses alone.
  expect(strips(osmLanes({ highway: "primary", lanes: "2", width: "8" })!.lanes)).toBe("car↓4 car↑4");
  expect(strips(osmLanes({ highway: "unclassified", lanes: "2", bus: "designated", motor_vehicle: "no" })!.lanes)).toBe("bus↓2.75 bus↑2.75");
  // Paths are a strip of their own; a gang- og sykkelvei is shared.
  // A width no one has tagged is an estimate.
  expect(osmLanes({ highway: "cycleway", foot: "designated" })!.lanes).toEqual([{ kind: "cycleway", width: 2.5, about: true, dir: "both", shared: true }]);
  expect(osmLanes({ highway: "cycleway", width: "3" })!.lanes).toEqual([{ kind: "cycleway", width: 3, dir: "both" }]);
  expect(osmLanes({ highway: "construction" })).toBeUndefined();
  // A driveway is one lane driven both ways, however few tags it has.
  expect(strips(osmLanes({ highway: "service" })!.lanes)).toBe("car↕3.5");
  // A count of none is no count; a way with nothing to draw is left out rather than breaking its tile.
  expect(strips(osmLanes({ highway: "residential", oneway: "yes", lanes: "0" })!.lanes)).toBe("car↑2.75");
  expect(streetLine(1, { highway: "residential", "lanes:forward": "0", "lanes:backward": "0", "lanes:both_ways": "0", lanes: "0", oneway: "no" }, [60, 10, 60.001, 10])?.lanes.length).not.toBe(0);
  // Driven against the way it's drawn: its drivers' right is the drawing's left.
  const against = osmLanes({ highway: "secondary", oneway: "-1", lanes: "2", "bus:lanes": "|designated", cycleway: "lane", "sidewalk:left": "yes" })!;
  expect(strips(against.lanes)).toBe("walk:3 cycle↓1.8 bus↓3.25 car↓3.25");
  // Buses let on a street don't make its lanes theirs.
  expect(strips(osmLanes({ highway: "secondary", lanes: "2", bus: "designated" })!.lanes)).toBe("car↓3.25 car↑3.25");
});

test("which streets have their lanes painted, and the arrows in them", () => {
  expect(lanesPainted({ highway: "secondary" })).toBe(true);
  expect(lanesPainted({ highway: "residential" })).toBe(false);
  expect(lanesPainted({ highway: "secondary", lane_markings: "no" })).toBe(false);
  expect(turnsOf({ oneway: "yes", "turn:lanes": "left|through;right" })).toEqual({ forward: ["left", "through;right"] });
  expect(turnsOf({ "turn:lanes:backward": "none|" })).toBeUndefined();
  // On a two-way street the side tells the way; on a one-way, and in a lane against it, an arrow does.
  const lane = (kind: Lane["kind"], dir: Lane["dir"]): Lane => ({ kind, width: 3, dir });
  expect(needsArrow([lane("cycle", "backward"), lane("car", "backward"), lane("car", "forward"), lane("cycle", "forward")])).toEqual([false, false, false, false]);
  expect(needsArrow([lane("cycle", "backward"), lane("car", "forward")])).toEqual([true, true]);
  expect(needsArrow([lane("cycle", "forward"), lane("car", "backward"), lane("car", "forward")])).toEqual([true, false, false]);
});

test("how a street's width is shared and named", () => {
  const lanes: Lane[] = [
    { kind: "walk", width: 3 },
    { kind: "cycleway", width: 2, dir: "backward" },
    { kind: "car", width: 3, dir: "backward", rails: true },
    { kind: "car", width: 3, dir: "forward" },
    { kind: "green", width: 2, trees: true },
    { kind: "walk", width: 3 },
  ];
  expect(totalWidth(lanes)).toBe(16);
  // A lane the tram shares is half the tram's.
  expect(allocation(lanes)).toMatchObject({ walk: 6, cycle: 2, car: 4.5, transit: 1.5, green: 2 });
  // Whole percents that add up, and a change in what's told of each.
  expect(Object.values(percentages(allocation(lanes))).reduce((sum, share) => sum + share, 0)).toBe(100);
  expect(allocationChange(lanes, [{ kind: "walk", width: 6.6 }, { kind: "car", width: 3 }])).toMatchObject({ walk: 0.6, car: -1.5, cycle: -2, parking: 0 });
  expect(changeText(-1.5)).toBe("−1,5 m");
  expect(laneSummary(lanes)).toBe("2 fortau · sykkelvei · kjørefelt med trikk · kjørefelt · trerekke · 16 m");
  expect(kindLabel({ kind: "cycleway", shared: true })).toBe("Gang- og sykkelvei");
  // Several of a kind, as they're spoken of.
  const pair = (lane: Lane) => laneSummary([lane, { kind: "car", width: 3, dir: "forward" }, lane]);
  expect(pair({ kind: "cycleway", width: 2, dir: "forward" })).toBe("2 sykkelveier · kjørefelt · 7 m");
  expect(pair({ kind: "green", width: 2, trees: true })).toBe("2 trerekker · kjørefelt · 7 m");
  expect(pair({ kind: "parking", width: 2 })).toBe("parkering · kjørefelt · 7 m");
  // What a change to the sections does is told by what of each it touches.
  const cut = { id: "x-1", name: "Ved torget", at: [60, 10] as [number, number], bearing: 90, after: lanes };
  expect(sectionsSummary([cut])).toBe("Snitt A: planlagt 2 fortau · sykkelvei · kjørefelt med trikk · kjørefelt · trerekke · 16 m");
  expect(sectionsChange([cut], [{ ...cut, after: lanes.slice(1), source: "https://example.test/" }, { id: "x-2", before: lanes }])).toBe(
    "Snitt A: planlagt gate og kilde. Snitt B lagt til.",
  );
  expect(sectionsChange([cut, { ...cut, id: "x-2" }], [{ ...cut, at: [60.1, 10], id: "x-2" }])).toBe("Snitt A fjernet. Snitt B: sted.");
  // The same section with its parts in another order is no change.
  expect(sectionsChange([cut], [{ after: lanes, bearing: 90, at: [60, 10], name: "Ved torget", id: "x-1" }])).toBe("");
  // Between today's and the planned, strips alike slide; the rest come and go.
  const slots = slotsOf(lanes, [{ kind: "walk", width: 4 }, { kind: "car", width: 3, dir: "backward", rails: true }, { kind: "walk", width: 4 }]);
  expect(slots.map((slot) => `${slot.before?.kind ?? "-"}>${slot.after?.kind ?? "-"}`)).toEqual([
    "walk>walk",
    "cycleway>-",
    "car>car",
    "car>-",
    "green>-",
    "walk>walk",
  ]);
  // In a drawing, a cycle lane that becomes a cycleway is one strip.
  const red: Lane[][] = [[{ kind: "cycle", width: 1.5, dir: "forward" }], [{ kind: "cycleway", width: 2, dir: "forward" }]];
  expect([slotsOf(red[0], red[1]).length, slotsOf(red[0], red[1], { cycling: true }).length]).toEqual([2, 1]);
});

test("which lines run along a street in view, and whether any plan lies there", () => {
  const spot = (east: number, north: number): [number, number] => [60 + north / 111_320, 10 + east / 55_660];
  const line = (...places: [number, number][]) => groundLine(places.map((place) => spot(...place)));
  const [[west, south], [east, north]] = [worldOf(spot(-100, -100)), worldOf(spot(100, 100))];
  const box = [west, north, east, south] as const;
  const street = line([0, -500], [0, 500]);
  expect(meetsBox(street.points, box)).toBe(true);
  expect(meetsBox(line([200, -500], [200, 500]).points, box)).toBe(false);
  expect([meetsBox([worldOf(spot(5, 5))], box), meetsBox([worldOf(spot(150, 5))], box)]).toEqual([true, false]);
  expect(runsAlong(line([6, -300], [6, 300]), [street], box)).toBe(true);
  // Beside it, across it, and leaving it half way through the view.
  expect(runsAlong(line([16, -300], [16, 300]), [street], box)).toBe(false);
  expect(runsAlong(line([-300, 0], [300, 0]), [street], box)).toBe(false);
  expect(runsAlong(line([4, -300], [4, 0], [300, 0]), [street], box)).toBe(false);
});

test("a street's share image tells what its section changes most", () => {
  const before: Lane[] = [{ kind: "walk", width: 2 }, { kind: "parking", width: 4 }, { kind: "car", width: 6 }];
  const after: Lane[] = [{ kind: "walk", width: 2.4 }, { kind: "green", width: 2, trees: true }, { kind: "car", width: 6 }];
  expect(largestChanges({ lanes: before, decks: [] }, { lanes: after, decks: [] })).toEqual(["−4 m parkering", "+2 m grønt"]);
  // One of the two alone is no comparison: such a project keeps the usual card.
  expect(comparedSection({ crossSections: [{ id: "x-1", before }] })).toBeUndefined();
  expect(comparedSection({ crossSections: [{ id: "x-1", before }, { id: "x-2", before, after }] })?.after.lanes).toEqual(after);
});

test("what's chosen of a project's street is told in its address, and read back", () => {
  const back = (search: string) => streetChoiceIn(new URLSearchParams(search));
  expect(new URLSearchParams(streetChoiceParams({ section: 1, side: "before" })).toString()).toBe("snitt=b&vis=idag");
  expect(back("snitt=B&vis=idag")).toEqual({ section: 1, side: "before" });
  expect(streetChoiceParams({ section: 0 })).toEqual([]);
  expect(back("snitt=12&vis=noe")).toEqual({});
});

test("a cut across a street reads its own lanes and the sidewalks drawn beside it", () => {
  // A north–south street with sidewalks drawn as ways of their own, some 8 m
  // either side of its middle, and a tram track down it.
  const [lat, lng] = [60, 10];
  const east = (metres: number) => metres / (111_320 * Math.cos((lat * Math.PI) / 180));
  const way = (id: number, tags: Record<string, string>, offset: number) =>
    streetLine(id, tags, [lat - 0.001, lng + east(offset), lat + 0.001, lng + east(offset)])!;
  const street = way(1, { highway: "secondary", name: "Testgata", lanes: "2", cycleway: "lane", sidewalk: "separate" }, 0);
  const lines = [street, way(2, { highway: "footway", footway: "sidewalk" }, -7.65), way(3, { highway: "footway", footway: "sidewalk", width: "3" }, 8.15), way(4, { railway: "tram" }, 1.6)];
  const cut = cutAcross(lines, street, worldOf([lat, lng]));
  // Looking north: the west sidewalk, as far as the kerb (its width isn't
  // tagged, so it's its middle that's known), the street, the tram in its
  // northbound lane, and the east sidewalk, its width known and a gap by it.
  expect(cut.bearing).toBe(0);
  expect(strips(cut.lanes)).toBe("walk:3.6 cycle↓1.8 car↓3.25 car+rails↑3.25 cycle↑1.8 unknown:1.6 walk:3");
  expect(cut.ways).toEqual([1, 2, 3, 4]);
  // Bybanen's track, light rail to OpenStreetMap, is read as a tram's.
  const bybane = [...lines.slice(0, 3), way(4, { railway: "light_rail", name: "Bybanen" }, 1.6)];
  expect(cutAcross(bybane, street, worldOf([lat, lng])).lanes).toEqual(cut.lanes);
  // Looked at the other way, the same street turned round.
  expect(strips(cutAcross(lines, street, worldOf([lat, lng]), { bearing: 180 }).lanes)).toBe(
    "walk:3 unknown:1.6 cycle↓1.8 car+rails↓3.25 car↑3.25 cycle↑1.8 walk:3.6",
  );
});

test("streets are laid out to scale, their marks kept clear of the streets they cross", () => {
  const [lat, lng] = [60, 10];
  const north = streetLine(1, { highway: "secondary", lanes: "2", cycleway: "lane", sidewalk: "both" }, [lat - 0.001, lng, lat, lng, lat + 0.001, lng])!;
  const across = streetLine(2, { highway: "residential" }, [lat, lng - 0.002, lat, lng, lat, lng + 0.002])!;
  const drive = streetLine(3, { highway: "service" }, [lat + 0.0005, lng, lat + 0.0005, lng + 0.001])!;
  const net = new StreetNet();
  for (const line of [north, across, drive]) net.add(line);
  // Its lines stop short of the other's carriageway (5.5 m across), a metre
  // and a half more; its parking 5 m. A driveway off it isn't at a point they share.
  const at = north.at[1];
  const both = (reach: number): [number, number][] => [
    [at - reach, at + reach],
    [at - reach, at + reach],
  ];
  const gaps = net.gaps(north);
  expect(gaps.paint).toEqual(both(4.25));
  expect(gaps.bays).toEqual(both(7.75));
  // Its cycle lanes run on past it, a lesser street, the lines by them broken; it stops for the greater one.
  expect(gaps.left).toEqual({ strips: [], lines: [both(4.25)[0]], bays: [both(7.75)[0]], joins: [] });
  expect(net.gaps(across).right!.strips).toHaveLength(1);
  // Four corners, rounded, with a kerb round them as one street has sidewalks.
  const [x, y] = worldOf([lat, lng]);
  const box: [number, number, number, number] = [x - 0.01, y - 0.01, x + 0.01, y + 0.01];
  const corners = [...net.corners([north, across], box)];
  expect(corners).toHaveLength(4);
  for (const corner of corners) expect(corner.kerb).toHaveLength(9);
  const mesh = streetTileMesh("t", box, [north, across], net, { trees: [lat + 0.0002, lng + 0.0002] })!;
  expect(mesh.indices.length % 3).toBe(0);
  // Packed small, its corners lie where they were drawn: all of them in its box, and that by the tile's.
  for (const index of mesh.indices) {
    const [east, south] = cornerOf(mesh, index).at;
    expect(east >= mesh.box[0] - 1e-9 && east <= mesh.box[2] + 1e-9 && south >= mesh.box[1] - 1e-9 && south <= mesh.box[3] + 1e-9).toBe(true);
  }
  expect(mesh.box[2] - mesh.box[0]).toBeLessThan(0.03);
  // The tree, round.
  expect(mesh.rounds?.ranges.map(({ count }) => count)).toEqual([1]);
  expect(mesh.ranges.map((range) => range.order)).toEqual([...mesh.ranges.map((range) => range.order)].sort((a, b) => a - b));

  // A plan's own strips stop for the street that crosses it, a metre clear of it, in two parts then.
  const layout: Lane[] = [
    { kind: "walk", width: 3 },
    { kind: "car", width: 6, dir: "both" },
    { kind: "walk", width: 3 },
  ];
  const plan: [number, number][] = [
    [lat - 0.001, lng],
    [lat + 0.001, lng],
  ];
  const all = { lanes: layout, decks: [] };
  const crossed = planCrossings(plan, all, net);
  const gap: [number, number][] = [[expect.closeTo(at - 3.75, 1), expect.closeTo(at + 3.75, 1)]];
  expect(crossed).toEqual({ left: gap, right: gap });
  expect(planMesh("p", { layout: all, line: plan }, { crossed })!.vertices.length).toBeGreaterThan(planMesh("p", { layout: all, line: plan })!.vertices.length);
  // One that comes in from the east alone stops the sidewalk on that side; nothing on the ground crosses a motorway.
  const east = new StreetNet();
  for (const line of [streetLine(4, { highway: "residential" }, [lat, lng, lat, lng + 0.002])!, streetLine(5, { highway: "secondary" }, [lat - 0.001, lng, lat, lng, lat + 0.001, lng])!]) east.add(line);
  expect(planCrossings(plan, all, east)).toEqual({ left: [], right: gap });
  const motorway: Lane[] = [{ kind: "shoulder", width: 2.75 }, { kind: "car", width: 3.5, dir: "forward" }, { kind: "shoulder", width: 2.75 }];
  expect(planCrossings(plan, { lanes: motorway, decks: [] }, net)).toEqual({ left: [], right: [] });
});

test("a street mapped as several ways is drawn as one, and the ground between streets filled", () => {
  const [lat, lng] = [60, 10];
  /** A place some metres east and north. */
  const spot = (east: number, north: number): [number, number] => [lat + north / 111_320, lng + east / 55_660];
  const way = (id: number, tags: Record<string, string>, ...places: [number, number][]) => streetLine(id, tags, places.flatMap((place) => spot(...place)))!;
  // Wide, then narrow: their kerbs meet, and each is as wide as it is some way off.
  const wide = way(1, { highway: "secondary", lanes: "4", name: "Prøvegata", "sidewalk:both": "separate" }, [-150, 0], [0, 0]);
  const narrow = way(2, { highway: "secondary", lanes: "2", name: "Prøvegata", "sidewalk:both": "separate" }, [0, 0], [150, 0]);
  const net = new StreetNet();
  // A sidewalk 6 m from the kerb of the narrow one, a path 40 m off, and two that make an island.
  const sidewalk = way(3, { highway: "footway", footway: "sidewalk" }, [40, 11], [140, 11]);
  const path = way(4, { highway: "footway" }, [40, -45], [140, -45]);
  const round = [0, 60, 120, 180, 240, 300, 360].map((turn): [number, number] => [-80 + 10 * Math.cos((turn * Math.PI) / 180), 60 + 10 * Math.sin((turn * Math.PI) / 180)]);
  const ring = way(5, { highway: "residential", junction: "roundabout" }, ...round);
  const lines = [wide, narrow, sidewalk, path, ring];
  for (const line of lines) net.add(line);
  const [ends, starts] = [net.kerbsAt(wide, lengthOf(wide)), net.kerbsAt(narrow, 0)];
  for (const i of [0, 1]) expect(ends[i]).toBeCloseTo(starts[i], 2);
  expect(ends[1]).toBeGreaterThan(narrow.kerbs[1]);
  expect(ends[1]).toBeLessThan(wide.kerbs[1]);
  expect(net.kerbsAt(wide, 20)).toEqual(wide.kerbs);
  expect(net.kerbsAt(narrow, 100)).toEqual(narrow.kerbs);
  // Two arms of one street: no corner between them.
  const [x, y] = worldOf([lat, lng]);
  const half = 256 / 2 ** 16;
  expect([...net.corners(lines, [x - half, y - half, x + half, y + half])]).toEqual([]);

  const mesh = streetTileMesh("t", [x - half, y - half, x + half, y + half], lines, net)!;
  expect(paintAt(mesh, spot(80, 0))).toBe("asphalt");
  expect(paintAt(mesh, spot(80, 11))).toBe("walk");
  // Between kerb and sidewalk it's paving; past a wider gap, by a path alone and past the sidewalk, the map's own ground.
  expect(paintAt(mesh, spot(80, 6))).toBe("walk");
  expect(paintAt(mesh, spot(80, -25))).toBeUndefined();
  expect(paintAt(mesh, spot(80, 20))).toBeUndefined();
  // A roundabout's island is grass, paved along its edge.
  expect(paintAt(mesh, spot(-80, 60))).toBe("green");
  expect(paintAt(mesh, spot(-80, 68))).toBe("median");
});

test("a street's lanes are led from way to way, one that begins opening from nothing", () => {
  const [lat, lng] = [60, 10];
  const way = (id: number, tags: Record<string, string>, ...places: [number, number][]) =>
    streetLine(id, { highway: "secondary", ...tags }, places.flatMap(([east, north]) => [lat + north / 111_320, lng + east / 55_660]))!;
  // Two lanes; then a bus lane beside them, on the side they're driven east.
  const two = way(1, { lanes: "2" }, [-150, 0], [0, 0]);
  const three = way(2, { lanes: "3", "lanes:forward": "2", "lanes:backward": "1", "bus:lanes:forward": "|designated" }, [0, 0], [150, 0]);
  const net = new StreetNet();
  for (const line of [two, three]) net.add(line);
  const [before, after] = [net.course(two).course!, net.course(three).course!];
  // At the point they share: the yellow line at one place in both, and the bus lane as good as nothing.
  expect(before.shift!(150, two.kerbs[0] + 3.25)).toBeCloseTo(after.shift!(0, three.kerbs[0] + 3.25), 2);
  const bus = (at: number) => after.shift!(at, three.kerbs[1]) - after.shift!(at, three.kerbs[1] - 3.25);
  expect(bus(0)).toBeCloseTo(0, 2);
  expect(bus(10)).toBeGreaterThan(0.5);
  expect(bus(60)).toBeCloseTo(3.25, 2);
  // Where a street comes in on both sides each keeps its own width, for the corners to round between.
  const cross = way(3, { highway: "residential" }, [0, -60], [0, 0], [0, 60]);
  net.add(cross);
  expect(net.kerbsAt(two, 150)).toEqual(two.kerbs);
  expect(net.kerbsAt(three, 0)).toEqual(three.kerbs);
  // And the bus lane that starts there starts past the junction.
  expect(net.gaps(three).stops?.get(2)).toEqual([[expect.closeTo(-4.25, 1), expect.closeTo(4.25, 1)]]);
});

test("a plan takes the place of today's street, and of its road beside it", () => {
  const [lat, lng] = [60, 10];
  const spot = (east: number, north: number): [number, number] => [lat + north / 111_320, lng + east / 55_660];
  const way = (id: number, tags: Record<string, string>, ...places: [number, number][]) => streetLine(id, tags, places.flatMap((place) => spot(...place)))!;
  const plan = (title: string) =>
    layings({ title, line: [spot(-200, 0), spot(200, 0)], sections: [{ after: [{ kind: "walk", width: 3 }, { kind: "car", width: 7, dir: "both" }, { kind: "walk", width: 3 }] }] });
  const e18 = laid(plan("E18 Prøvevik–Testnes"));
  const hidden = (line: ReturnType<typeof way>, plans = e18) => replacedOn(line, plans).map((stretch) => stretch.map(Math.round));
  // Where it's laid, and its own road moved aside, as far as the plan goes.
  expect(hidden(way(1, { highway: "residential" }, [-300, 1], [300, 1]))).toEqual([[100, 500]]);
  const aside = way(2, { highway: "trunk", ref: "E 18", oneway: "yes" }, [-300, 120], [300, 120]);
  expect(hidden(aside)).toEqual([[100, 500]]);
  // Its sidewalk; not a street that crosses, one beside it, or one with another number.
  expect(hidden(way(3, { highway: "footway", footway: "sidewalk" }, [-100, 10], [100, 10]))).toEqual([[0, 200]]);
  expect(hidden(way(4, { highway: "residential" }, [0, -100], [0, 100]))).toEqual([]);
  expect(hidden(way(5, { highway: "residential" }, [-100, 30], [100, 30]))).toEqual([]);
  expect(hidden(way(6, { highway: "secondary", ref: "164" }, [-100, 120], [100, 120]))).toEqual([]);
  // A street is told by its name.
  const named = laid(plan("Prøvegata, nytt gatetun"));
  expect(hidden(way(7, { highway: "residential", name: "Prøvegata" }, [-100, 30], [100, 30]), named)).toEqual([[0, 200]]);
  expect(hidden(way(8, { highway: "residential", name: "Prøve" }, [-100, 30], [100, 30]), named)).toEqual([]);
  // Its number's plates go with it, but for those on the plan.
  const gone = goneRoads(plan("E18 Prøvevik–Testnes"));
  expect(isGone("E 18", worldOf(spot(0, 120)), gone)).toBe(true);
  expect(isGone("E 18", worldOf(spot(0, 5)), gone)).toBe(false);
  expect(isGone("164", worldOf(spot(0, 120)), gone)).toBe(false);
  // And it's no longer there to draw, press or join.
  const net = new StreetNet();
  net.add(aside);
  net.hide(new Map([[aside.id, replacedOn(aside, e18)]]));
  expect(net.hides(aside, 300)).toBe(true);
  expect(net.hides(aside, 50)).toBe(false);
  expect(net.onRoad(worldOf(spot(0, 120)), 0, 0)).toBe(false);
  expect(pointOf(worldOf(spot(0, 120)))[0]).toBeCloseTo(lat + 120 / 111_320, 6);
});

test("a plan's stretches meet halfway between their cuts, each layout as seen the way the line runs", () => {
  const [lat, lng] = [60, 10];
  const after: Lane[] = [
    { kind: "walk", width: 2 },
    { kind: "car", width: 3, dir: "forward" },
  ];
  const line: [number, number][] = [
    [lat, lng],
    [lat + 0.002, lng],
  ];
  const stretches = planStretches(line, [
    { id: "a", at: [lat + 0.0005, lng] as [number, number], bearing: 0, after },
    { id: "b", at: [lat + 0.0015, lng] as [number, number], bearing: 180, after },
  ]);
  expect(stretches.map((stretch) => stretch.section.id)).toEqual(["a", "b"]);
  expect(stretches[0].line.at(-1)![0]).toBeCloseTo(lat + 0.001, 5);
  expect(stretches[1].line[0][0]).toBeCloseTo(lat + 0.001, 5);
  // The second is looked along southward: turned round, its sidewalk's on the other side.
  expect(strips(stretches[0].layout.lanes)).toBe("walk:2 car↑3");
  expect(strips(stretches[1].layout.lanes)).toBe("car↓3 walk:2");
  // Each knows what it goes on in.
  expect(stretches[0].after).toEqual(stretches[1].layout);
  expect(stretches[1].before).toEqual(stretches[0].layout);
  // A line that bends right round goes by its way at the cut, not from end to end.
  const hook: [number, number][] = [
    [lat, lng],
    [lat + 0.001, lng],
    [lat + 0.001, lng + 0.002],
    [lat - 0.002, lng + 0.002],
  ];
  const [bent] = planStretches(hook, [{ at: [lat + 0.0005, lng] as [number, number], bearing: 0, after }]);
  expect(strips(bent.layout.lanes)).toBe("walk:2 car↑3");
  // Its corners are rounded, a few metres off the line at most.
  expect(bent.line.length).toBeGreaterThan(hook.length);
  const drawn = groundLine(hook);
  for (const point of bent.line) expect(nearest(drawn, worldOf(point)).distance).toBeLessThan(3.1);
});

test("a place is found on a line, which side of it and how far along", () => {
  const street = streetLine(1, { highway: "residential" }, [60, 10, 60.001, 10])!;
  // North along it, east is to the right.
  const near = nearest(street, worldOf([60.0005, 10.0001]));
  expect(near.offset).toBeCloseTo(5.57, 1);
  expect(near.along).toBeCloseTo(street.at[1] / 2, 1);
  expect(near.beyond).toBe(0);
  expect(nearest(street, worldOf([60.0011, 10])).beyond).toBeCloseTo(street.at[1] / 10, 1);
});

test("a block of streets is shared out to the tiles each way passes and each tree stands in", () => {
  const { x, y } = streetTileOf([59.92, 10.76]);
  const block = blockOf(x, y);
  const long = { id: 1, tags: { highway: "residential" }, line: [59.92, 10.745, 59.92, 10.7665] };
  const tiles = shareOut(block, { ways: [long], trees: [59.92, 10.76] });
  expect(tiles.size).toBe(16);
  const holding = [...tiles].filter(([, content]) => content.ways.length).map(([key]) => key);
  // Some 600 m a tile: through two or three of them side by side, none skipped.
  expect(holding.length).toBeGreaterThan(1);
  expect(new Set(holding.map((key) => key.split("/")[1])).size).toBe(1);
  expect(tiles.get(`${x}/${y}`)?.trees).toEqual([59.92, 10.76]);
});

test("strips are moved, pulled and put in as streets are built", () => {
  const lane = (kind: Lane["kind"], width: number, dir?: Lane["dir"]): Lane => ({ kind, width, ...(dir && { dir }) });
  const street = [lane("walk", 3), lane("cycle", 1.8, "backward"), lane("car", 3, "backward"), lane("car", 3.25, "forward"), lane("walk", 3)];
  // Carried across, a lane goes the way of its new side; back again, as it was.
  expect(strips(movedLane(street, 2, 3))).toBe("walk:3 cycle↓1.8 car↓3.25 car↑3 walk:3");
  expect(movedLane(movedLane(street, 2, 3), 3, 2)).toEqual(street);
  expect(strips(movedLane(street, 1, 3))).toBe("walk:3 car↓3 car↑3.25 cycle↓1.8 walk:3");
  // An edge between two moves; the street's own, or with the whole of it, makes it wider.
  expect(strips(pulledEdge(street, 2, "right", 0.6))).toBe("walk:3 cycle↓1.8 car↓3.6 car↑2.65 walk:3");
  expect(strips(pulledEdge(street, 2, "right", 9))).toBe("walk:3 cycle↓1.8 car↓5.95 car↑0.3 walk:3");
  expect(strips(pulledEdge(street, 4, "right", 0.5))).toBe("walk:3 cycle↓1.8 car↓3 car↑3.25 walk:3.5");
  expect(totalWidth(pulledEdge(street, 2, "right", 0.5, true))).toBe(14.55);
  // Another kind is as wide as such ones are, the walk by it taking the rest.
  expect(strips(withKind([lane("walk", 3), lane("car", 3, "backward")], 1, "cycle", "backward"))).toBe("walk:4.2 cycle↓1.8");
  expect(isEven(street)).toBe(false);
  expect(strips(evened(street).lanes)).toBe("walk:3 cycle↓1.8 car↓3 car↑3 cycle↑1.8 walk:3");
  expect(strips(evened([lane("walk", 3), lane("car", 3.5, "forward"), lane("walk", 2)]).lanes)).toBe("walk:3 car↑3.5 walk:3");
  expect(strips(withNew(street, { kind: "cycle" }).lanes)).toBe("walk:3 cycle↓1.8 car↓3 car↑3.25 cycle↑1.8 walk:3");
  expect(strips(withNew(street, { kind: "parking" }).lanes)).toBe("walk:3 parking:2 cycle↓1.8 car↓3 car↑3.25 walk:3");
  expect(layoutChanges({ lanes: street, decks: [] }, { lanes: withNew(pulledEdge(street, 0, "right", -0.5), { kind: "parking" }).lanes, decks: [] })).toBe("Fortau 3 → 2,5 m. Parkering lagt til, 2 m. Sykkelfelt 1,8 → 2,3 m.");
});

test("a new section is cut where the street has none, and takes over at a corner", () => {
  const spot = (east: number, north: number): [number, number] => [59.92 + north / 111_320, 10.75 + east / 55_660];
  const line = groundLine([spot(0, -200), spot(0, 200)]);
  const cut = (id: string, north: number): CrossSection => ({ id, at: spot(0, north) });
  expect(placeForNew(line, [], [])).toBeCloseTo(200, 0);
  expect(placeForNew(line, [cut("a", 0)], [])).toBeCloseTo(300, 0);
  // Not in a junction.
  expect(Math.abs(placeForNew(line, [], [spot(0, 5)]) - 205)).toBeCloseTo(15, 0);
  expect(toCorner(line, [spot(0, 50)], 243)).toBeCloseTo(250, 0);
  expect(toCorner(line, [spot(0, 50)], 230)).toBe(230);
  const placed = withTakeovers(line, [cut("a", -100), cut("b", 100)], [spot(0, 40), spot(0, 150)], new Set(["b"]));
  expect(placed[0].from).toBeUndefined();
  expect(sectionStretches(line, placed)[1].from).toBeCloseTo(240, 0);
});

type Polygon = { properties: Record<string, string | boolean>; ring: number[][] };
/** A vector tile of polygons by layer, as OpenFreeMap's are written. */
function vectorTile(layers: Record<string, Polygon[]>) {
  const pbf = new Pbf();
  for (const [name, polygons] of Object.entries(layers)) {
    const tags = polygons.flatMap(({ properties }) => Object.entries(properties));
    pbf.writeMessage(3, (_, layer) => {
      layer.writeStringField(1, name);
      let tag = 0;
      for (const { properties, ring } of polygons) {
        layer.writeMessage(2, (_, feature) => {
          feature.writePackedVarint(2, Object.keys(properties).flatMap(() => [tag, tag++]));
          feature.writeVarintField(3, 3);
          const zigzag = (n: number) => (n < 0 ? -2 * n - 1 : 2 * n);
          const steps = ring.map((point, i) => point.map((at, axis) => zigzag(at - (ring[i - 1]?.[axis] ?? 0))));
          // To the first corner, on to the others, and closed.
          feature.writePackedVarint(4, [9, ...steps[0], ((ring.length - 1) << 3) | 2, ...steps.slice(1).flat(), 15]);
        }, null);
      }
      for (const [key] of tags) layer.writeStringField(3, key);
      for (const [, value] of tags) layer.writeMessage(4, (_, to) => (typeof value === "string" ? to.writeStringField(1, value) : to.writeBooleanField(7, value)), null);
      layer.writeVarintField(5, 4096);
      layer.writeVarintField(15, 2);
    }, null);
  }
  return pbf.finish();
}

test("the ground round the streets: houses and lawns, on the world, their holes with them", () => {
  const square = (x: number, y: number, side: number) => [[x, y], [x + side, y], [x + side, y + side], [x, y + side]];
  const { walls, lawns } = tileGround(8681, 4764, vectorTile({ building: [{ properties: {}, ring: square(100, 100, 200) }], landcover: [{ properties: { class: "grass" }, ring: square(500, 500, 300) }, { properties: { class: "sand" }, ring: square(0, 0, 50) }] }));
  expect([walls.length, lawns.length]).toEqual([1, 1]);
  const unit = 256 / 2 ** 14 / 4096;
  expect(walls[0].box[0]).toBeCloseTo(8681 * (256 / 2 ** 14) + 100 * unit, 9);
  expect(walls[0].box[2] - walls[0].box[0]).toBeCloseTo(200 * unit, 9);
});

test("a street's name is repeated along it, its ways read as one", () => {
  const way = (line: [number, number][]): Candidate => ({ extent: 4096, tileZoom: 14, text: "STORGATA", stack: "Noto", line: line.map(([x, y]) => ({ x, y })) }) as Candidate;
  const places = alongStreets([way([[0, 100], [1500, 100]]), way([[3000, 100], [1500, 100]])]);
  expect(new Set(places.map(({ line }) => line)).size).toBe(1);
  const middle = places.find(({ rank }) => rank === 0)!;
  expect(middle.at).toBeCloseTo(1500);
  // Evenly to both sides, all along it.
  const stands = places.map(({ at }) => at!).sort((a, b) => a - b);
  expect(stands.length).toBeGreaterThan(20);
  const gap = stands[1] - stands[0];
  for (const [i, at] of stands.entries()) if (i) expect(at - stands[i - 1]).toBeCloseTo(gap);
  // A side street of the same name is a street of its own.
  expect(new Set(alongStreets([way([[0, 100], [1500, 100]]), way([[1500, 100], [1500, 900]])]).map(({ line }) => line)).size).toBe(2);
});

test("a street comes in as the base map draws its road, and deepens to the asphalt that does", () => {
  const hex = (rgba: Float32Array, paint: (typeof streetPaints)[number]) => `#${[0, 1, 2].map((i) => Math.round(rgba[streetPaints.indexOf(paint) * 4 + i] * 255).toString(16).padStart(2, "0")).join("")}`;
  for (const tone of ["light", "dark"] as const) {
    const at = (zoom: number) => hex(todayRgba(tone, zoom, new Float32Array(streetPaints.length * 4)), "asphalt");
    expect([at(streetZoom.from), at(deepens.to), at(19)]).toEqual([palettes[tone].road, palettes[tone].asphalt, palettes[tone].asphalt]);
  }
});

test("a planned street's and the section's drawing have the same colours", () => {
  const css = readFileSync("app/globals.css", "utf8");
  const [light, dark] = css.split("--color-street-walk:").slice(1).map((part) => `--color-street-walk:${part}`);
  for (const [tone, part] of [["light", light], ["dark", dark]] as const)
    for (const [, paint, hex] of part.matchAll(/--color-street-([a-z-]+): (#[0-9a-f]{6});/g))
      if (tone === "light" && paint in sectionPalette) expect(`${paint} ${hex}`).toBe(`${paint} ${sectionPalette[paint as keyof typeof sectionPalette]}`);
      else if (paint in streetPalette[tone]) expect(`${tone} ${paint} ${hex}`).toBe(`${tone} ${paint} ${streetPalette[tone][paint as keyof typeof streetPalette.light]}`);
});
