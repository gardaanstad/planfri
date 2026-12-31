import { expect, test } from "bun:test";
import { copied, elementSummary, found, middleOf, movedBy, overfull, removed, shifted, turnedBy, withoutPoint } from "../../app/lib/map-drawing/elements";
import { type DrawnRoad, type MapDrawing, type ThingKind, mostThings, placeOf, usualLanes } from "../../app/lib/map-drawing/model";
import { elementsAt } from "../../app/lib/map-drawing/pick";
import { type Way, acrossStreet, placedStampKinds, stamped, thingAt } from "../../app/lib/map-drawing/placing";
import { bearingsApart, worldOf } from "../../app/lib/street-line";
import type { Point } from "../../app/lib/data";
import { localPlane } from "../../app/lib/georef";
import { edgesOf } from "../../app/lib/map-drawing/lines";
import { e99 } from "../street-fixtures";

const at = (east: number, north: number) => placeOf(e99.place(east, north));
const road = (id: string, patch: Partial<DrawnRoad>, ...points: [number, number][]): DrawnRoad => ({ id, kind: "street", lanes: usualLanes("street"), level: 0, line: points.map(([east, north]) => at(east, north)), ...patch });
const drawing: MapDrawing = {
  roads: [road("r-1", {}, [0, -100], [0, 0], [0, 100]), road("r-2", { level: 1 }, [-50, 40], [50, 40]), road("r-3", {}, [0, 0], [60, 0])],
  areas: [
    { id: "f-1", surface: "paving", ring: [at(-40, -40), at(40, -40), at(40, 60), at(-40, 60)] },
    { id: "f-2", surface: "island", ring: [at(-1, 60), at(1, 60), at(1, 50), at(-1, 50)] },
    { id: "f-3", surface: "grass", ring: [at(20, -30), at(30, -30), at(30, -20), at(20, -20)] },
  ],
  lines: [{ id: "l-1", kind: "solid", line: [at(-30, -10), at(-10, -10)] }],
  things: [{ id: "t-1", kind: "tree", at: at(25, -25) }, { id: "t-2", kind: "bench", at: at(26, -25), bearing: 0 }],
};
const metres = (a: readonly number[], b: readonly number[]) => Math.hypot((a[0] - b[0]) * 111_320, (a[1] - b[1]) * 111_320 * Math.cos((a[0] * Math.PI) / 180));

test("what's pressed is told from the top: things, lines, islands, roads by their plane, then the ground under them", () => {
  const there = (east: number, north: number, slack = 1) => elementsAt(drawing, worldOf(at(east, north)), slack).map(({ of }) => of.one.id);
  expect(there(26, -25)).toEqual(["t-2", "t-1", "f-3", "f-1"]);
  expect(there(0, 40)).toEqual(["r-2", "r-1", "f-1"]);
  expect(there(0, 55)).toEqual(["f-2", "r-1", "f-1"]);
  // A painted line is pressed from beside it.
  expect(there(-20, -9.2)).toEqual(["l-1", "f-1"]);
  expect(there(-20, -5)).toEqual(["f-1"]);
  expect(there(200, 200)).toEqual([]);
});

test("elements are moved, turned and copied whole, the roads that meet them following, and the rest left as they were", () => {
  const moved = shifted(drawing, ["r-3", "t-2"], movedBy(at(0, 0), [10, 5]));
  expect(metres(moved.roads[2].line[1], at(70, 5))).toBeLessThan(0.3);
  // Where they met they still do.
  expect(moved.roads[0].line[1]).toEqual(moved.roads[2].line[0]);
  expect(moved.roads[0].line[0]).toEqual(drawing.roads[0].line[0]);
  expect(moved.roads[1]).toBe(drawing.roads[1]);
  expect(moved.areas).toBe(drawing.areas);

  const turned = shifted(drawing, ["f-3", "t-2"], turnedBy(at(25, -25), 90));
  expect(turned.things![1].bearing).toBe(90);
  expect(metres(turned.things![1].at, at(25, -26))).toBeLessThan(0.3);
  expect(metres(turned.areas![2].ring[0], at(20, -20))).toBeLessThan(0.3);

  const twice = copied(drawing, ["r-3", "f-3"], movedBy(at(0, 0), [100, 0]));
  expect(twice.ids).toHaveLength(2);
  expect([twice.drawing.roads.length, twice.drawing.areas!.length]).toEqual([4, 4]);
  // A copy meets nothing.
  expect(twice.drawing.roads.slice(0, 3)).toEqual(drawing.roads);
  expect(metres(middleOf(twice.drawing, [twice.ids[1]])!, at(125, -25))).toBeLessThan(0.3);
  expect(removed(twice.drawing, twice.ids)).toEqual(drawing);
});

test("a point's taken out while there are enough left, and there's room for so many", () => {
  expect(withoutPoint(drawing, "f-3", 0).areas![2].ring).toHaveLength(3);
  const three = withoutPoint(drawing, "f-3", 0);
  expect(withoutPoint(three, "f-3", 0)).toBe(three);
  expect(withoutPoint(drawing, "t-1", 0)).toBe(drawing);
  expect(overfull(drawing)).toBeUndefined();
  expect(overfull({ roads: [], things: Array.from({ length: mostThings + 1 }, (_, i) => ({ id: `t-${i}`, kind: "tree" as const, at: at(0, i) })) })).toContain("ting");
  expect(elementSummary(found(drawing, "f-3")!)).toMatch(/^Gress · (99|100) m²$/);
});

const lanes = usualLanes("street");
/** A street north through the middle, and one that crosses it; the carriageway 6 m, walks 2.5. */
const north: Way = { line: [at(0, -200), at(0, 200)], lanes, left: -5.5, kind: "street" };
const east: Way = { line: [at(-200, 0), at(200, 0)], lanes, left: -5.5, kind: "street" };

