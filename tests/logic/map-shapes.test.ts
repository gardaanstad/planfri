import { expect, test } from "bun:test";
import type { Point } from "../../app/lib/data";
import type { DrawnArea, DrawnLine, DrawnRoad, DrawnThing, MapDrawing } from "../../app/lib/map-drawing/model";
import { isLaid } from "../../app/lib/map-drawing/lines";
import { joinStreets } from "../../app/lib/map-drawing/joining";
import { sharedGround } from "../../app/lib/map-drawing/over-sections";
import { barsOf, elementsMesh, layElements, placed, within } from "../../app/lib/map-drawing/shapes";
import { type Box, type Ground, MeshBuilder, type StreetMesh } from "../../app/lib/street-draw";
import { ringArea } from "../../app/lib/street-geometry";
import { type W, metresPerWorld, worldOf } from "../../app/lib/street-line";
import { type ElementTier, type StreetPaint, elementOrder, elementOrderOnPlan, orderOf, phaseOfOrder } from "../../app/lib/street-look";
import { planMesh } from "../../app/lib/street-plan";
import { laid, layings, razes, replacedOn } from "../../app/lib/street-replaced";
import { readTile } from "../../app/lib/street-store";
import { tileWorld } from "../../app/lib/street-tiles";
import type { Lane } from "../../app/lib/street";
import { car, linesOf, paintAt, storgata, street, treesIn, walk } from "../street-fixtures";

const { place, way } = storgata;
const at = (...points: [number, number][]) => points.map(([east, north]) => place(east, north));
let next = 0;
const area = (surface: DrawnArea["surface"], ring: Point[], more: Partial<DrawnArea> = {}): DrawnArea => ({ id: `f-${++next}`, surface, ring, ...more });
const line = (kind: DrawnLine["kind"], points: Point[], more: Partial<DrawnLine> = {}): DrawnLine => ({ id: `l-${++next}`, kind, line: points, ...more });
const thing = (kind: DrawnThing["kind"], spot: Point, more: Partial<DrawnThing> = {}): DrawnThing => ({ id: `t-${++next}`, kind, at: spot, ...more });
const road = (points: Point[], more: Partial<DrawnRoad> = {}): DrawnRoad => ({ id: `r-${++next}`, kind: "street", line: points, lanes: street, level: 0, ...more });
const perMetre = 1 / metresPerWorld(place(0, 0)[0]);

/** What's drawn, each shape with its corners. */
function drawnBy(lay: (ground: Ground) => void) {
  const out: { order: number; points: W[]; paint: StreetPaint }[] = [];
  lay({
    strip: (order, left, right, paint) => left.slice(1).forEach((_, i) => out.push({ order, points: [left[i], right[i], right[i + 1], left[i + 1]], paint })),
    fan: (order, points, paint) => out.push({ order, points: [...points], paint }),
    round: (order, spot, _, __, paint) => out.push({ order, points: [spot], paint }),
  });
  return out;
}
const drawnOf = (elements: Partial<MapDrawing>, box?: Box) => drawnBy((ground) => layElements(ground, placed(elements), { box }));
/** Metres east and north of the middle. */
const metres = ([x, y]: W): [number, number] => {
  const [x0, y0] = worldOf(place(0, 0));
  return [(x - x0) / perMetre, (y0 - y) / perMetre];
};
const squareMetres = (shapes: { points: W[] }[]) => shapes.reduce((sum, { points }) => sum + Math.abs(ringArea(points)), 0) / perMetre ** 2;

test("a crossing's bars run along the traffic, half a metre each and as far apart, from kerb to kerb", () => {
  // Over a street of 6.5 m that runs north.
  const bars = drawnOf({ lines: [line("crossing", at([-3.25, 0], [3.25, 0]))] }).filter(({ paint }) => paint === "zebra").map(({ points }) => points.map(metres));
  expect(bars).toHaveLength(7);
  for (const [i, points] of bars.entries()) {
    const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([-3.25 + i, -2.75 + i, -1.5, 1.5].map((value) => expect.closeTo(value, 1)));
  }
  expect(barsOf(6).map(([from, to]) => to - from)).toEqual(Array(6).fill(0.5));
  expect(barsOf(6)[0][0]).toBeCloseTo(6 - barsOf(6)[5][1]);
  expect(barsOf(0.4)).toHaveLength(1);
});

