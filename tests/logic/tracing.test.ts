import { expect, test } from "bun:test";
import type { Point } from "../../app/lib/data";
import { type Label, type XY, localPlane, project, projections } from "../../app/lib/georef";
import { type TraceSize, cornersOf, laidAt, laidBy, laidByGrid, pixelAt, spotAt } from "../../app/lib/map-drawing/tracing";

const middle: Point = [63.4222, 10.3947];
const plane = localPlane(middle);
const size: TraceSize = { width: 1500, height: 1000 };
const apart = (a: Point, b: Point) => {
  const [[ax, ay], [bx, by]] = [plane.to(a), plane.to(b)];
  return Math.hypot(ax - bx, ay - by);
};
/** Where the picture truly belongs: 0.4 m a pixel, turned 20°. */
const truth = ([x, y]: XY): Point => {
  const turn = (20 * Math.PI) / 180;
  const [east, north] = [(x - 700) * 0.4, -(y - 300) * 0.4];
  return plane.from([east * Math.cos(turn) + north * Math.sin(turn), -east * Math.sin(turn) + north * Math.cos(turn)]);
};

test("a picture is first laid in the middle of the map, north up", () => {
  const laid = laidAt(size, middle, 300);
  expect(apart(spotAt(laid, size, [750, 500]), middle)).toBeLessThan(0.01);
  const [corner, right, , down] = cornersOf(laid, size);
  expect(apart(corner, right)).toBeCloseTo(300, 1);
  expect(apart(corner, down)).toBeCloseTo(200, 1);
  expect(corner[0]).toBeGreaterThan(down[0]);
  const px = pixelAt(laid, size, spotAt(laid, size, [200, 850]))!;
  expect(px.map((value) => Math.round(value))).toEqual([200, 850]);
  expect(pixelAt(laid, size, plane.from([400, 0]))).toBeUndefined();
});

test("one pin brings it there as it lies, two turn and size it, and more even out what's off", () => {
  const first = laidAt(size, middle, 300);
  const pin = (px: XY, off: XY = [0, 0]) => ({ px, at: plane.from([plane.to(truth(px))[0] + off[0], plane.to(truth(px))[1] + off[1]]) });
  const one = laidBy(first, size, [pin([100, 100])]);
  expect(apart(spotAt(one.laid, size, [100, 100]), truth([100, 100]))).toBeLessThan(0.01);
  // As large and as straight as before.
  expect(apart(one.laid.corner, one.laid.right)).toBeCloseTo(300, 1);
  const two = laidBy(one.laid, size, [pin([100, 100]), pin([1400, 800])]);
  for (const px of [[0, 0], [1500, 0], [600, 1000]] as XY[]) expect(apart(spotAt(two.laid, size, px), truth(px))).toBeLessThan(0.05);
  expect(Math.max(...two.off)).toBeLessThan(0.05);
  // The third is a metre and a half off: shared between them, and told.
  const three = laidBy(two.laid, size, [pin([100, 100]), pin([1400, 800]), pin([1300, 60], [1.5, 0])]);
  expect(Math.max(...three.off)).toBeGreaterThan(0.3);
  expect(Math.max(...three.off)).toBeLessThan(1.2);
  // Two on the same spot fix nothing, and it stays.
  expect(laidBy(first, size, [pin([5, 5]), { px: [5, 5], at: middle }]).laid).toEqual(first);
});

test("a plan that prints its coordinates lies by them, where that's near the project", () => {
  // NTM10, two pixels to a metre, north up.
  const [east, north] = project(projections.NTM10, middle).map((value) => Math.round(value / 100) * 100);
  const label = (text: string, x: number, y: number): Label => ({ text, x: x - 30, y: y - 6, w: 60, h: 12 });
  const labels = [
    ...[-200, 0, 200].flatMap((off) => [label(`Y ${east + off}`, 750 + off * 2, 8), label(`Y ${east + off}`, 750 + off * 2, 990)]),
    ...[-200, 0, 200].flatMap((off) => [label(`X ${north + off}`, 10, 500 - off * 2), label(`X ${north + off}`, 1490, 500 - off * 2)]),
    label("EUREF89 NTM sone 10", 1200, 900),
  ];
  const laid = laidByGrid(labels, size, middle)!;
  const [x, y] = project(projections.NTM10, spotAt(laid, size, [750, 500]));
  expect(Math.hypot(x - east, y - north)).toBeLessThan(5);
  expect(Math.abs(apart(laid.corner, laid.right) - 750)).toBeLessThan(5);
  // Said to lie by another town, or printing none, it's for the pins.
  expect(laidByGrid(labels, size, [59.91, 10.75])).toBeUndefined();
  expect(laidByGrid([label("Kartblad 3", 100, 100)], size, middle)).toBeUndefined();
});
