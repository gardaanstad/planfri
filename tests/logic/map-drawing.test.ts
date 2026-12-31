import { expect, test } from "bun:test";
import { todayPalette } from "../../app/components/street-palette";
import { mapDrawing as schema } from "../../app/lib/community-rules";
import { type Point, statusOrder, statuses } from "../../app/lib/data";
import { type DrawnRoad, type MapDrawing, cleanDrawing, drawingChange, drawingSummary, placeKey, placeOf, roadTitle, usualLanes, withSections } from "../../app/lib/map-drawing/model";
import { cutDrawing, placeForCut, roadForCut, sectionOf } from "../../app/lib/map-drawing/section-cut";
import { drawingFrom } from "../../app/lib/map-drawing/from-sections";
import { comingRoads, readDrawing } from "../../app/lib/map-drawing/from-osm";
import { RoadPlane, asKind, curvedThrough, cutAt, easedAt, joinedWith, laidRamp, laidRoad, met, metBy, pulled } from "../../app/lib/map-drawing/edit";
import type { Place } from "../../app/lib/map-drawing/plane";
import { readSections, writeSections } from "../../app/lib/research-sections";
import { type CrossSection, cleanSection } from "../../app/lib/street";
import { planStretches } from "../../app/lib/street-plan";
import { oneWay } from "../../app/lib/street-levels";
import { groundLine, nearest, worldOf } from "../../app/lib/street-line";
import { streetPalette } from "../../app/lib/street-look";
import { laid, layings } from "../../app/lib/street-replaced";
import { readTile } from "../../app/lib/street-store";
import { tileWorld } from "../../app/lib/street-tiles";
import { car, deck, e99, green, paintAt, walk } from "../street-fixtures";

const at = (east: number, north: number) => placeOf(e99.place(east, north));
const way = (tags: Record<string, string>, ...points: [number, number][]) => ({ ...e99.way(tags), line: points.flatMap(([east, north]) => at(east, north)) });
const line: Point[] = [at(0, -600), at(0, 600)];
const road = (id: string, patch: Partial<DrawnRoad>, ...points: [number, number][]): DrawnRoad => ({ id: `r-${id}`, kind: "main", lanes: usualLanes("main"), level: 0, line: points.map(([east, north]) => at(east, north)), ...patch });

test("a project's roads are read off what OpenStreetMap has coming along its line", () => {
  const motorway = { highway: "construction", construction: "motorway", lanes: "2", oneway: "yes" };
  const ways = [
    // One carriageway cut in two by nothing but a tag of no matter, the other whole.
    way({ ...motorway, note: "a" }, [7, -500], [7, 0]),
    way(motorway, [7, 0], [7, 100], [7, 500]),
    way(motorway, [-7, 500], [-7, -500]),
    way({ highway: "construction", construction: "motorway_link", oneway: "yes" }, [7, 100], [40, 200], [90, 260]),
    // A little further off, but on from the ramp.
    way({ highway: "construction", construction: "secondary", name: "Nyveien" }, [90, 260], [180, 300], [260, 300]),
    way({ highway: "construction", construction: "motorway", lanes: "2", oneway: "yes", tunnel: "yes", layer: "-2", name: "Prøvetunnelen" }, [7, 500], [7, 600]),
    // Off on its own, only proposed, or there already.
    way({ highway: "construction", construction: "residential" }, [900, 0], [900, 200]),
    way({ highway: "proposed", proposed: "cycleway" }, [20, -400], [20, 400]),
    way({ highway: "residential" }, [30, -400], [30, 400]),
  ];
  const drawing = readDrawing(ways, line, "construction", "2026-12-23")!;
  expect(drawing.osm).toBe("2026-12-23");
  expect(drawing.roads.map((one) => [roadTitle(one), one.kind, one.level, one.tunnel])).toEqual([
    ["Motorvei", "motorway", 0, undefined],
    ["Motorvei", "motorway", 0, undefined],
    ["Rampe", "motorway", 0, undefined],
    ["Prøvetunnelen", "motorway", -2, "bore"],
    ["Nyveien", "main", 0, undefined],
  ]);
  // Its two pieces are one, with no more points than show it, but the one the ramp leaves from.
  expect(drawing.roads[0].line).toEqual([at(7, -500), at(7, 100), at(7, 500)]);
  expect(drawing.roads[2].line[0]).toEqual(at(7, 100));
  expect(drawingSummary(drawing)).toBe("3 veier · 1 rampe · 1 tunnel");
  // For a proposal what's proposed counts too; where nothing's coming there's none.
  expect(readDrawing(ways, line, "proposed", "2026-12-23")!.roads.some(({ kind }) => kind === "path")).toBe(true);
  expect(readDrawing(ways.slice(-1), line, "construction", "2026-12-23")).toBeUndefined();
});

