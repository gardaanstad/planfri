import { expect, test } from "bun:test";
import type { Point } from "../../app/lib/data";
import { movedTo, redrawn } from "../../app/lib/line-redrawn";
import { groundLine } from "../../app/lib/street-line";
import { cornersAlong } from "../../app/lib/street-meetings";
import { type Way, e99, linesOf, roads, storgata, town } from "../street-fixtures";

const { place, way } = storgata;

test("the corners along a street are where others meet it, an interchange one, a roundabout its middle", () => {
  const along = (ways: Way[], line: Point[], [lat, lng] = place(0, 0)) =>
    cornersAlong(linesOf(ways), groundLine(line)).map((at) => [(at[1] - lng) * 111_320 * Math.cos((lat * Math.PI) / 180), (at[0] - lat) * 111_320].map((metres) => Math.round(metres) || 0));
  const street = [place(0, -100), place(0, 240)];
  // Its driveway makes none.
  expect(along(town, street)).toEqual([[0, 0], [0, 100]]);
  // Along the motorway one place, not one for each ramp that leaves it.
  expect(along(roads, [e99.place(0, -380), e99.place(0, 380)], e99.place(0, 0))).toHaveLength(1);
  const ring = Array.from({ length: 17 }, (_, i): [number, number] => [14 * Math.cos((i * Math.PI) / 8), 14 * Math.sin((i * Math.PI) / 8)]);
  const round = [
    way({ highway: "secondary", junction: "roundabout", oneway: "yes" }, ...ring),
    way({ highway: "secondary", name: "Ringveien", lanes: "2" }, ring[4], [0, 120]),
    way({ highway: "secondary", name: "Ringveien", lanes: "2" }, ring[12], [0, -120]),
  ];
  expect(along(round, street)).toEqual([[0, 0]]);
});

test("what's placed along a line goes with it as it's drawn anew, and back with it", () => {
  const line = [place(0, 0), place(0, 200)];
  const parts = [
    { id: "x-a", at: place(0, 50), bearing: 180 },
    { id: "x-b", at: place(0, 150), bearing: 0, from: place(0, 100) },
  ];
  const near = (at: Point, x: number, y: number) => expect(at).toEqual([expect.closeTo(place(x, y)[0], 5), expect.closeTo(place(x, y)[1], 5)]);
  // Beside the old one, each goes straight across to it; far off, as far along. Looked the way it was.
  const beside = [place(10, 0), place(10, 200)];
  const [a, b] = redrawn(line, beside, parts);
  near(a.at, 10, 50);
  near(b.from!, 10, 100);
  expect([a.bearing, b.bearing]).toEqual([180, 0]);
  // Drawn from nothing point by point, they wait for a line and take their place from where they were put.
  const [none, first, whole] = [[], [place(300, 0), place(300, 40)], [place(300, 0), place(300, 40), place(300, 400)]];
  const waiting = redrawn(beside, none, [a, b]);
  expect(waiting).toEqual([a, b]);
  const [c] = redrawn(first, whole, redrawn(none, first, waiting));
  near(c.at, 300, 100);
  // Undone, they're back to the letter.
  expect(redrawn(whole, line, redrawn(first, whole, redrawn(none, first, waiting)))).toEqual(parts);
});

test("a finished line taking another's place takes its sections to the spots nearest, not as far along", () => {
  // It goes on ten times as far as the old one, some 100 m beside it.
  const now: Point[] = [[60, 10.002], [60.1, 10.002]];
  const [moved] = movedTo(now, [{ id: "a", at: [60.005, 10] as Point, bearing: 180 }]);
  expect(moved.at![0]).toBeCloseTo(60.005, 4);
  expect(moved.at![1]).toBeCloseTo(10.002, 5);
  // Looking the way it did.
  expect(moved.bearing).toBeCloseTo(180, 0);
});
