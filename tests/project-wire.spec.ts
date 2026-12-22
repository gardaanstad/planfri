import { expect } from "@playwright/test";
import { test } from "./support";
import { formatBudget, type ListProject, type Point } from "../app/lib/data";
import { osloDay } from "../app/lib/consultations";
import { listProject } from "../app/lib/list-project";
import { byPlaceName, places, placesAt } from "../app/lib/places";
import { decodeList, decodePoints, encodeList, encodePoints } from "../app/lib/project-wire";
import { seedProjects } from "../scripts/seed-data";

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

test("the list is read by its hash for good, and as it was by a page from before", async ({ request }) => {
  const home = await (await request.get("/")).text();
  const url = home.match(/\/api\/projects\?v=[\w.-]+/)![0];
  const now = await request.get(url);
  expect(now.headers()["cache-control"]).toContain("immutable");
  expect(now.headers()["content-encoding"]).toBe("br");
  const projects = decodeList(await now.json());
  expect(projects.map(({ id }) => id)).toContain("fornebubanen");
  // Asked for as it was before there were columns: the projects themselves.
  const before = await request.get(url.replace(/\.2$/, ""));
  expect(before.headers()["cache-control"]).toContain("immutable");
  expect(await before.json()).toEqual(projects);
  // Another hash is answered now, and not kept.
  expect((await request.get("/api/projects?v=gone.2")).headers()["cache-control"]).toBe("no-store");
});

test("the page asks for the list once, from its head, by a fetch and not a preload", async ({ page }) => {
  // Safari reads a file again that a preload is still bringing.
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/projects?v=")) asked.push(request.resourceType());
  });
  await page.goto("/");
  await expect(page.locator("[data-card-id]").first()).toBeVisible();
  expect(asked).toEqual(["fetch"]);
  await expect(page.locator('link[rel="preload"][as="fetch"][href^="/"]')).toHaveCount(0);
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
