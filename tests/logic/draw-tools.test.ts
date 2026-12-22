import { expect, test } from "bun:test";
import { type V, apart as metres, areaText, circle, cornerAt, crossesItself, guided, guidesFor, inset, lengthText, measured, planeAt, rectangle, redrawn, ringArea, rounded, smoothed, squared, stepped, tidied, united } from "../../app/lib/draw-geometry";
import { SnapNetwork, lineFamilies, type XY } from "../../app/lib/osm-snap";

/** The angle at each corner of a ring, in whole degrees. */
const angles = (ring: readonly V[]) =>
  ring.map((point, i) => {
    const [a, b] = [ring[(i - 1 + ring.length) % ring.length], ring[(i + 1) % ring.length]];
    const [u, v] = [[a[0] - point[0], a[1] - point[1]], [b[0] - point[0], b[1] - point[1]]];
    return Math.round((Math.acos((u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v))) * 180) / Math.PI);
  });

test("what was drawn by eye is squared, smoothed or left as it is", () => {
  // A site at a slant, each corner a metre or two off.
  const lShape: V[] = [[1, 0], [70, 41], [58, 63], [18, 38], [-3, 73], [-25, 61]];
  const square = tidied(lShape, true);
  expect(square).toHaveLength(6);
  expect(angles(square).sort()).toEqual([90, 90, 90, 90, 90, 90]);
  for (const point of square) expect(Math.min(...lShape.map((was) => metres(was, point)))).toBeLessThan(4);
  // A side cut aslant keeps its slant, the rest square round it.
  const cut = tidied([[0, 0], [91, 1], [89, 50], [60, 81], [1, 79]], true);
  expect(angles(cut).filter((angle) => angle === 90)).toHaveLength(3);
  // Neither a triangle nor a building already square is touched.
  const triangle: V[] = [[0, 0], [80, 10], [30, 70]];
  expect(tidied(triangle, true)).toBe(triangle);
  expect(tidied(rectangle([0, 0], [60, 30], [3, 1]), true)).toHaveLength(4);

  // A park of a few points goes round; a street keeps its corner and its straights.
  const park = tidied([[0, 0], [40, -14], [80, -5], [105, 30], [90, 65], [50, 80], [10, 62], [-10, 30]], true);
  expect(park.length).toBeGreaterThan(30);
  expect(Math.min(...angles(park))).toBeGreaterThan(165);
  const line: V[] = [[0, 0], [120, 0], [120, 110], [240, 130], [330, 180]];
  const street = tidied(line, false);
  for (const point of [line[0], line[1], line[2], line[4]]) expect(Math.min(...street.map((one) => metres(one, point)))).toBeLessThan(0.01);
  expect(smoothed([[0, 0], [100, 0], [200, 0]], false)).toHaveLength(3);

  // Tidy, it has nothing left to do, whichever it was; nor does a corner rounded on purpose go.
  for (const [points, closed] of [[square, true], [cut, true], [park, true], [street, false]] as const) expect(tidied(points, closed)).toBe(points);
  const soft = rounded(rounded([[0, 0], [100, 0], [100, 60], [0, 60]], 2, 20, true), 0, 12, true);
  expect(tidied(soft, true)).toBe(soft);
  // Spikes and points on top of each other go.
  expect(tidied([[0, 0], [50, 0], [50, 0.02], [50, 30], [50, 45], [50.2, 30], [0, 30]], true)).toHaveLength(4);
  // So does the nub where a hand starts and ends.
  expect(tidied([[0, 0], [-1, -1], [0, 158], [141, 156], [139, -2]], true)).toHaveLength(4);
});

test("corners are rounded within their sides, and stretches drawn over", () => {
  const box: V[] = [[0, 0], [100, 0], [100, 60], [0, 60]];
  const corner = cornerAt(box, 1, true)!;
  expect(corner.most).toBeCloseTo(58.8, 1);
  const soft = rounded(box, 1, 20, true);
  // It leaves one side and meets the other 20 m off, and never lies further out than it was.
  expect(soft).toContainEqual([expect.closeTo(80, 5), expect.closeTo(0, 5)]);
  expect(soft).toContainEqual([expect.closeTo(100, 5), expect.closeTo(20, 5)]);
  expect(Math.abs(ringArea(soft))).toBeCloseTo(6000 - 400 * (1 - Math.PI / 4), -1);
  // More than there's room for is as much as there is; an open line's end has nothing to round.
  expect(rounded(box, 1, 500, true).every(([x, y]) => x <= 100 && y >= -1e-9)).toBe(true);
  expect(cornerAt(box, 0, false)).toBeNull();

  // From the middle of one side to the middle of the next: the corner between them goes.
  expect(redrawn(box, 0.5, 1.5, [[50, 0], [70, 25], [100, 30]], true)).toEqual([[0, 0], [50, 0], [70, 25], [100, 30], [100, 60], [0, 60]]);
  // Drawn the other way, the same; and past the ring's start, that corner.
  expect(redrawn(box, 1.5, 0.5, [[100, 30], [70, 25], [50, 0]], true)).toEqual([[0, 0], [50, 0], [70, 25], [100, 30], [100, 60], [0, 60]]);
  expect(redrawn(box, 3.5, 0.5, [[0, 30], [20, 20], [50, 0]], true)).not.toContainEqual([0, 0]);
  expect(redrawn([[0, 0], [10, 0], [20, 0], [30, 0]], 0.5, 2.5, [[5, 0], [15, 8], [25, 0]], false)).toEqual([[0, 0], [5, 0], [15, 8], [25, 0], [30, 0]]);
});

