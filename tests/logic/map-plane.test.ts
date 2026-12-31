import { expect, test } from "bun:test";
import { type Place, bentRoad, joinedAt, meets, movedPoint, rampBetween, tightestTurn } from "../../app/lib/map-drawing/plane";
import type { Lane } from "../../app/lib/street";

test("lines that meet are pulled together, and a ramp turns off one onto another", () => {
  const lane: Lane[] = [{ kind: "car", width: 3.5, dir: "forward" }];
  const road = (id: string, ...line: Place[]) => ({ id, line, lanes: lane });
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
  const curve = road("r-c", ...Array.from({ length: 9 }, (_, i): Place => [70 + 60 * Math.sin((i / 8) * 1.5), 60 - 60 * Math.cos((i / 8) * 1.5)]));
  const pulled = bentRoad([met[0], curve], "r-c", 0, [0, 1], [40, 30]);
  expect(pulled[0]).toBe(met[0]);
  expect(pulled[1].line[0]).toEqual([40, 30]);
  expect(pulled[1].line[8]).toEqual(curve.line[8]);
  expect(tightestTurn(pulled[1].line)).toBeGreaterThan(20);
  // A new ramp leaves one road and meets another the way they're driven, each with a point there.
  const over = road("r-d", [0, 200], [100, 200], [200, 200]);
  const made = rampBetween(across, over, { road: "r-a", at: [10, 1] }, { road: "r-d", at: [190, 198] })!;
  expect([made[0], made.at(-1)]).toEqual([[10, 0], [190, 200]]);
  expect(made[1][0] - made[0][0]).toBeGreaterThan(Math.abs(made[1][1]));
  expect(joinedAt([across, over], "r-e", made[0])[0].line).toContainEqual([10, 0]);
  expect(tightestTurn(made)).toBeGreaterThan(25);
  // From the keyboard no place is said: the gentlest there is.
  expect(rampBetween(across, over, { road: "r-a" }, { road: "r-d" })).toBeDefined();
});