test("roads that run along another project are left to it, and told", () => {
  const motorway = { highway: "construction", construction: "motorway", lanes: "2", oneway: "yes" };
  const ways = [
    way(motorway, [7, -500], [7, 500]),
    // The neighbour's own, 90 m off, and a ramp from here to there: more of it by this one's line.
    way({ ...motorway, name: "Naboveien" }, [90, -500], [90, 500]),
    way({ highway: "construction", construction: "motorway_link", oneway: "yes" }, [7, 0], [20, 60], [30, 160], [90, 260]),
  ];
  const neighbour = { title: "Nabo", line: [at(92, -900), at(92, 900)] };
  const names = (roads: readonly DrawnRoad[] = []) => roads.map(roadTitle);
  const { drawing, left } = comingRoads(ways, line, "construction", "2026-12-23", [neighbour]);
  expect(names(drawing?.roads)).toEqual(["Motorvei", "Rampe"]);
  expect(left.map(({ title, roads }) => [title, names(roads)])).toEqual([["Nabo", ["Naboveien"]]]);
  // One of its own stages follows the same road: it's all this one's.
  const stage = comingRoads(ways, line, "construction", "2026-12-23", [{ title: "Etappe 1", line: [at(4, -600), at(4, 0)] }]);
  expect([names(stage.drawing?.roads).length, stage.left]).toEqual([3, []]);
  expect(comingRoads(ways, line, "construction", "2026-12-23").left).toEqual([]);
});

test("a drawing is stored as the server takes it, and a change to it told in words", () => {
  const drawing: MapDrawing = {
    source: " https://example.com/plan ",
    gone: [{ way: 7, name: "Gamleveien" }],
    roads: [road("1", { name: " ", tunnel: "box", level: 0 }, [0, 0], [0, 0], [0, 100]), road("2", { lanes: [] }, [0, 0], [10, 0]), road("3", {}, [0, 0])],
  };
  const clean = cleanDrawing(drawing)!;
  expect(clean.roads).toHaveLength(1);
  expect(clean.roads[0]).toMatchObject({ level: -1, tunnel: "box", line: [at(0, 0), at(0, 100)] });
  expect(clean.roads[0]).not.toHaveProperty("name");
  // The same to the letter back from the server, so nothing reads as changed.
  expect(JSON.stringify(schema.parse(clean))).toBe(JSON.stringify(clean));
  expect(schema.safeParse({ roads: [clean.roads[0], clean.roads[0]] }).success).toBe(false);
  expect(cleanDrawing({ roads: [] })).toBeUndefined();

  const more: MapDrawing = { ...clean, roads: [{ ...clean.roads[0], name: "Nyveien" }, road("4", {}, [0, 0], [50, 0])] };
  expect(drawingChange(undefined, clean)).toBe("Tegnet: 1 vei · 1 tunnel.");
  expect(drawingChange(clean, more)).toBe("1 vei endret, 1 vei lagt til.");
  expect(drawingChange(more, clean)).toBe("1 vei endret, 1 vei fjernet.");
  expect(drawingChange(clean, { ...clean, gone: undefined })).toBe("dagens gater som tas bort.");
  expect(drawingChange(clean, undefined)).toBe("Karttegningen er fjernet.");
  expect(drawingChange(clean, clean)).toBe("");
});

/** The tile round the middle of the line, with a drawing over what's there today. */
function drawn(drawing: MapDrawing | undefined, ways: ReturnType<typeof way>[], [east, north]: [number, number] = [0, 0], title = "E99 Prøve") {
  const [x, y] = worldOf(at(east, north)).map((value) => Math.floor(value / tileWorld));
  const plans = drawing ? laid(layings({ title, status: "construction", line, drawing, sections: [] })) : [];
  const mesh = readTile({ x, y }, { ways, trees: [] }, plans).mesh();
  return (e: number, n: number) => mesh && paintAt(mesh, e99.place(e, n));
}

