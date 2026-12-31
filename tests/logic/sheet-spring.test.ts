import { expect, test } from "bun:test";
import { fingerSpeed, leaveTiming, letGoAway, springTiming } from "../../app/lib/sheet-spring";

/** The speed let go at after `moves`, each [ms, px]. */
function flick(moves: [number, number][], end = moves.at(-1)![0]) {
  const speed = fingerSpeed();
  speed.start(moves[0][1], moves[0][0]);
  for (const [time, y] of moves.slice(1)) speed.move(y, time);
  return speed.at(end);
}

test("a flick is one however its moves are told", () => {
  // Every 16 ms, up at 2 px/ms.
  const even: [number, number][] = [0, 16, 32, 48, 64, 80].map((time) => [time, 700 - 2 * time]);
  expect(flick(even)).toBeCloseTo(-2, 1);
  // Its last move a hair on, as a finger lifts.
  expect(flick([...even, [92, 538]])).toBeLessThan(-1);
  // Told all at once by a busy page, the lift at the same time as the last.
  expect(flick([[0, 700], [90, 520]])).toBeCloseTo(-2, 1);
  expect(flick([[0, 700], [40, 640], [90, 521], [90, 520]])).toBeLessThan(-2);
});

test("only the last moments count, and a finger held still has no speed", () => {
  // Slowly down, then flicked up.
  expect(flick([[0, 300], [200, 340], [400, 380], [440, 300], [480, 220]])).toBeLessThan(-1.8);
  const down: [number, number][] = [[0, 100], [40, 180], [80, 260]];
  expect(flick(down, 90)).toBeCloseTo(2, 1);
  expect(flick(down, 120)).toBeLessThan(1);
  expect(flick(down, 200)).toBe(0);
  expect(flick([[0, 100]])).toBe(0);
});

test("a finger slowing down, or speeding up, is let go at the speed it has then", () => {
  /** Told every 16 ms, its speed going evenly from `from` to `to` px/ms over 128 ms. */
  const eased = (from: number, to: number): [number, number][] =>
    Array.from({ length: 9 }, (_, index) => {
      const time = index * 16;
      return [time, from * time + ((to - from) * time * time) / 256];
    });
  // Within what it changes by in a frame and a half.
  expect(Math.abs(flick(eased(2, 0.2)) - 0.2)).toBeLessThan(0.4);
  expect(Math.abs(flick(eased(0.4, 2.4)) - 2.4)).toBeLessThan(0.45);
});

test("a sheet let go sets off at the finger's speed, on a curve Safari's compositor takes", () => {
  for (const [distance, toward] of [[300, 0], [300, 0.4], [300, 2], [120, 3], [40, 6], [500, 8]]) {
    const { duration, easing } = springTiming(distance, toward, 340);
    const [x1, y1, x2, y2] = /\((.*)\)/.exec(easing)![1].split(",").map(Number);
    for (const y of [y1, y2]) {
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(1);
    }
    expect(x1).toBeGreaterThan(0);
    expect(x2).toBeGreaterThan(0);
    expect(duration).toBeLessThanOrEqual(340);
    expect(duration).toBeGreaterThanOrEqual(170);
    // Its first moments' speed, in px/ms.
    if (y1 < 1) expect((y1 / x1) * (distance / duration)).toBeCloseTo(toward, 0);
  }
});

test("a sheet goes away flung or more than half gone, and not on its way back up", () => {
  const letGo = (offset: number, velocity: number, time = 1000) =>
    letGoAway({ offset, moved: offset, height: 780, time, velocity });
  expect(letGo(60, 0.8)).toBe(true);
  expect(letGo(200, 0, 200)).toBe(true);
  expect(letGo(200, 0)).toBe(false);
  expect(letGo(420, 0)).toBe(true);
  // Pulled far down, then flicked back.
  expect(letGo(420, -0.8)).toBe(false);
  expect(letGo(200, -0.1, 200)).toBe(false);
});

test("a sheet leaves at the finger's speed, and is soon gone", () => {
  for (const [remaining, velocity] of [[500, 0], [500, 1], [500, 2.5], [300, 6], [0, 1]]) {
    const { duration, easing } = leaveTiming(remaining, velocity);
    const [x1, y1] = /\((.*)\)/.exec(easing)![1].split(",").map(Number);
    expect(duration).toBeGreaterThanOrEqual(90);
    expect(duration).toBeLessThanOrEqual(300);
    expect(y1).toBeLessThanOrEqual(1);
    if (remaining && y1 < 0.9) expect((y1 / x1) * (remaining / duration)).toBeCloseTo(velocity, 1);
  }
});