test("what's under the roads, over them and on them lies in that order, each with the marks of its kind", () => {
  const tiers: ElementTier[] = ["under", "building", "cleared", "over", "rim", "lines", "standing", "marks", "trees"];
  const orders = tiers.map((tier) => elementOrder(0, tier));
  expect(orders).toEqual([...orders].sort((a, b) => a - b));
  expect(orders.map(phaseOfOrder)).toEqual(["ground", "ground", "lines", "ground", "kerb", "lines", "detail", "marks", "trees"]);
  const [under, building, cleared, over] = orders;
  expect(under).toBeLessThan(orderOf(0, "ground"));
  expect(building).toBeLessThan(orderOf(0, "asphalt"));
  // Over a lane's lines, under a tram's rails.
  expect(cleared > orderOf(0, "lines") && cleared < orderOf(0, "detail")).toBe(true);
  expect(over > orderOf(0, "marks") && orders.at(-1)! < orderOf(1, "ground")).toBe(true);
  // Trees by a laid-out street hang over its outline.
  expect(elementOrderOnPlan(0, "trees")).toBeGreaterThan(orderOf(4, "outline"));
  expect(phaseOfOrder(elementOrderOnPlan(0, "trees"))).toBe("trees");
  const lawn = area("grass", at([-10, -10], [10, -10], [10, 10], [-10, 10]));
  const [low, high] = [lawn, { ...lawn, over: true as const }].map((one) => drawnOf({ areas: [one] })[0].order);
  expect([low, high]).toEqual([under, over]);
  expect(drawnOf({ areas: [area("island", lawn.ring)] })[0].order).toBe(over);
});

test("an area keeps its corners and its hollows, and tiles side by side each have their part of it", () => {
  // An L, 300 m² of 400.
  const ring = at([-10, -10], [10, -10], [10, 0], [0, 0], [0, 10], [-10, 10]);
  const whole = drawnOf({ areas: [area("grass", ring)] });
  expect(squareMetres(whole)).toBeCloseTo(300, 0);
  const [x, y] = worldOf(place(-4, 0));
  const far = 1000 * perMetre;
  const [west, east] = [[x - far, y - far, x, y + far], [x, y - far, x + far, y + far]] as Box[];
  const parts = [west, east].map((box) => drawnOf({ areas: [area("grass", ring)] }, box));
  expect(parts.map((part) => Math.round(squareMetres(part)))).toEqual([120, 180]);
  for (const { points } of parts[0]) for (const [px] of points) expect(px).toBeLessThanOrEqual(x + 1e-12);
  // Beds have the same shrubs, each in one tile alone, and nothing's drawn where there's none of it.
  const bed = area("planting", ring);
  const shrubs = (box?: Box) => drawnOf({ areas: [bed] }, box).filter(({ paint }) => paint === "hedge").map(({ points: [spot] }) => String(spot));
  expect(shrubs().length).toBeGreaterThan(20);
  expect([...shrubs(west), ...shrubs(east)].sort()).toEqual(shrubs().sort());
  expect(drawnOf({ areas: [bed], lines: [line("noise", at([0, 0], [50, 0]))], things: [thing("bus", place(0, 0))] }, [x + far, y, x + 2 * far, y + far])).toEqual([]);
});

test("a strip over a tile's edge is cut there", () => {
  const mesh = new MeshBuilder();
  within(mesh, [0, 0, 1, 1]).strip(0, [[0.5, 0.2], [1.5, 0.2]], [[0.5, 0.4], [1.5, 0.4]], "line");
  const { box } = mesh.build("cut");
  expect([box[0], box[1], box[2], box[3]].map((edge) => Number(edge.toFixed(3)))).toEqual([0.5, 0.2, 1, 0.4]);
});