test("drawn roads are streets among today's, outlined together, and take the place of what they lie on", () => {
  // In a tile's middle, clear of its edges.
  const [tx, ty] = worldOf(at(0, 0)).map((value) => (Math.floor(value / tileWorld) + 0.5) * tileWorld);
  const [mx, my] = worldOf(at(0, 0));
  const perMetre = groundLine(line).perMetre;
  const [e, n] = [(tx - mx) / perMetre, (my - ty) / perMetre];
  const old = way({ highway: "motorway", ref: "E99", lanes: "2" }, [e + 60, n - 200], [e + 60, n + 200]);
  const side = way({ highway: "residential", name: "Sidegata", lanes: "2" }, [e - 100, n], [e - 20, n], [e - 20, n + 90]);
  const temporary = way({ highway: "service", name: "Anleggsveien" }, [e - 60, n - 120], [e - 60, n - 40]);
  const ways = [old, side, temporary];
  const main = road("1", {}, [e, n - 200], [e, n + 200]);
  const meets = road("2", { kind: "street", lanes: usualLanes("access") }, [e, n + 50], [e - 20, n + 50]);
  const today = drawn(undefined, ways);
  expect([today(e + 60, n + 20), today(e, n + 20), today(e - 60, n - 80)]).toEqual(["asphalt", undefined, "driveover"]);
  const plan = drawn({ roads: [main, meets], gone: [{ way: temporary.id }] }, ways);
  // Its own asphalt, the grass along it, and its colour round it all; the old one beside it gone, as the one taken away is.
  expect(plan(e + 1.5, n + 20)).toBe("asphalt");
  expect(plan(e + 7, n + 20)).toBe("verge");
  expect(plan(e + 9.7, n + 20)).toBe("plan-construction");
  expect([plan(e + 60, n + 20), plan(e - 60, n - 80)]).toEqual([undefined, undefined]);
  // Sidegata has no point where the new road ends on it: they meet there all the same, its corners rounded into it.
  expect(plan(e - 10, n + 51)).toBe("asphalt");
  expect(plan(e - 16.4, n + 53.4)).toBe("asphalt");
  // Lifted over, it has no grass and casts a shadow; in a tunnel it's an edge through the ground.
  const over = drawn({ roads: [{ ...main, level: 1 }] }, ways);
  expect([over(e + 1.5, n + 20), over(e + 7, n + 20)]).toEqual(["asphalt", "cast"]);
  const under = drawn({ roads: [{ ...main, level: -1, tunnel: "bore" }] }, ways);
  expect(under(e + 1.5, n + 20)).not.toBe("asphalt");
});

test("a road's points are pulled on the map, those that share them following, and the rest as they were to the letter", () => {
  const roads = [road("1", {}, [0, 0], [0, 100], [0, 200], [0, 600]), road("2", {}, [0, 100], [80, 100]), road("3", {}, [300, 0], [300, 90])];
  const plane = new RoadPlane(roads[0].line[0]);
  const flat = plane.flat(roads);
  expect(plane.mapped(flat).every((one, i) => one === roads[i])).toBe(true);
  const [x, y] = flat[0].line[1];
  const moved = plane.mapped(pulled(flat, "r-1", 1, [0, 2], [x + 12, y]));
  expect(moved[0].line[1]).toEqual(moved[1].line[0]);
  expect(moved[0].line[1]).not.toEqual(roads[0].line[1]);
  expect([moved[0].line[0], moved[0].line[3], moved[1].line[1]]).toEqual([roads[0].line[0], roads[0].line[3], roads[1].line[1]]);
  expect(moved[2]).toBe(roads[2]);
  // An end let go by another road meets it where it is, with a point there for both.
  const end = metBy(flat, "r-2", flat[1].line[1], [298, 60], 5)!;
  const joined = plane.mapped(met(pulled(flat, "r-2", 1, [0, 1], end), "r-2", end));
  expect(joined[2].line).toHaveLength(3);
  expect(joined[2].line[1]).toEqual(joined[1].line[1]);
  // The end of a long road bends the last of it alone.
  const long = plane.flat([road("4", {}, ...Array.from({ length: 41 }, (_, i): [number, number] => [500, i * 50]))]);
  const bent = pulled(long, "r-4", 40, [38, 40], [540, 2000])[0].line;
  expect(bent.slice(0, 36)).toEqual(long[0].line.slice(0, 36));
  expect(bent[40][0]).toBeCloseTo(540, 0);
  expect(bent[39][0]).toBeGreaterThan(505);
});

