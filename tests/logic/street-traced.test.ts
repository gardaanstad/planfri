/** A project on a street that's there, with no plan told: that street outlined, as wide as it is (map-drawing/traced.ts). */
import { expect, test } from "bun:test";
import type { Point } from "../../app/lib/data";
import { isOnStreet } from "../../app/components/native-shapes";
import { worldOf } from "../../app/lib/street-line";
import type { StreetMesh } from "../../app/lib/street-mesh";
import { laid, tracedOn, tracing } from "../../app/lib/street-replaced";
import { readTile } from "../../app/lib/street-store";
import { tileWorld } from "../../app/lib/street-tiles";
import { type Way, linesOf, paintAt, storgata } from "../street-fixtures";

const { place, way } = storgata;
const at = (...points: [number, number][]) => points.map(([east, north]) => place(east, north));
const tile = (ways: Way[], title: string, line: Point[], spot = place(0, 0)) => {
  const [x, y] = worldOf(spot).map((one) => Math.floor(one / tileWorld));
  return readTile({ x, y }, { ways, trees: [] }, laid([tracing({ title, status: "planned", line })])).mesh()!;
};
/** Whether it's outlined within some metres of a place. */
const outlined = (mesh: StreetMesh, [east, north]: [number, number], within = 1) => {
  for (let x = -within; x <= within; x += 0.1) if (paintAt(mesh, place(east + x, north)) === "plan-planned") return true;
  return false;
};
const lanes = { highway: "secondary", name: "Storgata", lanes: "2" };

test("the street's outlined past its sidewalks, one line to a side, wherever the project's own lies in it, and open where another comes in", () => {
  const today = [
    way(lanes, [0, -200], [0, 0]),
    way(lanes, [0, 0], [0, 200]),
    way({ highway: "footway", footway: "sidewalk" }, [6, -200], [6, 200]),
    way({ highway: "residential", lanes: "2" }, [0, 0], [90, 0]),
  ];
  const mesh = tile(today, "Storgata, oppgradering", at([2, -190], [-2, 190]));
  const sides = [-60, -30, 30].map((north) => Array.from({ length: 41 }, (_, i) => i - 20).filter((east) => outlined(mesh, [east, north], 0.5)));
  // The one east of it lies past the sidewalk, none along the kerb between.
  for (const some of sides) {
    expect(some.filter((east) => east > 4).length).toBeGreaterThan(0);
    expect(some.filter((east) => east >= 0 && east < 6)).toEqual([]);
    expect(some.filter((east) => east < 0).length).toBeGreaterThan(0);
  }
  expect(Array.from({ length: 12 }, (_, i) => i + 1).some((east) => outlined(mesh, [east, 0], 0.5))).toBe(false);
});

test("it's of the street along the line, not what crosses it or runs elsewhere", () => {
  const lines = linesOf([way(lanes, [3, -100], [3, 100]), way({ highway: "tertiary", name: "Tverrgata" }, [-80, 0], [80, 0]), way({ highway: "tertiary", name: "Bakgata" }, [22, -100], [22, 100])]);
  const [trace] = laid([tracing({ title: "Storgata", status: "planned", line: at([0, -90], [0, 90]) })]);
  const found = tracedOn(lines, trace);
  expect([...found.keys()].map(({ tags }) => tags.name)).toEqual(["Storgata"]);
  const [[from, to]] = found.get(lines[0])!;
  expect([from, to]).toEqual([expect.closeTo(10, 0), expect.closeTo(190, 0)]);
});

test("a tunnel's in dashes along the line, though the map hasn't got it, and the street over it isn't it", () => {
  const mesh = tile([way(lanes, [0, -200], [0, 200])], "Storgatatunnelen", at([0, -190], [0, 190]));
  const along = Array.from({ length: 60 }, (_, i) => outlined(mesh, [4.7, i - 30], 0.6));
  expect(along.some(Boolean)).toBe(true);
  expect(along.every(Boolean)).toBe(false);
});

test("what's outlined so is a road, a street or the tramway in one that's there; no new road, nor a proposal", () => {
  const of = (title: string, category: string, status: "planned" | "proposed" = "planned") => isOnStreet({ title, categories: [category], status } as Parameters<typeof isOnStreet>[0]);
  expect(of("Toftes gate, sykkeltilrettelegging", "Sykkel og gange")).toBe(true);
  expect(of("Vogts gate–Toftes gate", "Sporvei")).toBe(true);
  expect(of("E8 Sørbotn – Laukslett", "Vei")).toBe(false);
  expect(of("Toftes gate, sykkeltilrettelegging", "Sykkel og gange", "proposed")).toBe(false);
});