test("a thing faces its way at its size", () => {
  const span = (points: [number, number][]) => [0, 1].map((axis) => Math.max(...points.map((one) => one[axis])) - Math.min(...points.map((one) => one[axis])));
  const [ahead, aside, double] = [thing("bus", place(0, 0), { bearing: 0 }), thing("bus", place(0, 0), { bearing: 90 }), thing("bus", place(0, 0), { size: 24 })].map((one) => span(drawnOf({ things: [one] }).flatMap(({ points }) => points.map(metres))));
  expect(ahead).toEqual([expect.closeTo(2.54, 1), expect.closeTo(12, 1)]);
  expect(aside).toEqual([expect.closeTo(12, 1), expect.closeTo(2.54, 1)]);
  expect(double[1]).toBeCloseTo(24, 0);
});

// ---------------------------------------------------------------------------
// Beside the sections

const spine = at([0, 0], [0, 500]);
/** A road for traffic alone, laid over the tiles. */
const fast: Lane[] = [{ kind: "shoulder", width: 2.5 }, car("backward"), car("forward"), { kind: "shoulder", width: 2.5 }];
const section = { id: "x-1", at: place(0, 50), bearing: 0, after: fast };
const shared = (drawing: Partial<MapDrawing>) => sharedGround(spine, [section], { roads: [], ...drawing });
const taken = (drawing: Partial<MapDrawing>) => shared(drawing).stretches[0].taken.map(({ from, to }) => [Math.round(from), Math.round(to)]);

test("a drawn road takes the laid street's place where it runs, and only there", () => {
  expect(taken({ roads: [road(at([0, 200], [0, 300]))] })).toEqual([[200, 300]]);
  // Drawn the other way, and a little aside.
  expect(taken({ roads: [road(at([1, 300], [1, 200]))] })).toEqual([[200, 300]]);
  // The scrap between two goes, and one before the end.
  expect(taken({ roads: [road(at([0, 100], [0, 200])), road(at([0, 210], [0, 490]))] })).toEqual([[100, 500]]);
  expect(taken({ roads: [road(at([0, 100], [0, 200])), road(at([0, 230], [0, 300]))] })).toEqual([[100, 200], [230, 300]]);
  // Not for a path along it, a road beside it, nor for squares and trees.
  expect(taken({ roads: [road(at([5, 100], [5, 300]), { kind: "path", lanes: [walk()] })] })).toEqual([]);
  expect(taken({ roads: [road(at([12, 100], [12, 300]))] })).toEqual([]);
  expect(taken({ areas: [area("paving", at([4, 0], [40, 0], [40, 40]))], things: [thing("tree", place(5, 5))] })).toEqual([]);
  // It's led into the drawn road's own lanes.
  const wide = [walk(4), car("backward", 4), car("forward", 4), walk(4)];
  expect(shared({ roads: [road(at([0, 200], [0, 300]), { lanes: wide })] }).stretches[0].taken[0]).toMatchObject({ before: wide, after: wide });
});

test("where a drawn road ends at the laid street the two meet as streets do, and one over it lies over", () => {
  const side = road(at([1.2, 250], [80, 250]));
  const met = shared({ roads: [side] });
  const [join] = met.joins;
  expect(met.joins).toHaveLength(1);
  expect(isLaid(join.road)).toBe(true);
  // At one and the same place, on the laid street's middle.
  const [end] = met.roads[0].line;
  expect(join.road.line).toContainEqual(end);
  expect(metres(worldOf(end))[0]).toBeCloseTo(0, 1);
  expect(taken({ roads: [side] })[0]).toEqual([230, 269]);
  const over = shared({ roads: [road(at([-40, 250], [40, 250]), { level: 1 })] });
  expect(over.joins).toHaveLength(1);
  expect(over.roads[0].line).toEqual(at([-40, 250], [40, 250]));
  expect(over.stretches[0].taken).toHaveLength(1);
});