test("a road is laid through where it's pressed, on from the one it starts at, and its bends are round", () => {
  const through: Place[] = [[0, 0], [100, 0], [150, 80], [150, 200]];
  const curve = curvedThrough(through);
  for (const place of through) expect(curve).toContainEqual(place);
  const turns = curve.slice(2).map((_, i) => {
    const [[ax, ay], [bx, by], [cx, cy]] = curve.slice(i, i + 3);
    return Math.abs(Math.atan2((bx - ax) * (cy - by) - (by - ay) * (cx - bx), (bx - ax) * (cx - bx) + (by - ay) * (cy - by)));
  });
  expect(Math.max(...turns)).toBeLessThan(0.25);
  const eased = easedAt([[0, 0], [60, 0], [100, 20], [160, 0], [220, 0]], 2);
  expect(eased.line[eased.index]).toEqual([100, 20]);
  expect([eased.line[0], eased.line.at(-1)!]).toEqual([[0, 0], [220, 0]]);
  expect(easedAt([[0, 0], [5, 0], [6, 5], [9, 9]], 1)).toEqual({ line: [[0, 0], [5, 0], [6, 5], [9, 9]], index: 1 });

  const plane = new RoadPlane(at(0, 0));
  const flat = plane.flat([road("1", { name: "Nyveien", kind: "motorway", lanes: usualLanes("motorway") }, [0, 0], [0, 100])]);
  const on = laidRoad(flat, [flat[0].line[1], [0, 180]], "street");
  expect([on.kind, on.name, on.lanes]).toEqual(["motorway", "Nyveien", flat[0].lanes]);
  // Back from its start, its lanes run the other way; from nowhere it's the usual.
  expect(laidRoad(flat, [flat[0].line[0], [0, -80]], "street").lanes.find(({ kind }) => kind === "car")?.dir).toBe("backward");
  expect(laidRoad(flat, [[50, 50], [90, 90]], "street").lanes).toEqual(usualLanes("street"));
  const ramp = laidRamp(plane.flat([road("1", {}, [0, 0], [0, 300]), road("2", {}, [-100, 400], [300, 400])]), { road: "r-1", at: [0, 100] }, { road: "r-2", at: [150, 400] })!;
  expect([ramp.ramp, ramp.kind, ramp.level]).toEqual([true, "main", 0]);
  expect(ramp.line[0][1]).toBeCloseTo(100, 0);
});

test("a road is cut in two and made one again, and another sort has its usual strips", () => {
  const whole = road("1", { name: "Nyveien" }, [0, 0], [0, 100], [0, 200]);
  const other = road("2", {}, [50, 0], [50, 100]);
  const cut = cutAt([whole, other], "r-1", 1)!;
  expect(cut.roads.map(({ id, line }) => [id, line.length])).toEqual([["r-1", 2], [cut.made, 2], ["r-2", 2]]);
  expect(cutAt([whole], "r-1", 0)).toBeUndefined();
  expect(joinedWith(cut.roads, cut.roads[1], 0)).toEqual({ roads: [{ ...whole, id: cut.made }, other], point: 1 });
  // Not where a third road ends there too.
  expect(joinedWith([...cut.roads, road("3", {}, [0, 100], [30, 100])], cut.roads[0], 1)).toBeUndefined();
  expect(asKind(whole, "motorway").lanes).toEqual(usualLanes("motorway"));
  const own = { ...whole, lanes: [walk(), car("forward"), walk()] };
  expect(asKind(own, "street").lanes).toBe(own.lanes);
  expect(asKind(own, "path").lanes).toEqual(usualLanes("path"));
});

test("a drawing started from the sections has each carriageway, tube and path a road of its own, end to end", () => {
  const shoulder = { kind: "shoulder", width: 1 } as const;
  const ways = [shoulder, car("backward", 3.5), car("backward", 3.5), shoulder];
  const back = [shoulder, car("forward", 3.5), car("forward", 3.5), shoulder];
  const path = { kind: "cycleway", width: 3, dir: "both" } as const;
  const sections: CrossSection[] = [
    { id: "x-1", at: at(0, -400), bearing: 0, after: [...ways, { kind: "median", width: 4 }, ...back, { ...green, width: 6 }, path] },
    { id: "x-2", at: at(0, 0), bearing: 0, after: [...ways, { kind: "median", width: 10 }, ...back, { ...green, width: 6 }, path] },
    { id: "x-3", at: at(0, 400), bearing: 0, afterDecks: [deck({ tubes: [oneWay("backward", 2), oneWay("forward", 2)] })] },
  ];
  const { roads } = drawingFrom(line, sections)!;
  const named = roads.map(({ kind, tunnel }) => `${kind}${tunnel ? ` ${tunnel}` : ""}`).sort();
  expect(named).toEqual(["motorway", "motorway", "motorway bore", "motorway bore", "path"]);
  // As far apart as the sections say, and no gap from the open road to the tunnel.
  const [left, right] = roads.filter(({ kind, tunnel }) => kind === "motorway" && !tunnel);
  const apartAt = (north: number) => nearest(groundLine(left.line), worldOf(at(0, north))).distance + nearest(groundLine(right.line), worldOf(at(0, north))).distance;
  expect(apartAt(-400)).toBeCloseTo(13, 0);
  expect(apartAt(0)).toBeCloseTo(19, 0);
  const ends = roads.flatMap(({ line }) => [line[0], line[line.length - 1]].map(placeKey));
  expect(roads.filter(({ tunnel }) => tunnel).every(({ line }) => ends.filter((end) => end === placeKey(line[0])).length === 2)).toBe(true);
  expect(drawingFrom(line, [])).toBeUndefined();
});

