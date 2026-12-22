import { afterAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { placeAt, rounded, wayOf, wholeCorridors } from "../../app/components/gl-map/transit/whole";
import { type Corridor, type Joints, readCorridors } from "../../app/lib/transit-network";

const fetched = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = fetched;
});

/** One of a corridor's parts, along points on the world. */
const part = (id: number, section: number, points: number[], strands: string[], joints: Joints | null = null): Corridor => ({
  id,
  mode: "metro",
  shift: 0,
  strands: strands.map((color, i) => ({ at: i - (strands.length - 1) / 2, color, lines: [color] })),
  points,
  box: [0, 0, 0, 0],
  badge: null,
  trips: 0,
  section,
  joints,
});

test("a corridor is drawn whole, each strand coming in from where its junction has it in one curve", () => {
  // Two parts of one, 100 pixels of zoom 0's millionth on end, and another's.
  const joints: Joints = { reach: 350, ends: [{ shift: -0.5, reach: 100, moved: [-1, 1] }, { shift: 0, reach: 0, moved: [] }] };
  const u = 1e-3;
  const parts = [part(1, 7, [130, 74, 130 + u, 74], ["#a", "#b"], joints), part(2, 7, [130 + u, 74, 130 + 9 * u, 74], ["#a", "#b"]), part(3, 8, [131, 74, 131 + u, 74], ["#a"])];
  const before = parts[0].points.length;
  const [whole, other, ...rest] = wholeCorridors(parts);
  expect(rest).toHaveLength(0);
  expect(whole.id).toBe(1);
  expect(other.places).toEqual([0]);
  // What it was given stays as it was.
  expect(parts[0].points).toHaveLength(before);
  const [a, b] = whole.places.map((place) => place as { at: Float32Array; lean: Float32Array });
  // Swapped over at the start (a strand and a half to its left, and one to its right), in their slots at the end.
  expect([a.at[0], b.at[0]]).toEqual([-2, 1]);
  expect([a.at.at(-1), b.at.at(-1)]).toEqual([-0.5, 0.5]);
  // All the way in small steps, none of them a jump.
  for (let i = 1; i < a.at.length; i++) expect(Math.abs(a.at[i] - a.at[i - 1])).toBeLessThan(0.2);
  expect(a.lean[0]).toBe(0);
  expect(Math.max(...a.lean)).toBeGreaterThan(0);
});

test("a corner is rounded, near where it was, and points a hair apart are one", () => {
  const corner = [0, 0, 10, 0, 10, 10];
  const curve = rounded(corner, 0.5);
  expect(curve.slice(0, 2)).toEqual([0, 0]);
  expect(curve.slice(-2)).toEqual([10, 10]);
  expect(curve.length).toBeGreaterThan(12);
  const nearest = Math.min(...Array.from({ length: curve.length / 2 }, (_, i) => Math.hypot(curve[i * 2] - 10, curve[i * 2 + 1])));
  expect(nearest).toBeGreaterThan(0.1);
  expect(nearest).toBeLessThanOrEqual(0.51);
  // The last stays, to the digit: others join it there.
  const way = wayOf([0, 0, 1, 0, 1 + 1e-9, 0, 2, 0, 2 + 1e-9, 0]);
  expect([...way.points]).toEqual([0, 0, 1, 0, 2 + 1e-9, 0]);
  expect(placeAt({ reach: 100, ends: [{ shift: 1, reach: 0, moved: [] }, { shift: 0, reach: 0, moved: [] }] }, 0, 0, 1000)).toBe(1);
});

test("on the map as it's built, every line comes out of a junction where it went in", async () => {
  globalThis.fetch = (async (file: string) => new Response(readFileSync(`public${file}`))) as unknown as typeof fetch;
  const nodes = new Map<string, { way: number[]; strands: { color: string; lines: string[]; at: number[] }[] }[]>();
  for (const { mode, way, places, strands } of wholeCorridors(await readCorridors())) {
    if (mode === "ferry") continue;
    const last = way.along.length - 1;
    for (const end of [0, 1] as const) {
      const [i, next] = end ? [last, last - 1] : [0, 1];
      const [x, y] = [way.points[i * 2], way.points[i * 2 + 1]];
      const [dx, dy] = [way.points[next * 2] - x, way.points[next * 2 + 1] - y];
      const length = Math.hypot(dx, dy);
      const own = [dx / length, dy / length];
      // Its right, along its points.
      const [sx, sy] = (way.sets[end] ?? own).map((step) => (end ? -step : step));
      const lies = strands.map(({ color, lines }, strand) => {
        const place = places[strand];
        const at = typeof place === "number" ? place : place.at[i];
        return { color, lines, at: [-sy * at, sx * at] };
      });
      const key = `${mode} ${x} ${y}`;
      nodes.set(key, [...(nodes.get(key) ?? []), { way: own, strands: lies }]);
    }
  }
  let through = 0;
  for (const list of nodes.values())
    list.forEach((one, i) => {
      for (const other of list.slice(i + 1)) {
        // On from one into the other, not back.
        if (one.way[0] * other.way[0] + one.way[1] * other.way[1] > -0.6) continue;
        for (const { color, lines, at } of one.strands) {
          const same = other.strands.find((strand) => strand.color === color && strand.lines.some((line) => lines.includes(line)));
          if (!same) continue;
          through++;
          expect(Math.hypot(at[0] - same.at[0], at[1] - same.at[1])).toBeLessThan(0.1);
        }
      }
    });
  expect(through).toBeGreaterThan(100);
});