test("what's drawn on the laid street lies over it, the rest in the tiles", () => {
  const zebra = line("crossing", at([-3, 100], [3, 100]));
  const [near, off] = [thing("tree", place(7, 40)), thing("tree", place(40, 40))];
  const [under, over] = [area("paving", at([-8, 10], [30, 10], [30, 30])), area("walk", at([-3, 97], [-5, 97], [-5, 103], [-3, 103]), { over: true })];
  const { onTop, inTiles } = shared({ areas: [under, over], lines: [zebra], things: [near, off] });
  const ids = (all: typeof onTop) => all.map((one) => ("area" in one ? one.area : "line" in one ? one.line : one.thing).id);
  expect(ids(onTop)).toEqual([over.id, zebra.id, near.id]);
  expect(ids(inTiles)).toEqual([under.id, off.id]);
  // On an interchange drawn there, they're in the tiles as it is.
  expect(shared({ roads: [road(at([0, 60], [0, 200]))], lines: [zebra] }).onTop).toEqual([]);
  // Its bars show where the laid street is asphalt.
  const mesh = elementsMesh("top", onTop, shared({ areas: [over] }).paved)!;
  expect(paintAt(mesh, place(0.5, 100.8))).toBe("zebra");
  // A kerb where it's by the lanes, none towards the sidewalk.
  expect([paintAt(mesh, place(-3.1, 98)), paintAt(mesh, place(-4.9, 98))]).toEqual(["kerb", "walk"]);
});

/** The tile a place is in, with the plan in it. */
function tileOf(spot: Point, plan: Parameters<typeof layings>[0], ways: ReturnType<typeof way>[] = [], trees: number[] = []): StreetMesh | undefined {
  const [x, y] = worldOf(spot).map((one) => Math.floor(one / tileWorld));
  return readTile({ x, y }, { ways, trees }, laid(layings(plan))).mesh();
}

test("a tile has what's drawn in it with no road, no line and no streets there, and none of what isn't", () => {
  const drawing: MapDrawing = { roads: [], areas: [area("water", at([-15, -15], [15, -15], [15, 15], [-15, 15]))] };
  const plan = { line: [], sections: [], drawing };
  expect(paintAt(tileOf(place(0, 0), plan)!, place(0, 0))).toBe("water");
  const [lat, lng] = place(0, 0);
  expect(tileOf([lat + 0.05, lng], plan)).toBeUndefined();
});

test("a square takes the place of today's paths and trees, never of the street", () => {
  const drawing: MapDrawing = { roads: [], areas: [area("paving", at([-15, -15], [15, -15], [15, 15], [-15, 15]))] };
  const today = [way({ highway: "footway" }, [-40, 5], [40, 5]), way({ highway: "residential", lanes: "2" }, [-40, -8], [40, -8])];
  const tree = place(0, 10);
  const [before, after] = [undefined, drawing].map((drawing) => tileOf(place(0, 0), { line: [], sections: [], drawing }, today, tree)!);
  expect([paintAt(before, place(0, 5)), paintAt(after, place(0, 5))]).toEqual(["path", "plaza"]);
  expect([paintAt(before, place(25, 5)), paintAt(after, place(25, 5))]).toEqual(["path", "path"]);
  expect(paintAt(after, place(0, -8.8))).toBe("asphalt");
  expect([Boolean(before.rounds), Boolean(after.rounds)]).toEqual([true, false]);
});

test("the laid street stops for what's drawn and goes on past it", () => {
  const { stretches } = shared({ roads: [road(at([0, 200], [0, 300]))] });
  const mesh = planMesh("plan", stretches[0], { taken: stretches[0].taken })!;
  expect([100, 250, 400].map((north) => paintAt(mesh, place(1.5, north)))).toEqual(["asphalt", undefined, "asphalt"]);
});