test("a drawn road's outline is its project's colour", () => {
  for (const status of statusOrder)
    for (const palette of [streetPalette.light, streetPalette.dark, todayPalette.light, todayPalette.dark]) expect(palette[`plan-${status}`]).toBe(statuses[status].color);
});

test("a cross-section is cut across all that's drawn, or is the road's own", () => {
  const motorway = (id: string, east: number, more: Partial<DrawnRoad> = {}) => road(id, { kind: "motorway", lanes: usualLanes("motorway"), ...more }, [east, -300], [east, 300]);
  // The way south is drawn the way its traffic runs: its strips come out turned.
  const south: DrawnRoad = { ...motorway("south", -8), line: [at(-8, 300), at(-8, -300)] };
  const drawing: MapDrawing = {
    roads: [motorway("north", 8), south, road("over", { level: 1 }, [-60, 40], [60, 40]), motorway("deep", 0, { level: -2, tunnel: "bore", name: "Dyptunnelen" })],
    areas: [
      { id: "f-1", surface: "grass", ring: [at(13.6, -100), at(24, -100), at(24, 100), at(13.6, 100)] },
      { id: "f-2", surface: "building", ring: [at(24, -100), at(40, -100), at(40, 100), at(24, 100)] },
      { id: "f-3", surface: "walk", ring: [at(40, -100), at(44, -100), at(44, 100), at(40, 100)] },
    ],
    things: [{ id: "t-1", kind: "tree", at: at(20, 3) }],
  };
  const place = placeForCut(line, drawing.roads[0], at(8, 0))!;
  expect([Math.round(place.along / 10) * 10, Math.round(place.bearing)]).toEqual([600, 0]);
  const cut = cutDrawing(drawing, "r-north", at(8, 0), { bearing: 0 })!;
  expect(cut.after!.map(({ kind, dir }) => (dir ? `${kind} ${dir}` : kind))).toEqual(["shoulder", "car backward", "car backward", "shoulder", "median", "shoulder", "car forward", "car forward", "shoulder", "green"]);
  // The lawn to the house's wall, with its tree; what's behind the house is another street's.
  expect(cut.after!.at(-1)).toMatchObject({ kind: "green", trees: true });
  expect(cut.after!.at(-1)!.width).toBeCloseTo(9.7, 1);
  expect(cut.afterDecks!.map(({ form, tubes }) => [form, tubes[0].length])).toEqual([["bore", 4]]);
  expect(cut.alone).toBe(false);
  const section = cleanSection(sectionOf(cut, { id: "x-1", at: at(0, 0), bearing: 0 }));
  expect(section.drawn).toBe(true);
  expect(readSections(writeSections([section]), [], () => {})).toEqual([section]);
  // On the page alone: the map has the drawing.
  expect(planStretches(line, [section])).toEqual([]);

  const single: MapDrawing = { roads: [road("own", {}, [0, -300], [0, 300])] };
  const own = cutDrawing(single, "r-own", at(0, 0), { bearing: 180 })!;
  expect(own.alone).toBe(true);
  const linked = sectionOf(own, { id: "x-2", at: at(0, 0), bearing: 180 });
  expect(linked.drawn).toBeUndefined();
  // Following it, it has the strips it had.
  expect(withSections({ roads: [{ ...single.roads[0], section: "x-2" }] }, [linked]).roads[0].lanes).toEqual(single.roads[0].lanes);
  // Across the street, or far from it, it's no section of the project's.
  expect(placeForCut(line, drawing.roads[2], at(0, 40))).toBeUndefined();
  expect(placeForCut(line, motorway("far", 200), at(200, 0))).toBeUndefined();
  expect(roadForCut(drawing, at(0, 0), 0)?.id).toBe("r-deep");
});