test("shapes, guides, joined and drawn-in areas, and their sizes", () => {
  expect(rectangle([0, 0], [40, 30])).toEqual([[0, 0], [40, 0], [40, 30], [0, 30]]);
  expect(angles(rectangle([0, 0], [40, 30], [2, 1]))).toEqual([90, 90, 90, 90]);
  const ring = circle([5, 5], [5, 45]);
  expect(ring.every((point) => Math.abs(metres(point, [5, 5]) - 40) < 1e-6)).toBe(true);

  // Where the right angles at both neighbours meet: the last corner of a rectangle.
  const guides = guidesFor([[40, 30], [40, 0]], [[0, 0], [40, 0]]);
  expect(guided([1, 28.8], guides, 2)).toMatchObject({ at: [expect.closeTo(0, 5), expect.closeTo(30, 5)], lines: [expect.anything(), expect.anything()] });
  expect(guided([1, 12], guides, 2)?.lines).toHaveLength(1);
  expect(guided([25, 12], guides, 2)).toBeNull();
  expect(stepped([0, 0], [10, 1])).toEqual([expect.closeTo(10, 5), expect.closeTo(0, 5)]);

  // Two properties with a side in common, its ends not the same: one outline round both.
  const both = united([[0, 0], [10, 0], [10, 10], [0, 10]], [[10, 2], [20, 2], [20, 8], [10.1, 8]])!;
  expect(Math.abs(ringArea(both))).toBeCloseTo(160, 0);
  expect(crossesItself(both)).toBe(false);
  expect(united([[0, 0], [10, 0], [10, 10]], [[14, 0], [20, 0], [20, 8]])).toBeNull();
  expect(crossesItself([[0, 0], [10, 10], [10, 0], [0, 10]])).toBe(true);
  // Drawn in from the streets' middles, each side by its own; not where that would fold it.
  expect(inset([[0, 0], [100, 0], [100, 60], [0, 60]], [5, 5, 8, 5]).map((point) => point.map(Math.round))).toEqual([[5, 5], [95, 5], [95, 52], [5, 52]]);
  expect(inset([[0, 0], [100, 0], [100, 6], [0, 6]], [8, 8, 8, 8])).toHaveLength(4);

  expect([lengthText(8.25), lengthText(340.4), lengthText(1420), areaText(640), areaText(12_480), areaText(1_240_000)]).toEqual(["8,3 m", "340 m", "1,42 km", "640 m²", "12,5 daa", "1,2 km²"]);
  const plane = planeAt([60, 10]);
  expect(measured(rectangle([0, 0], [50, 20]).map(plane.from), true)).toBe("1 daa");
});

test("a block is found between its streets, however they meet, and a hand's line follows one", () => {
  const network = new SnapNetwork(1 / 100, 1 / 100_000);
  const street = (line: XY[], rank = 2) => network.addLine(line, "road", rank);
  // Four streets crossing without a shared point, one that only touches, a dead end in, and a footpath across.
  street([[0.1, 0.2], [0.9, 0.2]], 3);
  street([[0.1, 0.6], [0.9, 0.6]]);
  street([[0.2, 0.1], [0.2, 0.9]]);
  street([[0.7, 0.1], [0.7, 0.6]]);
  street([[0.45, 0.6], [0.45, 0.45]], 1);
  street([[0.2, 0.3], [0.7, 0.5]], 0);
  const block = network.enclosing([0.5, 0.35], 1)!;
  const flat = block.ring.map((point) => point.map((value) => Math.round(value * 100) / 100).join());
  expect(flat).toHaveLength(5);
  expect(new Set(flat)).toEqual(new Set(["0.2,0.2", "0.7,0.2", "0.7,0.6", "0.45,0.6", "0.2,0.6"]));
  // How major the street on each side is, for how far in from its middle to draw.
  expect(block.ranks[flat.indexOf("0.2,0.2")] + block.ranks[flat.indexOf("0.7,0.2")]).toBe(5);
  expect(network.enclosing([0.95, 0.95], 1)).toBeNull();
  // Only so far round.
  expect(network.enclosing([0.5, 0.35], 0.1)).toBeNull();

  // A shaky line along one street, round the corner and off into the open.
  const corner = new SnapNetwork(1 / 100, 1 / 100_000);
  corner.addLine([[0.1, 0.2], [0.7, 0.2], [0.9, 0.2]], "road", 2);
  corner.addLine([[0.7, 0.1], [0.7, 0.2], [0.7, 0.6]], "road", 2);
  const hand: XY[] = [];
  for (let x = 0.3; x < 0.7; x += 0.005) hand.push([x, 0.2 + 0.006 * Math.sin(x * 90)]);
  for (let y = 0.2; y < 0.5; y += 0.005) hand.push([0.7 + 0.006 * Math.cos(y * 80), y]);
  for (let x = 0.7; x < 0.95; x += 0.005) hand.push([x, 0.5 - (x - 0.7) * 0.3]);
  const pieces = corner.traced(hand, 0.02, lineFamilies);
  expect(pieces.map(({ along }) => along)).toEqual([true, false]);
  expect(pieces[0].points.every(([x, y]) => Math.abs(y - 0.2) < 1e-6 || Math.abs(x - 0.7) < 1e-6)).toBe(true);
  expect(pieces[0].points).toContainEqual([expect.closeTo(0.7, 6), expect.closeTo(0.2, 6)]);
  expect(squared([[0, 0], [10, 0], [10, 5]])).toBeNull();
});