test("a house goes whole for what's laid through it, and stays where that only touches it", () => {
  const house = (west: number, south: number, east: number, north: number) => {
    const ring = at([west, south], [east, south], [east, north], [west, north]).map(worldOf);
    const [xs, ys] = [ring.map(([x]) => x), ring.map(([, y]) => y)];
    return { box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as Box, rings: [ring] };
  };
  const goes = (one: ReturnType<typeof house>, drawing: Partial<MapDrawing>) => razes(one, laid(layings({ line: [], sections: [], drawing: { roads: [], ...drawing } })));
  const middle = road(at([0, -50], [0, 50])); // 5.5 m to each side
  expect(goes(house(-1, 0, 60, 60), { roads: [middle] })).toBe(true);
  expect(goes(house(2, 0, 12, 10), { roads: [middle] })).toBe(true);
  expect(goes(house(4.5, 0, 16, 10), { roads: [middle] })).toBe(false);
  // Not for one over it or under it.
  expect(goes(house(-5, 0, 5, 10), { roads: [{ ...middle, level: 1 }] })).toBe(false);
  expect(goes(house(-5, 0, 5, 10), { roads: [{ ...middle, level: -1, tunnel: "bore" }] })).toBe(false);
  const square = area("paving", at([0, 0], [40, 0], [40, 40], [0, 40]));
  expect([house(5, 5, 15, 15), house(-8, 0, 4, 10), house(-20, 0, 2, 10)].map((one) => goes(one, { areas: [square] }))).toEqual([true, true, false]);
  // The tile tells which, and has the ground they stood on.
  const [x, y] = worldOf(place(10, 10)).map((one) => Math.floor(one / tileWorld));
  const { razed } = readTile({ x, y }, { ways: [], trees: [] }, laid(layings({ line: [], sections: [], drawing: { roads: [], areas: [square] } }))).mesh({ walls: [house(5, 5, 15, 15), house(-20, 0, 2, 10)], lawns: [] })!;
  expect(razed!.houses).toHaveLength(1);
  expect(paintAt(razed!.mask, place(10, 10))).toBe("building");
});

test("a street laid out from its sections is one of the tiles': today's side streets meet it as they do any other, wherever its line lies", () => {
  // Today's Storgata some way off the plan's line, Tverrgata from the east with a crossing at its mouth, and a driveway.
  const today = [
    way({ highway: "secondary", name: "Storgata", lanes: "2" }, [3, -200], [3, 0], [3, 200]),
    way({ highway: "residential", lanes: "2", sidewalk: "both" }, [90, 0], [12, 0], [3, 0]),
    way({ highway: "footway", footway: "crossing", crossing: "marked" }, [12, -5], [12, 0], [12, 5]),
    way({ highway: "service" }, [3, 60], [-40, 60]),
  ];
  const lanes: Lane[] = [walk(3), { kind: "green", width: 4, trees: true }, car("backward"), car("forward"), { kind: "green", width: 4, trees: true }, walk(3)];
  const plan = { title: "Storgata", line: at([0, -200], [0, 200]), sections: [{ id: "x-2", at: place(0, 0), bearing: 0, after: lanes }] };
  const { stretches, joins } = sharedGround(plan.line, plan.sections, undefined);
  expect(stretches).toEqual([]);
  expect(joins.map(({ road }) => road.lanes)).toEqual([lanes]);
  const mesh = tileOf(place(0, 0), plan, today)!;
  // Its own asphalt, on into the side street's; green by it, not at the mouth, where the corner's paved round.
  expect([place(1.5, 8), place(6, 0), place(20, 1.5)].map((spot) => paintAt(mesh, spot))).toEqual(["asphalt", "asphalt", "asphalt"]);
  expect([place(-5, 20), place(5, 40), place(9, 20)].map((spot) => paintAt(mesh, spot))).toEqual(["green", "green", "walk"]);
  expect(paintAt(mesh, place(8.6, 4.6))).toBe("walk");
  const [x0, y0] = worldOf(place(0, 0));
  for (const [x, y] of treesIn(mesh)) if (x > x0) expect(Math.abs(y - y0) / perMetre).toBeGreaterThan(6);
  // The crossing has moved out with the kerb: none of its bars where they lay, across the sidewalk.
  const bars = Array.from({ length: 40 }, (_, i) => 4 + i * 0.5).filter((east) => [0.3, 0.8].some((north) => paintAt(mesh, place(east, north)) === "zebra"));
  expect(bars.length).toBeGreaterThan(2);
  expect(Math.min(...bars)).toBeGreaterThan(4.5);
});

