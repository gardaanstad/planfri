/**
 * Cross-sections as research: the format agents write them in, and today's
 * street with Statens vegvesen's widths (scripts/research.ts,
 * `app/lib/research-sections.ts`).
 */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { osmLanes } from "../../app/lib/osm-lanes";
import { changedFields, toDraft } from "../../app/lib/project-draft";
import { readRawInput } from "../../app/lib/raw-input";
import { formatResearch, projectResearch } from "../../app/lib/research-json";
import { readSections, readStrip, writeSections, writeStrip } from "../../app/lib/research-sections";
import { type CrossSection, type Lane, cleanSection, deckSummary, laneKinds, laneSummary } from "../../app/lib/street";
import { cutAcross } from "../../app/lib/street-cut";
import { streetLine } from "../../app/lib/street-geometry";
import { worldOf } from "../../app/lib/street-line";
import { withMeasures } from "../../app/lib/street-measured";
import { seedProjects } from "../../scripts/seed-data";

const street: CrossSection = {
  id: "x-0000000a",
  name: "Ved parken",
  at: [59.9, 10.75],
  bearing: 90,
  before: [{ kind: "walk", width: 2.3 }, { kind: "car", width: 4.05, about: true, dir: "both" }],
  osm: "2026-12-22",
  nvdb: true,
  after: [
    { kind: "walk", width: 3.5 },
    { kind: "cycleway", width: 3, dir: "both", shared: true },
    { kind: "green", width: 2, trees: true },
    { kind: "car", width: 3.25, dir: "backward", rails: true },
    { kind: "median", width: 1, about: true, barrier: true },
    { kind: "platform", width: 3 },
  ],
  source: "https://example.test/plan.pdf#page=4",
};

const tunnel: CrossSection = {
  id: "x-0000000b",
  at: [59.91, 10.76],
  bearing: 12.5,
  from: [59.905, 10.755],
  afterDecks: [
    { id: "d-0000000c", form: "bore", name: "Fjelltunnelen", level: 42, about: true, offset: -4.5, tubes: [[{ kind: "car", width: 3.5, dir: "backward" }], [{ kind: "car", width: 3.5, dir: "forward" }]] },
    { id: "d-0000000d", form: "box", level: 8, tubes: [[{ kind: "tram", width: 3.3, dir: "both" }]] },
  ],
};

test("a section's strips are short text, and read back as they were", () => {
  expect(street.after!.map(writeStrip)).toEqual(["walk 3.5", "cycleway 3 both shared", "green 2 trees", "car 3.25 backward rails", "median ~1 barrier", "platform 3"]);
  for (const lane of street.after!) expect(readStrip(writeStrip(lane))).toEqual(lane);
  expect(readStrip("car 3,25m forward")).toEqual({ kind: "car", width: 3.25, dir: "forward" });
  // What a strip can't be or have is said, never lost.
  for (const wrong of ["road 3", "car", "car wide", "car 3 north", "walk 2 forward", "median 2 trees", "car 3 forward shared"]) expect(readStrip(wrong), wrong).toHaveProperty("error");

  // Written and read back, nothing changes, on the ground or under it.
  const sections = [street, tunnel].map(cleanSection);
  const said: string[] = [];
  expect(readSections(JSON.parse(JSON.stringify(writeSections(sections))), sections, (what) => said.push(what)).map(cleanSection)).toEqual(sections);
  expect(readSections(JSON.parse(JSON.stringify(writeSections(sections))), [], (what) => said.push(what)).map(cleanSection)).toEqual(sections);
  expect(said).toEqual([]);
});

