import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import type { Point, Project } from "../../app/lib/data";
import { builtBy, developerHref, developerSlug, developersOf } from "../../app/lib/developers";
import { entryNames, entryOfPath, readEntry } from "../../app/lib/entries";
import { entrySections } from "../../app/lib/entry-sections";
import { developerInitials, developerProfile } from "../../app/lib/developer-profiles";
import { budgetChange, driftSummary, median, percentText, yearsText } from "../../app/lib/drift";
import { buildingByYear, buildYears, driftByCategory } from "../../app/lib/figures";
import { cleanPlanName, inPlan, planHref, planKind, plansOf } from "../../app/lib/plans";
import { readRawInput } from "../../app/lib/raw-input";
import { applyChanges } from "../../app/lib/suggestions";
import { seedProjects } from "../../scripts/seed-data";
import { apart, phased } from "../fixtures";

/** A project of a spec's own, its facts as given. */
// Where the places these projects name are: a project is in the place it lies in.
const inMoss: Point = [59.43, 10.66];

const inHalden: Point = [59.12, 11.39];

function fresh(overrides: Partial<Project> = {}): Project {
  return {
    ...apart(seedProjects[0]),
    id: `test-entries-${randomUUID()}`,
    title: `Oppslagsprosjekt ${randomUUID().slice(0, 6)}`,
    ...phased({ status: "construction", year: "2029" }),
    budget: 2_000_000_000,
    updates: [],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Without a browser

test("developers are one entry however their projects spell them", () => {
  const projects = [
    { developer: "Nye Veier" },
    { developer: "Nye veier" },
    { developer: " nye  veier " },
    { developer: "Ikke oppgitt" },
    { developer: "" },
    { developer: "Bane NOR" },
    { developer: "Statens vegvesen" },
    { developer: "SVV" },
    // A programme's sections count, not the programme.
    { developer: "Bane NOR", programme: true },
  ] as Project[];
  expect(developersOf(projects)).toEqual([
    { slug: "nye-veier", name: "Nye Veier", count: 3 },
    { slug: "statens-vegvesen", name: "Statens vegvesen", count: 2 },
    { slug: "bane-nor", name: "Bane NOR", count: 1 },
  ]);
  expect(developerHref("Nye veier")).toBe("/utvikler/nye-veier");
  expect(developerSlug("Oslo kommune")).toBe("oslo-kommune");
  expect(builtBy({ developer: "SVV" } as Project, "statens-vegvesen")).toBe(true);
  expect(builtBy({ developer: "Ikke oppgitt" } as Project, "ikke-oppgitt")).toBe(false);
});

test("plans are named once, sorted by kind, NTP's latest period first", () => {
  expect(cleanPlanName("  NTP 2025 - 2036 ")).toBe("NTP 2025–2036");
  expect(planHref("NTP 2025-2036")).toBe("/plan/ntp-2025-2036");
  expect(planKind("Nasjonal transportplan 2022–2033")).toBe("ntp");
  expect(planKind("KVU Oslo-navet")).toBe("kvu");
  expect(planKind("Regional transportplan Vestland")).toBe("regional");
  expect(planKind("Fjordbyplanen")).toBe("other");
  const projects = [
    { plans: ["NTP 2022–2033", "NTP 2025-2036"] },
    { plans: ["NTP 2025–2036", "NTP 2025 – 2036"] },
    { plans: ["KVU Oslo-navet"] },
    { plans: ["Byvekstavtale Oslo"] },
    {},
  ] as Project[];
  expect(plansOf(projects).map(({ name, count }) => [name, count])).toEqual([
    ["NTP 2025–2036", 2],
    ["NTP 2022–2033", 1],
    ["KVU Oslo-navet", 1],
    ["Byvekstavtale Oslo", 1],
  ]);
  expect(inPlan(projects[1], "ntp-2025-2036")).toBe(true);
  expect(inPlan(projects[2], "ntp-2025-2036")).toBe(false);
});

test("drift adds up as medians among the projects whose figures moved", () => {
  expect(median([3, 1, 2])).toBe(2);
  expect(median([1, 2, 3, 10])).toBe(2.5);
  expect(median([])).toBeUndefined();
  expect(percentText(34.4)).toBe("+34 %");
  expect(percentText(-5)).toBe("−5 %");
  expect(yearsText(1.5)).toBe("+1,5 år");
  const grown = fresh({
    budget: 3_000_000_000,
    budgetEstimates: [{ value: 2_000_000_000, date: "2019", source: "https://example.org" }],
    yearEstimates: [{ value: "2026", date: "2019", source: "https://example.org" }],
  });
  const steady = fresh();
  expect(budgetChange(grown)).toBe(50);
  expect(driftSummary([grown, steady])).toEqual({
    budget: { of: 2, moved: 1, median: 50 },
    year: { of: 2, moved: 1, median: 3 },
  });
});

test("what's being built each year counts each project from its start to the year before it's done", () => {
  const project = fresh({
    ...phased({
      status: "construction",
      year: "2028",
      phaseDates: { construction: "2025-04" },
    }),
    budget: 1_000_000_000,
  });
  expect(buildYears(project, 2026)).toEqual([2025, 2027]);
  const bars = buildingByYear([project], 2026, 2024, 2029);
  expect(bars.map((bar) => [bar.year, bar.budget, bar.ahead])).toEqual([
    [2024, 0, false],
    [2025, 1_000_000_000, false],
    [2026, 1_000_000_000, false],
    [2027, 1_000_000_000, true],
    [2028, 0, true],
    [2029, 0, true],
  ]);
  const rows = driftByCategory([project, fresh()], 1);
  expect(rows[0]).toMatchObject({ name: "Byutvikling", count: 2 });
});

test("pasted research carries plans and where the budget, developer and plans are from", () => {
  const draft = fresh({ plans: ["NTP 2022–2033"] });
  const result = readRawInput(
    JSON.stringify({
      planfri: 2,
      plans: ["NTP 2025-2036", "NTP 2022–2033"],
      sources: {
        budget: "https://example.org/budsjett",
        utvikler: "https://example.org/utvikler",
        planer: "https://example.org/ntp",
      },
    }),
    draft,
  );
  if ("error" in result) throw new Error(result.error);
  expect(result.patch.plans).toEqual(["NTP 2022–2033", "NTP 2025–2036"]);
  expect(result.patch.budgetSource).toBe("https://example.org/budsjett");
  expect(result.patch.developerSource).toBe("https://example.org/utvikler");
  expect(result.patch.plansSource).toBe("https://example.org/ntp");
  expect(result.filled).toEqual(["developer", "budget", "plans"]);
});

test("a correction sets or removes a fact's source and the plans", () => {
  const project = fresh({ budgetSource: "https://example.org/a", plans: ["NTP 2025–2036"] });
  const changed = applyChanges(project, { budgetSource: "", plans: [], developerSource: "https://example.org/b" });
  expect(changed.budgetSource).toBeUndefined();
  expect(changed.plans).toBeUndefined();
  expect(changed.developerSource).toBe("https://example.org/b");
});

test("a developer's profile names its pieces; each is drawn from its projects, none empty", () => {
  expect(developerInitials("Bane NOR")).toBe("BN");
  expect(developerInitials("Statsbygg")).toBe("ST");
  expect(developerProfile("bane-nor").kind).toBe("Statsforetak");
  expect(developerProfile("ukjent")).toEqual({});
  const first = fresh({ city: "Moss", center: inMoss, plans: ["NTP 2025–2036"] });
  const second = fresh({ city: "Moss", center: inMoss });
  const sections = entrySections(["places", "categories", "plans", "developers"], [first, second]);
  // One place, one category and one developer: nothing to compare, so left out.
  expect(sections.map((section) => section.kind)).toEqual(["plans"]);
  expect(sections[0]).toMatchObject({ kind: "plans", rows: [{ name: "NTP 2025–2036", count: 1 }] });
});

test("a developer's logo comes with any of its projects, to its entry, the list and the search", () => {
  const logo = `/api/uploads/${"a".repeat(32)}`;
  const projects = [
    fresh({ developer: "Bane NOR" }),
    { ...fresh({ developer: "Bane NOR SF" }), developerLogo: logo },
    fresh({ developer: "Statsbygg" }),
  ];
  expect(readEntry(entryOfPath("/utvikler/bane-nor")!, projects)).toMatchObject({ title: "Bane NOR", logo });
  expect(readEntry(entryOfPath("/utviklere")!, projects)).toMatchObject({
    developers: [
      { slug: "bane-nor", count: 2, logo },
      { slug: "statsbygg", count: 1 },
    ],
  });
  expect(entryNames(projects).find((item) => item.name === "Bane NOR")).toMatchObject({ logo });
  expect(entryNames(projects).find((item) => item.name === "Statsbygg")).not.toHaveProperty("logo");
});

test("an address names an entry; one nothing carries isn't there", () => {
  expect(entryOfPath("/utvikler/bane-nor")).toEqual({ kind: "developer", slug: "bane-nor", path: "/utvikler/bane-nor" });
  expect(entryOfPath("/tall")).toEqual({ kind: "figures", slug: "", path: "/tall" });
  expect(entryOfPath("/utvikler")).toBeUndefined();
  expect(entryOfPath("/sted/oslo/mer")).toBeUndefined();
  const moss = fresh({ city: "Moss", center: inMoss, developer: "Bane NOR", plans: ["NTP 2025–2036"] });
  const place = readEntry(entryOfPath("/sted/ostfold")!, [moss]);
  expect(place).toMatchObject({ kind: "place", title: "Østfold", projects: [moss] });
  // A place, a developer or a plan no project names has no entry.
  expect(readEntry(entryOfPath("/sted/finnmark")!, [moss])).toBeUndefined();
  expect(readEntry(entryOfPath("/utvikler/statsbygg")!, [moss])).toBeUndefined();
  expect(readEntry(entryOfPath("/plan/ntp-2025-2036")!, [moss])).toMatchObject({ kind: "plan", projects: [moss] });
  // The search's names: developers, plans and categories, with their addresses.
  expect(entryNames([moss]).map(({ kind, path }) => `${kind} ${path}`)).toEqual([
    "developer /utvikler/bane-nor",
    "plan /plan/ntp-2025-2036",
    "category /kategori/byutvikling",
    "category /kategori/bolig",
    "category /kategori/byrom-og-park",
  ]);
});

test("the lists of places and categories nest theirs; lists say what each costs; a category never lists itself", () => {
  const moss = fresh({ city: "Moss", center: inMoss, developer: "Bane NOR", budget: 3_000_000_000 });
  const halden = fresh({ city: "Halden", center: inHalden, developer: "Bane NOR", budget: 1_000_000_000 });
  expect(entryOfPath("/steder")).toEqual({ kind: "places", slug: "", path: "/steder" });
  expect(entryOfPath("/kategorier")).toEqual({ kind: "categories", slug: "", path: "/kategorier" });
  const places = readEntry(entryOfPath("/steder")!, [moss, halden]);
  expect(places?.kind === "places" && places.rows[0]).toMatchObject({ name: "Østfold", count: 2, budget: 4_000_000_000 });
  const categories = readEntry(entryOfPath("/kategorier")!, [moss]);
  expect(categories?.kind === "categories" && categories.rows[0]).toMatchObject({
    name: "Byutvikling",
    children: [{ name: "Bolig" }, { name: "Byrom og park" }],
  });
  const developers = readEntry(entryOfPath("/utviklere")!, [moss, halden]);
  expect(developers?.kind === "developers" && developers.developers).toEqual([
    { slug: "bane-nor", name: "Bane NOR", count: 2, budget: 4_000_000_000 },
  ]);
  // A main category by its subcategories; a subcategory by what else its
  // projects are, its main left out.
  const subs = entrySections(["subcategories"], [moss, fresh({ categories: ["Bolig"] })], "Byutvikling");
  expect(subs[0].rows.map((row) => row.name)).toEqual(["Bolig", "Byrom og park"]);
  expect(entrySections(["also"], [moss], "Bolig")[0].rows.map((row) => row.name)).toEqual(["Byrom og park"]);
});