test("a plan that ends short of a junction goes on to it, and one that comes to a roundabout ends there", () => {
  const cross = [way({ highway: "tertiary", name: "Storgata", lanes: "2" }, [0, -200], [0, 0]), way({ highway: "tertiary", lanes: "2" }, [-100, 0], [0, 0], [100, 0])];
  const plan = (line: Point[]) => ({ title: "Storgata", line, sections: [{ id: "x-3", at: place(0, -50), bearing: 0, after: street }] });
  const joined = (line: Point[], ways: ReturnType<typeof way>[]) => {
    const plans = laid(layings(plan(line)));
    const lines = new Map(linesOf(ways).map((one) => [one.id, one]));
    const hidden = new Map([...lines.values()].flatMap((one) => { const all = replacedOn(one, plans); return all.length ? [[one.id, all] as const] : []; }));
    return joinStreets(ways, lines, hidden, plans.flatMap(({ drawn }, i) => (drawn ? [{ ...drawn, id: -1 - i }] : [])));
  };
  const { planned } = joined(at([0, -150], [0, -7]), cross);
  expect(metres(worldOf(planned[0].road.line.at(-1)!)).map(Math.round)).toEqual([0, 0]);
  const ring = way({ highway: "tertiary", junction: "roundabout", oneway: "yes" }, ...Array.from({ length: 25 }, (_, i): [number, number] => [15 * Math.cos((i / 12) * Math.PI), 15 * Math.sin((i / 12) * Math.PI)]));
  const parts = joined(at([0, -150], [0, 150]), [ring]).planned.map(({ road }) => [road.line[0], road.line.at(-1)!].map((point) => Math.round(metres(worldOf(point))[1])));
  expect(parts).toEqual([[-150, -15], [15, 150]]);
});

test("a planned busway goes through a roundabout as today's does, its lanes unbroken and the island in two", () => {
  const round = (turn: number): [number, number] => [18 * Math.cos((turn * Math.PI) / 12), 18 * Math.sin((turn * Math.PI) / 12)];
  const today = [
    way({ highway: "primary", junction: "roundabout", oneway: "yes" }, ...Array.from({ length: 25 }, (_, i) => round(i))),
    way({ highway: "service", bus: "designated", motor_vehicle: "no", lanes: "2" }, [0, -200], [0, -18], [0, 0], [0, 18], [0, 200]),
    way({ highway: "primary", lanes: "2" }, [18, 0], [150, 0]),
    // One as great that comes in on it further on.
    way({ highway: "primary", lanes: "2" }, [0, 80], [120, 80]),
  ];
  const bus = (dir: "forward" | "backward"): Lane => ({ kind: "bus", width: 3.25, dir });
  // Drawn some metres off, as by hand.
  const plan = { title: "Bussveien", line: at([4, -200], [4, 200]), sections: [{ id: "x-4", at: place(4, 0), bearing: 0, after: [walk(), bus("backward"), bus("forward"), walk()] }] };
  const mesh = tileOf(place(0, 0), plan, today)!;
  for (const north of [-15, -8, 1, 8, 15]) expect(paintAt(mesh, place(1.2, north))).toBe("bus");
  for (const east of [-8, 8]) expect(paintAt(mesh, place(east, 1))).toBe("green");
  expect(paintAt(tileOf(place(4, 80), plan, today)!, place(2.5, 80))).toBe("bus");
  // With cars in it, it stops at the roundabout, whose island is whole.
  const cars = tileOf(place(0, 0), { ...plan, sections: [{ ...plan.sections[0], after: street }] }, today.filter((_, i) => i !== 1))!;
  expect(paintAt(cars, place(0, 1))).toBe("green");
});
