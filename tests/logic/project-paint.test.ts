import { expect, test } from "bun:test";
import { type Category, type ListProject, type Project, type Status, statuses } from "../../app/lib/data";
import { projectsInYear } from "../../app/lib/time-travel";
import { drawnOf, hiddenDot, hiddenShape, type ShapeState, Tier } from "../../app/components/map-projects";
import { sizeAt } from "../../app/components/gl-map/sizes";
import { isAlongExisting, lineOf } from "../../app/components/native-shapes";
import { type Ink, rgbaOf, strokesOf } from "../../app/components/project-paint";
import { phased } from "../fixtures";

const ink: Ink = {
  ground: [1, 1, 1, 1],
  accent: [0, 0, 0, 1],
  road: [0.99, 0.99, 0.99, 1],
  rail: { rail: [0.4, 0.4, 0.4, 1], metro: [0.5, 0.5, 0.5, 1], tram: [0.6, 0.6, 0.6, 1] },
};
const now = new Date().getFullYear();
const line = (id: string, category: Category, status: Status, year: number): Project => ({
  id,
  title: id,
  district: "",
  city: "Oslo",
  categories: ["Samferdsel", category],
  image: "",
  description: "",
  center: [59.92, 10.75],
  geometry: [[59.9, 10.7], [59.95, 10.8]],
  geometryType: "line",
  updated: "2026-01-01",
  comments: 0,
  developer: "",
  updates: [],
  ...phased({ status, year: `${year}`, phaseDates: { construction: `${Math.min(year - 2, now - 1)}` }, skippedPhases: ["proposed", "planned"] }),
});
const allOf = (project: ListProject, shape: Partial<ShapeState> = {}) =>
  strokesOf({ drawn: drawnOf(project), shape: { ...hiddenShape, tier: Tier.Base, ...shape }, dot: hiddenDot, appear: 1 }, ink);
/** Closer in, as what it is. */
const drawsOf = (project: ListProject, shape: Partial<ShapeState> = {}) =>
  allOf(project, shape).filter(({ layer }) => !layer.endsWith("-far"));
const layersOf = (project: ListProject, shape: Partial<ShapeState> = {}) => drawsOf(project, shape).map(({ layer }) => layer);

test("a finished road is the map's own, and all that's the project's is its outline, hollow", () => {
  const strokes = drawsOf(line("new", "Vei", "completed", now - 1));
  expect(strokes.map(({ layer }) => layer)).toEqual(["p-decided-outline"]);
  const [{ draw }] = strokes;
  expect(draw.color).toEqual(rgbaOf(statuses.completed.color));
  for (const zoom of [9, 12, 15, 17]) expect(sizeAt(draw.inner!, zoom)).toBeLessThan(sizeAt(draw.width, zoom));
  // Long done, nothing marks it till it's open, pointed at or focused.
  expect(layersOf(line("old", "Vei", "completed", now - 6))).toEqual([]);
  expect(layersOf(line("old", "Jernbane", "completed", now - 6))).toEqual([]);
  expect(layersOf(line("old", "Vei", "completed", now - 6), { focused: true })).toEqual(["p-decided-lit", "p-decided-outline"]);
  expect(layersOf(line("new", "Vei", "completed", now))).toEqual(["p-decided-outline"]);
  // Open or under the pointer, it fills with its status.
  expect(layersOf(line("old", "Vei", "completed", now - 6), { tier: Tier.Top, emphasized: true })).toEqual(["p-up-lit", "p-up-outline"]);
});

test("far out every line is one stretch of its colour, and what it is comes as that goes", () => {
  for (const [category, status] of [["Vei", "construction"], ["Jernbane", "construction"], ["Vei", "completed"], ["Jernbane", "proposed"]] as const) {
    const all = allOf(line("somewhere", category, status, now + (status === "completed" ? 0 : 3)));
    const far = all.filter(({ layer }) => layer.endsWith("-far"));
    expect(far).toHaveLength(1);
    expect(far[0].draw.color).toEqual(rgbaOf(statuses[status].color));
    for (const { layer, draw } of all) if (layer !== far[0].layer) expect(draw.since).toBeDefined();
  }
  // Long done, it's the map's own from far off too.
  expect(allOf(line("old", "Vei", "completed", now - 6))).toEqual([]);
});

test("a street done up is outlined, a new road is drawn whole in its status's colour", () => {
  expect(layersOf(line("Sars' gate, sykkeltilrettelegging", "Sykkel og gange", "planned", now + 3))).toEqual(["p-decided-ground", "p-decided-outline"]);
  const road = drawsOf(line("E39 Rogfast", "Vei", "construction", now + 5));
  expect(road.map(({ layer }) => layer)).toEqual(["p-decided-casing", "p-decided-line"]);
  expect(road[1].draw.color).toEqual(rgbaOf(statuses.construction.color));
  expect(road[1].draw.inner).toBeUndefined();
});

