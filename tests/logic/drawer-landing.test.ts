import { expect, test } from "bun:test";
import { headerPoint } from "../../app/components/drawer-follow";
import { landing, resolveSnapPoints } from "../../app/components/drawer-swipe";

// A phone 844 px tall, a panel's drawer 22 px short of it.
const [screen, height] = [844, 822];
const points = resolveSnapPoints([headerPoint, 0.58, 1], height, screen, 66);
const [folded, middle, full] = points.map(({ offset }) => offset);

/** Where a drawer resting at `from`, dragged `dy` and let go at `velocity`, settles. */
function letGo(from: number, dy: number, velocity: number, at = points) {
  const { point, away } = landing({ points: at, height, from, dy, velocity });
  return away ? "away" : point.value;
}

test("a drawer folds to the header it's measured to have", () => {
  expect([folded, middle, full].map(Math.round)).toEqual([756, 332, 0]);
  expect(resolveSnapPoints([headerPoint, 0.58, 1], height, screen, 120)[0].offset).toBe(702);
});

test("a swipe down goes a step at a time, and closes only from the header", () => {
  expect(letGo(full, 120, 1.2)).toBe(0.58);
  expect(letGo(middle, 120, 1.2)).toBe(headerPoint);
  // A quick one, short or long, still stops at the header.
  expect(letGo(middle, 60, 2.4)).toBe(headerPoint);
  expect(letGo(middle, 260, 1.8)).toBe(headerPoint);
  expect(letGo(folded, 30, 0.8)).toBe("away");
  // Let go still, at the nearest.
  expect(letGo(middle, 100, 0)).toBe(0.58);
  expect(letGo(middle, 300, 0)).toBe(headerPoint);
  expect(letGo(folded, 20, 0)).toBe(headerPoint);
});

test("flung from the middle, it goes past the header and away", () => {
  expect(letGo(middle, 220, 2.1)).toBe("away");
  expect(letGo(middle, 160, 3)).toBe("away");
  expect(letGo(middle, 80, 4.5)).toBe("away");
  // Dragged off the screen, too.
  expect(letGo(middle, 480, 0.2)).toBe("away");
  // Not where the speed would run out on the way, nor from its full height.
  expect(letGo(middle, 30, 2.6)).toBe(headerPoint);
  expect(letGo(full, 300, 5)).toBe(0.58);
  // Edited, it has no middle height: one step is to the header.
  const edited = resolveSnapPoints([headerPoint, 1], height, screen, 66);
  expect(letGo(0, 200, 4, edited)).toBe(headerPoint);
  // A panel that doesn't fold closes from its lowest, as ever.
  const panel = resolveSnapPoints([0.58, 1], height, screen);
  expect(letGo(middle, 60, 0.8, panel)).toBe("away");
  expect(letGo(full, 300, 5, panel)).toBe(0.58);
});

test("a swipe up goes a step at a time", () => {
  expect(letGo(folded, -60, -1)).toBe(0.58);
  expect(letGo(middle, -60, -1)).toBe(1);
  expect(letGo(folded, -20, 0)).toBe(headerPoint);
});
