import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type TransitFile, transitFiles, type TransitHistory } from "../../app/lib/transit";
import { farOf, type HistoryTable, historyOf } from "../../app/lib/transit-history";
import { unpackFeatures } from "../../app/lib/transit-pack";

const root = join(import.meta.dir, "..", "..");
const served = (file: TransitFile) => JSON.parse(readFileSync(join(root, "public", transitFiles[file]), "utf8"));
const table = JSON.parse(readFileSync(join(root, "assets/transit-history.json"), "utf8")) as HistoryTable;

/** A corridor east along a parallel, a point every hundredth of a degree. */
const corridor = (id: number, points: [number, number][]) => ({ id, properties: { k: "e", m: "rail" }, geometry: { type: "LineString", coordinates: points } });
const station = (id: number, name: string, at: [number, number]) => ({ id, properties: { k: "s", m: "rail", name }, geometry: { type: "Point", coordinates: at } });
const east = (from: number, to: number, lat: number) => Array.from({ length: Math.round((to - from) * 100) + 1 }, (_, i): [number, number] => [Math.round((from + i / 100) * 100) / 100, lat]);

test("a section is walked from station to station, onto the stretches between them", () => {
  // Vest – Midt – Øst on one corridor, and a loop round Midt on another.
  const main = corridor(1, east(10, 10.4, 60));
  const loop = corridor(2, [[10, 60], [10.2, 60.1], [10.4, 60]]);
  const stations = [station(3, "Vest", [10, 60]), station(4, "Midt", [10.2, 60]), station(5, "Øst", [10.4, 60])];
  const { history, unwalked } = historyOf([main, loop], stations, {
    opened: [
      { mode: "rail", line: "Vestbanen", stations: ["Vest", "Midt"], opened: 1880 },
      // The last quarter is older than the tunnel before it.
      { mode: "rail", line: "Østtunnelen", stations: ["Midt", "Øst"], opened: 1960, parts: [{ line: "Østbanen", opened: 1890, from: [60, 10.351], to: [60, 10.4] }] },
      { mode: "rail", line: "Nordbanen", stations: ["Vest", "Nord"], opened: 1900 },
    ],
    others: [
      { line: "Sidebanen", opened: 1895, closed: 1970, path: [[60, 10], [60.1, 10]] },
      { line: "Malmbanen", opened: 1902, closed: null, path: [[60, 10], [60, 10.1]] },
      { mode: "tram", line: "Byens trikk", opened: 1899, closed: 1960, path: [[60, 10], [60, 10.01]] },
    ],
  });
  expect(unwalked).toMatchObject([{ line: "Nordbanen", why: "Nord isn't on the network" }]);
  const [vest, tunnel, øst] = ["Vestbanen", "Østtunnelen", "Østbanen"].map((line) => history.lines.indexOf(line));
  expect(history.opened).toEqual([
    [1, 0, 20, 1880, vest],
    [1, 20, 35, 1960, tunnel],
    [1, 35, 40, 1890, øst],
  ]);
  // A station is as old as the first track to it.
  expect(history.stations).toEqual({ 3: 1880, 4: 1880, 5: 1890 });
  expect(history.openings.map(([year, line]) => [year, history.lines[line]])).toEqual([
    [1880, "Vestbanen"],
    [1890, "Østbanen"],
    [1960, "Østtunnelen"],
  ]);
  expect(history.others).toEqual([
    [1895, 1970, [1_000_000, 6_000_000, 0, 10_000], "Sidebanen", 11.1, "rail"],
    [1902, 0, [1_000_000, 6_000_000, 10_000, 0], "Malmbanen", 5.6, "rail"],
    [1899, 1960, [1_000_000, 6_000_000, 1000, 0], "Byens trikk", 0.6, "tram"],
  ]);
  // Far out there are railways only.
  expect(farOf([], history).map(([opened]) => opened)).toEqual([1895, 1902]);
});

test("the table's sections all lie on the network as built, and the file is made from them", () => {
  const { history, unwalked } = historyOf(unpackFeatures(served("edges")).features, unpackFeatures(served("marks")).features, table);
  expect(unwalked).toEqual([]);
  expect(served("history"), "public/transit is stale: `bun scripts/transit.ts --split`").toEqual(JSON.parse(JSON.stringify(history)));
  const yearsOf = (line: string) => (history as TransitHistory).openings.filter(([, of]) => history.lines[of] === line).map(([year]) => year);
  expect(yearsOf("Hovedbanen")).toEqual([1854]);
  expect(yearsOf("Bergensbanen")).toContain(1909);
  // Nothing opened before the first, nor closed before it opened.
  expect(Math.min(...history.openings.map(([year]) => year))).toBe(1854);
  for (const [opened, closed] of history.others) if (closed) expect(closed).toBeGreaterThan(opened);
});
