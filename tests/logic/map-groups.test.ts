import { expect, test } from "bun:test";
import { heard, telling } from "../../app/components/gl-map/changes";
import { type Group, groupsAt } from "../../app/components/map-groups";
import { drawnOf } from "../../app/components/map-projects";
import { seedProjects } from "../../scripts/seed-data";
import type { Point } from "../../app/lib/data";

/** The seeds, and copies of them spread over the country as real projects are: in towns, some beside each other, some alone. */
const towns: Point[] = [[59.91, 10.75], [59.89, 10.52], [59.96, 11.05], [60.39, 5.32], [63.43, 10.4], [58.97, 5.73], [58.85, 5.74], [69.65, 18.96], [62.47, 6.15], [62.74, 7.16], [61.12, 10.47], [59.05, 10.03], [67.28, 14.4], [61.6, 9.0]];
const projects = towns.flatMap(([lat, lng], town) =>
  Array.from({ length: 6 }, (_, i) => {
    const seed = seedProjects[(town * 6 + i) % seedProjects.length];
    const [north, east] = [lat + ((i * 7) % 5) * 0.012 - seed.center[0], lng + ((i * 3) % 7) * 0.02 - seed.center[1]];
    const moved = ([a, b]: Point): Point => [a + north, b + east];
    return { ...seed, id: `${town}-${i}`, center: moved(seed.center), geometry: seed.geometry.map(moved) };
  }),
);
const drawn = projects.map(drawnOf);
const none = { drawn, apart: () => false, step: 0.5, keepClear: null };
const idsOf = ({ members }: Group) => members.map(({ project }) => project.id);
const zooms = Array.from({ length: 16 }, (_, i) => 3 + i * 0.5);

test("zooming out only merges the map's groups, and no project is in two", () => {
  for (const zoom of zooms) {
    const groups = groupsAt(zoom, none);
    const all = groups.flatMap(idsOf);
    expect(new Set(all).size, `${zoom}`).toBe(all.length);
    for (const group of groups) expect(group.members.length).toBeGreaterThan(1);
    if (zoom < 3.5) continue;
    // Whole, inside one a step farther out.
    const out = groupsAt(zoom - 0.5, none).map((group) => new Set(idsOf(group)));
    for (const group of groups) expect(out.some((larger) => idsOf(group).every((id) => larger.has(id))), `${zoom} ${group.city ?? idsOf(group)}`).toBe(true);
  }
  expect(groupsAt(11, none)).toEqual([]);
});

test("a group named for a place holds the projects there, but for a line long enough to show, and one that's open stands on its own", () => {
  const oslo = groupsAt(8, none).find(({ city }) => city === "Oslo")!;
  expect(idsOf(oslo)).toEqual(expect.arrayContaining(["0-0", "0-5", "1-1", "2-0"]));
  expect(idsOf(oslo)).not.toContain("1-0");
  expect(groupsAt(5, none).flatMap(idsOf)).toContain("1-0");
  const open = drawn[0];
  const groups = groupsAt(8, { ...none, apart: (entry) => entry === open });
  expect(groups.flatMap(idsOf)).not.toContain("0-0");
  expect(idsOf(groups.find(({ city }) => city === "Oslo")!)).toHaveLength(oslo.members.length - 1);
});

test("a list told as it changes is heard as it is", () => {
  const [a, b, c, d] = ["a", "b", "c", "d"].map((is) => ({ is }));
  const tell = telling<{ is: string }>();
  let list: { is: string }[] = [];
  for (const [next, fresh] of [[[a, b, c], 3], [[a, b, c], null], [[c, a, d], 1], [[c, a], 0], [[], 0], [[], null], [[b], 1]] as const) {
    const changes = tell(next);
    expect(changes && changes.fresh.length).toBe(fresh);
    if (changes) list = heard(list, structuredClone(changes));
    expect(list.map(({ is }) => is)).toEqual(next.map(({ is }) => is));
  }
});