test("research adds sections and corrects those it names, and takes none away", () => {
  const said: string[] = [];
  const read = (value: unknown) => readSections(value, [street, tunnel], (what) => said.push(what));
  const [first, second, third] = read([
    { id: street.id, after: ["walk 4", "car ~3 both"] },
    { name: "Ved torget", at: [59.92, 10.77], bearing: 0, before: ["plaza 12"], source: "https://example.test/" },
  ]);
  // Only what it says of one is changed; the one it leaves out stands.
  expect(first).toMatchObject({ name: "Ved parken", bearing: 90, before: street.before, osm: "2026-12-22", after: [{ kind: "walk", width: 4 }, { kind: "car", width: 3, about: true }] });
  expect(second).toEqual(tunnel);
  expect(third).toMatchObject({ name: "Ved torget", at: [59.92, 10.77], before: [{ kind: "plaza", width: 12 }] });
  expect(third.id).toMatch(/^x-/);
  // Today's written by hand is no longer the map's, nor its widths Statens vegvesen's.
  expect(read([{ id: street.id, before: ["walk 2"] }])[0]).toMatchObject({ osm: undefined, nvdb: undefined });
  // A side is taken away only when it's said to be none: what was planned is built.
  const built = cleanSection(read([{ id: street.id, before: ["walk 4", "car ~3 both"], after: null }])[0]);
  expect(built).not.toHaveProperty("after");
  expect(built.before).toHaveLength(2);
  const moved = cleanSection(read([{ id: street.id, before: null }])[0]);
  for (const key of ["before", "osm", "nvdb"]) expect(moved).not.toHaveProperty(key);
  expect(moved.after).toEqual(street.after);
  expect(said).toEqual([]);

  // A depth no one has said is drawn as such ones usually lie, and not told.
  const [, , deep] = read([{ after: { levels: [{ form: "bore", tubes: [["car 3.5 both"]] }] } }]);
  expect(deep.afterDecks![0]).toMatchObject({ level: 18, about: true });
  expect(deckSummary(deep.afterDecks![0])).toBe("Fjelltunnel · 1 kjørefelt");

  // Places and today's street are the script's to look up; until then they're left, and said.
  const [, , unmade] = read([{ name: "Nord", at: "0.35 km", toward: "north", before: "osm", after: ["walk 2"] }]);
  expect(unmade.at).toBeUndefined();
  expect(unmade.before).toBeUndefined();
  expect(said.filter((what) => what.includes("kjør research-skriptets check"))).toHaveLength(2);
});

test("a project's sections go through its research unchanged, and fill the editor", () => {
  const project = { ...seedProjects[0], crossSections: [street, tunnel].map(cleanSection) };
  const research = projectResearch(project);
  const draft = toDraft(project);
  const same = readRawInput(formatResearch(research), draft);
  if ("error" in same) throw new Error(same.error);
  expect(changedFields({ ...draft, ...same.patch }, project)).toEqual([]);
  // Each on lines of its own, its strips on one.
  expect(formatResearch(research)).toContain('      "after": ["walk 3.5","cycleway 3 both shared"');

  const read = readRawInput(JSON.stringify({ planfri: 2, crossSections: [{ id: street.id, name: "Ved elva" }] }), draft);
  if ("error" in read) throw new Error(read.error);
  expect(read.filled).toEqual(["crossSections"]);
  expect(read.patch.crossSections?.map(({ name }) => name)).toEqual(["Ved elva", undefined]);
});

test("the research skill lists every kind of strip", () => {
  const skill = readFileSync(".agents/skills/research/cross-sections.md", "utf8");
  const table = skill.slice(skill.indexOf("| Kind | Is |"), skill.indexOf("Tunnels, lids and bridges are levels"));
  const listed = [...table.matchAll(/^\| ((?:`\w+`(?:, )?)+) \|/gm)].flatMap(([, cell]) => [...cell.matchAll(/\w+/g)].map(String));
  expect(listed.sort()).toEqual([...laneKinds].sort());
});

const strips = (lanes: readonly Lane[]) => lanes.map(writeStrip);

const about = (lane: Lane): Lane => ({ ...lane, about: true });