test("a crossing is laid from kerb to kerb, a stop line over the lanes that stop there, a car in its lane", () => {
  const crossing = acrossStreet("crossing", at(1, 50), [north])!;
  expect(crossing.line.map((point) => Math.round(metres(point, at(0, 50)) * 10) / 10)).toEqual([3, 3]);
  const stop = acrossStreet("stop", at(1.5, 50), [north])!;
  expect(metres(stop.line[0], stop.line[1])).toBeCloseTo(3, 0);
  expect(metres(stop.line[0], at(0, 50))).toBeLessThan(0.3);
  expect(acrossStreet("crossing", at(40, 50), [north])).toBeUndefined();
  expect(acrossStreet("hedge", at(1, 50), [north])).toBeUndefined();

  const facing = (kind: ThingKind, e: number, n: number) => thingAt(kind, at(e, n), [north]).bearing!;
  expect(bearingsApart(facing("car", 1, 50), 0)).toBeLessThan(2);
  expect(bearingsApart(facing("car", -1, 50), 180)).toBeLessThan(2);
  expect(metres(thingAt("car", at(0.6, 50), [north]).at, at(1.5, 50))).toBeLessThan(0.3);
  // A bench looks at the street, a signal at those who come.
  expect(bearingsApart(facing("bench", 8, 50), 270)).toBeLessThan(2);
  expect(bearingsApart(facing("signal", 4, 50), 180)).toBeLessThan(2);
  expect(thingAt("tree", at(1, 50), [north])).not.toHaveProperty("bearing");
});

test("a stamp's laid in the junction it's pressed by, each street an arm of it", () => {
  const { drawing: made, ids } = stamped({ roads: [] }, "roundabout", at(4, 5), [north, east]);
  const ring = made.roads.find(({ line }) => line[0][0] === line[line.length - 1][0] && line[0][1] === line[line.length - 1][1])!;
  expect(metres(middleOf(made, [ring.id])!, at(0, 0))).toBeLessThan(0.6);
  // Four ways out, each of a throat and the rest of its arm.
  expect(made.roads.filter(({ line }) => line.some((point) => ring.line.some((one) => one[0] === point[0] && one[1] === point[1])))).toHaveLength(5);
  expect(new Set(ids).size).toBe(ids.length);
  expect(stamped({ roads: [] }, "crossroads", at(2, 2), [north, east]).drawing.lines).toHaveLength(4);
});

test("every stamp can be laid anywhere: in a street, on a road that's drawn, or on bare ground", () => {
  const own = drawing.roads[0];
  const drawn: Way = { line: own.line, lanes: own.lanes, left: -5.5, kind: "street", drawn: own.id };
  for (const kind of placedStampKinds)
    for (const ways of [[], [north], [drawn]]) {
      const before = ways[0] === drawn ? { roads: [own] } : { roads: [] };
      const { drawing: made, ids } = stamped(before, kind, at(3, 40), ways);
      expect(ids.length, kind).toBeGreaterThan(0);
      expect(ids.every((id) => found(made, id)), kind).toBe(true);
      expect(overfull(made), kind).toBeUndefined();
      const all = [...made.roads, ...(made.areas ?? []), ...(made.lines ?? []), ...(made.things ?? [])].map(({ id }) => id);
      expect(new Set(all).size, kind).toBe(all.length);
    }
});

const toPlane = (point: Point) => localPlane(at(0, 0)).to(point);
test("an interchange laid on a road that bends follows it, whatever pieces it's in, and takes that part's place", () => {
  // A quarter of a circle of 700 m, drawn in three pieces.
  const round = (share: number): Point => at(700 - 700 * Math.cos(share), 700 * Math.sin(share));
  const piece = (id: string, from: number, to: number): DrawnRoad => ({ id: `r-${id}`, kind: "main", level: 0, lanes: usualLanes("main"), line: Array.from({ length: 21 }, (_, i) => round(from + ((to - from) * i) / 20)) });
  const drawing: MapDrawing = { roads: [piece("a", 0, 0.5), piece("b", 0.5, 0.8), piece("c", 0.8, 1.5)] };
  const ways = drawing.roads.map((road): Way => ({ line: road.line, lanes: road.lanes, left: edgesOf(road.lanes)[0], kind: road.kind, drawn: road.id }));
  const middle = round(0.7);
  const { drawing: made, ids } = stamped(drawing, "diamond", middle, ways);
  const off = (point: Point) => {
    const [x, y] = toPlane(point);
    return Math.abs(Math.hypot(x - 700, y) - 700);
  };
  const laid = made.roads.filter(({ id }) => ids.includes(id));
  const main = laid.filter(({ kind, ramp }) => kind === "motorway" && !ramp);
  expect(main.length).toBeGreaterThan(1);
  // Straight, its ends would lie some 64 m off the road; along it, each carriageway stays by its middle.
  expect(Math.max(...main.flatMap(({ line }) => line.map(off)))).toBeLessThan(12);
  // What's left of the road ends where the interchange begins, and the piece within it is gone.
  const left = made.roads.filter(({ id }) => !ids.includes(id));
  expect(left.map(({ id }) => id).sort()).toEqual(["r-a", "r-c"]);
  const ends = main.flatMap(({ line }) => [line[0], line[line.length - 1]]).map(toPlane);
  for (const one of [left[0].line.at(-1)!, left[1].line[0]]) expect(Math.min(...ends.map(([x, y]) => Math.hypot(x - toPlane(one)[0], y - toPlane(one)[1])))).toBeLessThan(12);
});