test("track being laid shows how far it's come, new track planned is a line, and a proposal a broken one", () => {
  const laid = drawsOf(line("Fornebubanen", "Jernbane", "construction", now + 3));
  expect(laid.map(({ layer }) => layer)).toEqual(["p-decided-ground", "p-decided-track", "p-decided-outline"]);
  // Its ink is the map's, whatever its status.
  expect(laid[1].draw.color).toEqual(ink.rail.rail);
  expect(laid[1].draw.dashes).toBeDefined();
  const planned = drawsOf(line("Dobbeltspor Stokke – Sandefjord", "Jernbane", "planned", now + 6));
  expect(planned.map(({ layer }) => layer)).toEqual(["p-decided-casing", "p-decided-line"]);
  expect(planned[1].draw.dashes).toBeUndefined();
  const proposal = drawsOf(line("Ringeriksbanen", "Jernbane", "proposed", now + 9));
  expect(proposal.map(({ layer }) => layer)).toEqual(["p-proposed-line"]);
  expect(proposal[0].draw.dashes).toBeDefined();
  expect(sizeAt(proposal[0].draw.width, 13)).toBeLessThan(sizeAt(planned[1].draw.width, 13));
});

test("in a year to come, what the map can't have yet is drawn as the map draws it", () => {
  const [road, rail] = projectsInYear([line("road", "Vei", "construction", now + 2), line("rail", "Jernbane", "construction", now + 2)], now + 8, now);
  expect(layersOf(road)).toEqual(["p-decided-ground", "p-decided-outline"]);
  expect(layersOf(rail)).toEqual(["p-decided-ground", "p-decided-track", "p-decided-outline"]);
  expect(drawsOf(rail)[1].draw.dashes).toBeUndefined();
});

test("an area is tinted, the more the nearer it is, and firms up as it's open", () => {
  const area = (status: Status): Project => ({ ...line(status, "Vei", status, now + 3), geometryType: "area", geometry: [[59.9, 10.7], [59.95, 10.7], [59.95, 10.8]] });
  const fill = (status: Status, shape?: Partial<ShapeState>) => drawsOf(area(status), shape).find(({ layer }) => layer.endsWith("-fill"))!.draw;
  expect(fill("proposed").opacity).toBeLessThan(fill("planned").opacity);
  expect(fill("planned").opacity).toBeLessThan(fill("construction").opacity);
  expect(fill("planned", { tier: Tier.Top, emphasized: true }).opacity).toBeGreaterThan(fill("planned").opacity);
});

test("a line is of what its title and categories say, and as wide as the map's own", () => {
  const of = (title: string, ...categories: Category[]) => lineOf({ title, categories });
  expect(of("E6 Kvithammar – Åsen", "Samferdsel", "Vei")).toEqual({ is: "road", of: "main" });
  expect(of("Rv. 4 Roa–Gran", "Samferdsel", "Vei")).toEqual({ is: "road", of: "primary" });
  expect(of("Sars' gate, sykkelfelt", "Samferdsel", "Sykkel og gange")).toEqual({ is: "road", of: "minor" });
  expect(of("Fornebubanen", "Samferdsel", "T-bane")).toEqual({ is: "rail", mode: "metro" });
  expect(of("Ny 420 kV-linje", "Strømnett")).toEqual({ is: "other" });
  const wide = (project: ListProject) => sizeAt(drawsOf(project).at(-1)!.draw.width, 13);
  expect(wide(line("E18 forbi byen", "Vei", "planned", now + 4))).toBeGreaterThan(wide(line("Dobbeltspor forbi byen", "Jernbane", "planned", now + 4)));
});

test("what runs along something there is told by its kind and title", () => {
  const along = (title: string, category: Category, status: Status = "planned") => isAlongExisting({ title, status, categories: ["Samferdsel", category] });
  expect(along("Uelands gate", "Sykkel og gange")).toBe(true);
  expect(along("Pilestredet, fornying av trikkeinfrastrukturen", "Sporvei")).toBe(true);
  expect(along("Vogts gate–Toftes gate", "Sporvei")).toBe(true);
  expect(along("E16 Lærdalstunnelen, oppgradering", "Vei")).toBe(true);
  expect(along("Ring 1 Hammersborgtunnelen", "Vei")).toBe(true);
  expect(along("Follobanen", "Jernbane", "completed")).toBe(true);
  expect(along("E18 Lysaker – Ramstadsletta", "Vei")).toBe(false);
  expect(along("Trikk til Bjerke", "Sporvei")).toBe(false);
  expect(along("Fv. 319 Svelvikveien Eik – Tørkop", "Vei")).toBe(false);
  expect(along("E6 Enebakkveien", "Vei")).toBe(false);
});
