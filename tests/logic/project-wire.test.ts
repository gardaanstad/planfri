import { expect, test } from "bun:test";
import { formatBudget, type ListProject, type Point } from "../../app/lib/data";
import { osloDay } from "../../app/lib/consultations";
import { listProject } from "../../app/lib/list-project";
import { byPlaceName, places, placesAt } from "../../app/lib/places";
import { decodeList, decodePoints, encodeList, encodePoints, keepHeld, lacks, type WireList, withChanges, wholeOf, withRest } from "../../app/lib/project-wire";
import { listInParts, roughShape } from "../../app/lib/server/list-parts";
import { inOrder, programmeRows } from "../../app/lib/project-order";
import { withRecord } from "../../app/lib/list-project";
import { defaultSort } from "../../app/lib/explore-state";
import { seedProjects } from "../../scripts/seed-data";

// What the page reads before it hydrates, and writes by hand while it does.

/** As the server's snapshot rounds them (project-snapshot.ts). */
const rounded = ([lat, lng]: Point): Point => [Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6];
const list = seedProjects.map((project, i) => listProject({ ...project, center: rounded(project.center), geometry: project.geometry.map(rounded) }, `rev${i}`));
/** As it comes over the line. */
const sent = (projects: ListProject[]) => decodeList(JSON.parse(JSON.stringify(encodeList(projects))));

test("the list of projects comes out of its columns as it went in, its keys in the same order each time", () => {
  const read = sent(list);
  expect(read).toEqual(JSON.parse(JSON.stringify(list)));
  // The provider compares projects as JSON.
  expect(JSON.stringify(sent([...list].reverse()).reverse())).toBe(JSON.stringify(read));
  expect(JSON.stringify(sent(read))).toBe(JSON.stringify(read));
  expect(sent([])).toEqual([]);
  // Where each lies goes with it, worked out by the server.
  const table = JSON.parse(JSON.stringify(encodeList(list))) as [string[], number[][], number[], string[][]];
  const at = table[3][table[0].indexOf("in")];
  expect(at).toHaveLength(list.length);
  for (const [i, project] of list.entries()) expect(at[i].split("|")[1]).toBe(placesAt(project.center).at(-1) ?? "");
});

test("a project that lacks a key, has a null or an empty list, or a list of odd records keeps them", () => {
  const [first, second] = list;
  const odd = [
    { ...first, extra: null, updates: [] },
    { ...second, updates: [{ id: "a", title: "A" }, {}, { title: "B", nested: { by: ["x"] } }], none: undefined },
    // Not a place: it goes as it is.
    { ...first, center: [NaN, 10] as Point },
  ] as unknown as ListProject[];
  expect(sent(odd)).toEqual(JSON.parse(JSON.stringify(odd)));
});

test("points come back to the millionth of a degree, however sharp the line turns", () => {
  const lines: Point[][] = [
    [],
    [[59.9, 10.7]],
    [[59.913869, 10.752245], [59.9, 10.7], [59.91, 10.71], [59.92, 10.72]],
    [[-90, 180], [90, -180], [-90, 180], [90, -180], [-90, 180]],
  ];
  for (const line of lines) expect(decodePoints(encodePoints(line)!)).toEqual(line);
  expect(encodePoints([[NaN, 0]])).toBeUndefined();
});

test("budgets, days and places are written and ordered as the browser's own formats would", () => {
  const format = (value: number, digits: number) => new Intl.NumberFormat("nb-NO", { maximumFractionDigits: digits }).format(value);
  for (const kroner of [0, 999, 1000, 350_000, 999_999, 1_250_000, 9_950_000, 9_949_999, 85_500_000, 999_500_000, 1_150_000_000, 4_235_000_000, 99_950_000_000, 1_234_567_000_000]) {
    const exact = kroner >= 1e9 ? `${format(kroner / 1e9, 3)} mrd.` : kroner >= 1e6 ? `${format(kroner / 1e6, 3)} mill.` : format(kroner, 0);
    expect(formatBudget(kroner, true)).toBe(exact);
    const short = kroner >= 1e9 ? `${format(kroner / 1e9, kroner < 1e11 ? 1 : 0)} mrd.` : kroner >= 1e6 ? `${format(kroner / 1e6, kroner < 1e7 ? 1 : 0)} mill.` : format(kroner, 0);
    expect(formatBudget(kroner)).toBe(`${short} kr`);
  }
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Oslo", year: "numeric", month: "2-digit", day: "2-digit" });
  // Every half hour round both changes of the clock, and a night between years.
  for (const from of ["2026-03-28T12:00Z", "2026-10-24T12:00Z", "2026-12-31T12:00Z", "2027-06-30T12:00Z"])
    for (let step = 0; step < 96; step++) {
      const time = Date.parse(from) + step * 1_800_000;
      expect(osloDay(time)).toBe(day.format(time));
    }
  const names = places.map(({ name }) => name);
  expect([...names].sort(byPlaceName)).toEqual([...names].sort((a, b) => a.localeCompare(b, "nb")));
});