test("today's street takes the widths that are measured, and is refused where they say otherwise", () => {
  // 9 m between the kerbs, and a sidewalk each side: one OpenStreetMap only guesses at, one it lacks.
  const lanes = [about({ kind: "walk", width: 2 }), about({ kind: "car", width: 2.75, dir: "backward" }), about({ kind: "car", width: 2.75, dir: "forward" })];
  const cut = { lanes, left: -4.75 };
  const read = withMeasures(cut, [{ kind: "road", at: 0, width: 9 }, { kind: "walk", at: -5.2, width: 2.6 }, { kind: "walk", at: 5, width: 3.1 }], false);
  // No one has measured a lane: their sum is what's known.
  expect(strips(read.lanes)).toEqual(["walk 2.6", "car ~4.5 backward", "car ~4.5 forward", "walk 3.1"]);
  expect(read).toMatchObject({ measured: true, contradicted: undefined });
  expect(read.notes.join()).toContain("on the right that OpenStreetMap lacks");

  // Painted lanes are no 4.5 m: something's missing from the map.
  const wide = withMeasures(cut, [{ kind: "road", at: 0, width: 9.6 }], true);
  expect(wide.contradicted).toContain("likely lacks parking");
  expect(strips(wide.lanes)).toEqual(strips(lanes));

  // A motorway measured as one, from kerb to kerb: 14 m between its edge lines.
  const way = (dir: "backward" | "forward"): Lane[] => [{ kind: "car", width: 3.5, dir }, { kind: "car", width: 3.5, dir }].map((lane) => about(lane as Lane));
  const edge = (width: number) => about({ kind: "shoulder", width });
  const motorway = [edge(2.5), ...way("backward"), edge(0.75), about({ kind: "median", width: 2, barrier: true }), edge(0.75), ...way("forward"), edge(2.5)];
  const fitted = withMeasures({ lanes: motorway, left: -11.25 }, [{ kind: "road", at: 0, width: 19, driven: 14 }], true).lanes;
  expect(fitted.filter(({ kind }) => kind === "car").map(({ width }) => width)).toEqual([3.5, 3.5, 3.5, 3.5]);
  expect(fitted.reduce((sum, { width }) => sum + width, 0)).toBeCloseTo(19, 0);

  // Ground between the road and a path beside it keeps them apart; a sliver of it is only how they're drawn.
  const gap = (width: number) => withMeasures({ lanes: [about({ kind: "car", width: 3, dir: "both" }), about({ kind: "unknown", width }), about({ kind: "cycleway", width: 3, dir: "both" })], left: 0 }, [], true).lanes;
  expect(strips(gap(2))).toEqual(["car ~3 both", "buffer ~2", "cycleway ~3 both"]);
  expect(strips(gap(0.6))).toEqual(["car ~3 both", "cycleway ~3 both"]);
  // So does ground between the road and Bybanen beside it; what's between its two tracks is their own bed.
  const track = (dir: "backward" | "forward") => about({ kind: "tram", width: 3, dir });
  const ground = (width: number) => about({ kind: "unknown", width });
  const bybane = withMeasures({ lanes: [track("backward"), ground(0.4), track("forward"), ground(2.5), about({ kind: "car", width: 3.25, dir: "both" })], left: 0 }, [], true).lanes;
  expect(strips(bybane)).toEqual(["tram ~3.2 backward", "tram ~3.2 forward", "buffer ~2.5", "car ~3.25 both"]);
});

test("a street is read whole: its cycle lane counted once, both its ways, no driveway beside it", () => {
  // `lanes=3` with the cycle lane among them, 2 m wide.
  expect(strips(osmLanes({ highway: "secondary", oneway: "yes", lanes: "3", "cycleway:right": "lane", "width:lanes": "3.25|3.25|2" })!.lanes)).toEqual(["car 3.25 forward", "car 3.25 forward", "cycle 2 forward"]);
  // Both ways in one tunnel tube have room along its walls.
  expect(strips(osmLanes({ highway: "trunk", tunnel: "yes" })!.lanes)).toEqual(["shoulder ~1.25", "car ~3.5 backward", "car ~3.5 forward", "shoulder ~1.25"]);

  const [lat, lng] = [60, 10];
  const east = (metres: number) => metres / (111_320 * Math.cos((lat * Math.PI) / 180));
  const way = (id: number, tags: Record<string, string>, offset: number, south = false) => {
    const line = [lat - 0.001, lng + east(offset), lat + 0.001, lng + east(offset)];
    return streetLine(id, tags, south ? [...line.slice(2), ...line.slice(0, 2)] : line)!;
  };
  const one = { highway: "secondary", name: "Alleen", oneway: "yes", lanes: "1" };
  // Its two ways 8 m apart, a planted middle between; a driveway along one side.
  const lines = [way(1, one, 0), way(2, one, -11.25, true), way(3, { highway: "service" }, 7), way(4, { railway: "tram" }, -7), way(5, { railway: "tram" }, -4)];
  const cut = cutAcross(lines.slice(0, 3), lines[0], worldOf([lat, lng]));
  expect(strips(cut.lanes)).toEqual(["car ~3.25 backward", "median ~8", "car ~3.25 forward"]);
  expect(cut.left).toBeCloseTo(-12.9, 1);
  // Two tracks in it no one has said the ways of: they keep right, as all traffic does.
  expect(cutAcross(lines, lines[0], worldOf([lat, lng])).lanes.filter(({ kind }) => kind === "tram").map(({ dir }) => dir)).toEqual(["backward", "forward"]);
  // A width no one has measured says so.
  expect(laneSummary(cut.lanes)).toContain("ca. 14,5 m");
});