/** A line that winds, a point each 80 m or so, with updates, a gallery and sources: what the list's rest is for. */
const winding: Point[] = Array.from({ length: 200 }, (_, i) => rounded([59.9 + i * 0.0006 + Math.sin(i / 9) * 0.002, 10.7 + Math.cos(i / 7) * 0.004]));
const long = {
  ...seedProjects[0],
  id: "long",
  created: "2026-01-01",
  geometryType: "line" as const,
  geometry: winding,
  center: rounded(seedProjects[0].center),
  images: [{ src: "/images/a.jpg", alt: "A" }],
  updates: [1, 2, 3, 4].map((day) => ({ id: `u${day}`, title: `Nytt ${day}`, date: `2026-05-0${day}`, body: "Mer." })),
};
const whole = [listProject(long, "long1"), ...list];
const over = (wire: WireList) => decodeList(JSON.parse(JSON.stringify(wire)));

test("the list in two parts is the list whole once both are in, and opens in the same order", () => {
  const { first, rest } = listInParts(whole);
  const opened = over(first);
  const [line] = opened;
  expect(line.partial).toBe(true);
  expect(line.center).toEqual(long.center);
  expect(line.geometry.length).toBeLessThan(winding.length / 2);
  expect(line.images).toBeUndefined();
  expect(line.updates.map(({ id }) => id)).toEqual(["u3", "u4"]);
  // The rows stand as they will.
  const rows = (projects: ListProject[]) => {
    const { rowOf, sectionLists } = programmeRows(projects);
    return inOrder(projects.map(rowOf), defaultSort, {}, sectionLists).map(({ id }) => id);
  };
  expect(rows(opened)).toEqual(rows(whole));
  expect(withRest(opened, over(rest))).toEqual(JSON.parse(JSON.stringify(whole)));
  expect(wholeOf(opened, sent(whole))).toEqual(JSON.parse(JSON.stringify(whole)));
});

test("a rough shape keeps its ends, and strays no further than it may", () => {
  const rough = roughShape(winding, 30);
  expect([rough[0], rough.at(-1)]).toEqual([winding[0], winding.at(-1)!]);
  const metres = ([lat, lng]: Point): Point => [lat * 111_320, lng * 111_320 * Math.cos((59.9 * Math.PI) / 180)];
  const off = (point: Point) => {
    const [y, x] = metres(point);
    return Math.min(...rough.slice(1).map((to, i) => {
      const [[ay, ax], [by, bx]] = [metres(rough[i]), metres(to)];
      const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
      return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
    }));
  };
  expect(Math.max(...winding.map(off))).toBeLessThan(30.5);
});

test("a project held whole stays, whatever part of it comes, and is saved with its own shape", () => {
  const { first } = listInParts(whole);
  const held = [whole[0]];
  const next = keepHeld(held, over(first));
  expect(next[0]).toBe(whole[0]);
  expect(keepHeld(next, over(first))).toBe(next);
  // One held in part gives way.
  expect(keepHeld(over(first), whole)[0]).toBe(whole[0]);
  // Edited before the rest is in, the record's shape is what's edited.
  const record = withRecord(over(first)[0], long);
  expect(record.geometry).toBe(winding);
  expect(record.images).toEqual(long.images);
  expect(record.updates).toEqual(long.updates);
  expect("partial" in record).toBe(false);
});

test("what's changed is laid into the list held, the rest of it as it was", () => {
  const [a, b, c] = list;
  const changed = { ...b, title: "Nytt navn", rev: "ny" };
  const next = withChanges([a, b, c], { projects: encodeList([changed]) });
  expect(next.map(({ title }) => title)).toEqual([a.title, "Nytt navn", c.title]);
  expect([next[0], next[2]]).toEqual([a, c]);
  expect(next[0]).toBe(a);
  // One gone, one new, by the order they're in.
  expect(withChanges([a, b], { projects: encodeList([c]), order: [c.id, a.id] }).map(({ id }) => id)).toEqual([c.id, a.id]);
  expect(lacks([a], { projects: encodeList([]), order: [a.id, b.id] })).toBe(true);
  expect(lacks([a], { projects: encodeList([b]), order: [a.id, b.id] })).toBe(false);
});
