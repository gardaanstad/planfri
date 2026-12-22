import { expect, test } from "bun:test";
import { unknownDeveloper, type Project } from "../../app/lib/data";
import { type LegacyTimeline, upgradeProject } from "../../app/lib/timeline";
import {
  checkQueue,
  periodPassed,
  projectChecks,
  seriousProjects,
  silenceFor,
} from "../../app/lib/project-checks";

// Noon in Oslo on 1 December 2026.
const now = Date.parse("2026-12-01T11:00:00Z");

type Overrides = Partial<Project> &
  Pick<LegacyTimeline, "phaseDates" | "skippedPhases" | "phaseSources">;

/**
 * A project with every fact in place, nothing to check: its timeline as
 * given, or read from `status`, `year` and the old form's phase fields.
 */
function project(overrides: Overrides = {}): Project {
  const source = "https://example.org/kilde";
  return upgradeProject({
    id: "p",
    title: "Prosjekt",
    district: "Sentrum",
    city: "Oslo",
    categories: ["Byutvikling"],
    status: "construction",
    image: "/api/uploads/photo",
    description: "Om prosjektet.",
    descriptionSource: source,
    website: source,
    center: [59.91, 10.75],
    geometry: [
      [59.91, 10.75],
      [59.92, 10.75],
      [59.92, 10.76],
    ],
    geometryType: "area",
    year: "2028",
    phaseDates: { planned: "2020", construction: "2024-05" },
    phaseSources: { planned: source, construction: source, completed: source },
    skippedPhases: ["proposed"],
    updated: "2026-10-01T10:00:00Z",
    comments: 0,
    developer: "Oslo kommune",
    updates: [],
    ...overrides,
  });
}
const checks = (overrides: Overrides, at = now) =>
  projectChecks(project(overrides), at).map((issue) => issue.check);

test("a project with every fact in place has nothing to check", () => {
  expect(projectChecks(project(), now)).toEqual([]);
});

test("years and months pass once they're over, in Oslo time", () => {
  expect(periodPassed("2025", now)).toBe(true);
  expect(periodPassed("2026", now)).toBe(false);
  expect(periodPassed("2026-11", now)).toBe(true);
  expect(periodPassed("2026-12", now)).toBe(false);
  // New Year's Eve at 23:30 UTC is already 2027 in Oslo.
  expect(periodPassed("2026", Date.parse("2026-12-31T23:30:00Z"))).toBe(true);
  expect(periodPassed("2026", Date.parse("2026-12-31T22:30:00Z"))).toBe(false);
  expect(periodPassed("", now)).toBe(false);
});

test("a passed Byggestart flags a project still Foreslått or Planlegges", () => {
  expect(checks({ status: "planned", phaseDates: { construction: "2026-10" } })).toEqual(["start-passed"]);
  expect(checks({ status: "planned", phaseDates: { construction: "2026" } })).toEqual([]);
  const [issue] = projectChecks(
    project({ status: "proposed", year: "", phaseDates: { construction: "2025-03" }, skippedPhases: [] }),
    now,
  );
  expect(issue).toMatchObject({
    check: "start-passed",
    severity: "serious",
    reason: "Byggestart mars 2025 passert",
  });
  // A shelved proposal is set aside on purpose.
  expect(
    checks({ status: "proposed", shelved: true, year: "", phaseDates: { construction: "2020" }, skippedPhases: [] }),
  ).toEqual([]);
});

test("a passed Ferdig flags Under bygging and Planlegges, each once", () => {
  expect(checks({ year: "2025" })).toEqual(["overdue"]);
  expect(checks({ year: "2026" })).toEqual([]);
  expect(checks({ status: "planned", year: "2024", phaseDates: { planned: "2020" } })).toEqual(["finish-passed"]);
  // Done is done.
  expect(
    checks({ status: "completed", year: "2020", phaseDates: { planned: "2014", construction: "2017" } }),
  ).toEqual([]);
  // Without a Ferdig on its timeline, nothing is due.
  expect(checks({ year: "", skippedPhases: ["proposed", "completed"] })).toEqual([]);
});

test("Planlegges or Under bygging needs a Ferdig year", () => {
  expect(checks({ year: "" })).toEqual(["no-finish"]);
  expect(checks({ status: "planned", year: "", phaseDates: { planned: "2020" } })).toEqual(["no-finish"]);
  expect(checks({ status: "proposed", year: "", phaseDates: {}, skippedPhases: [] })).toEqual([]);
});

test("the description and each dated phase need a source", () => {
  expect(checks({ descriptionSource: undefined })).toEqual(["description-source"]);
  // No description, nothing to source.
  expect(checks({ description: "", descriptionSource: undefined })).toEqual([]);
  const [issue] = projectChecks(project({ phaseSources: { planned: "https://example.org/a" } }), now);
  expect(issue).toMatchObject({
    check: "date-sources",
    reason: "Datoene mangler kilde",
  });
  // A phase off the timeline needs none.
  expect(
    checks({ phaseDates: { proposed: "1990", planned: "2020", construction: "2024" } }),
  ).toEqual([]);
});

test("nothing new in twelve months is stale, unless done or shelved", () => {
  const old = { updated: "2025-11-01T10:00:00Z" };
  expect(checks(old)).toEqual(["stale"]);
  expect(checks({ ...old, status: "completed" })).toEqual([]);
  expect(
    checks({ ...old, status: "proposed", shelved: true, year: "", phaseDates: {}, skippedPhases: [] }),
  ).toEqual([]);
  // A post or an event that has happened is something new.
  const post = { id: "u", title: "Nytt", body: "Tekst", date: "2026-06-01T10:00:00Z" };
  expect(checks({ ...old, updates: [post] })).toEqual([]);
  expect(checks({ ...old, updates: [{ id: "e", title: "Vedtak", date: "2026-05" }] })).toEqual([]);
  // One still to come isn't.
  expect(checks({ ...old, updates: [{ id: "e", title: "Åpning", date: "2027-05" }] })).toEqual(["stale"]);
});

test("a missing or degenerate drawing is serious", () => {
  expect(projectChecks(project({ geometry: [] }), now)).toEqual([
    { check: "drawing", severity: "serious", reason: "Mangler tegning" },
  ]);
  expect(checks({ geometryType: "line", geometry: [[59.9, 10.7], [59.9, 10.7]] })).toEqual(["drawing"]);
  expect(checks({ geometryType: "line", geometry: [[59.9, 10.7], [59.91, 10.7]] })).toEqual([]);
  // Three corners on one line enclose nothing.
  expect(checks({ geometry: [[59.9, 10.7], [59.91, 10.71], [59.92, 10.72]] })).toEqual(["drawing"]);
});

test("missing developer, link and photo are minor", () => {
  const issues = projectChecks(
    project({ developer: unknownDeveloper, website: undefined, image: "" }),
    now,
  );
  expect(issues.map((issue) => [issue.check, issue.severity])).toEqual([
    ["developer", "minor"],
    ["website", "minor"],
    ["photo", "minor"],
  ]);
  // An old category tile is no photo; a further photo is one.
  expect(checks({ image: "/images/kategori-vei.jpg" })).toEqual(["photo"]);
  expect(checks({ image: "", images: [{ src: "/api/uploads/more" }] })).toEqual([]);
});

test("Ser riktig ut holds until the fields the check reads change", () => {
  const late = project({ year: "2025" });
  const silence = silenceFor(late, "overdue", now);
  expect(projectChecks(late, now, [silence])).toEqual([]);
  // Another field changing doesn't bring it back, nor a source given.
  expect(projectChecks({ ...late, title: "Nytt navn" }, now, [silence])).toEqual([]);
  const sourced = late.timeline.map((step) => ({ ...step, source: "https://example.org/ny" }));
  expect(projectChecks({ ...late, timeline: sourced }, now, [silence])).toEqual([]);
  // The year changing, or the status, does.
  const year = late.timeline.map((step) =>
    step.phase === "completed" ? { ...step, date: "2024" } : step,
  );
  const moved = projectChecks(upgradeProject({ ...late, timeline: year }), now, [silence]);
  expect(moved.map((issue) => issue.check)).toEqual(["overdue"]);
  // A silence for one check leaves the others.
  const both = project({ year: "2025", website: undefined });
  expect(
    projectChecks(both, now, [silenceFor(both, "overdue", now)]).map(
      (issue) => issue.check,
    ),
  ).toEqual(["website"]);
});

test("Ser riktig ut silences staleness for six months", () => {
  const stale = project({ updated: "2025-01-01T10:00:00Z" });
  const silence = silenceFor(stale, "stale", now);
  expect(projectChecks(stale, now, [silence])).toEqual([]);
  const later = Date.parse("2027-05-15T10:00:00Z");
  expect(projectChecks(stale, later, [silence])).toEqual([]);
  const after = Date.parse("2027-06-02T10:00:00Z");
  expect(projectChecks(stale, after, [silence]).map((issue) => issue.check)).toEqual(["stale"]);
});

test("the queue puts wrong statuses first, one row per project", () => {
  const ids = (rows: ReturnType<typeof checkQueue>) =>
    rows.map((row) => row.project.id);
  const rows = checkQueue(
    [
      project({ id: "fine" }),
      project({ id: "photo", title: "B", image: "" }),
      project({ id: "many", title: "C", image: "", website: undefined }),
      project({ id: "late", year: "2025", image: "" }),
      project({ id: "drawing", geometry: [] }),
    ],
    now,
  );
  expect(ids(rows)).toEqual(["late", "drawing", "many", "photo"]);
  expect(rows[0].issues.map((issue) => issue.check)).toEqual(["overdue", "photo"]);
  // Only serious issues count in the navigation.
  expect(seriousProjects(rows)).toBe(2);
  // Silenced, a project leaves the queue.
  const silenced = checkQueue([project({ id: "late", year: "2025" })], now, {
    late: [silenceFor(project({ id: "late", year: "2025" }), "overdue", now)],
  });
  expect(silenced).toEqual([]);
});

test("any step ahead whose date has gone by is late, by its own name", () => {
  const source = "https://example.org/kilde";
  // A proposal whose planning was due to start last year.
  const [issue] = projectChecks(
    project({
      timeline: [
        { id: "a", phase: "proposed", date: "2020", source, now: true },
        { id: "b", phase: "planned", date: "2025", source },
        { id: "c", phase: "construction" },
        { id: "d", phase: "completed" },
      ],
    }),
    now,
  );
  expect(issue).toMatchObject({ check: "start-passed", reason: "Planstart 2025 passert" });
  // Taken up again, its new start is named as such.
  expect(
    projectChecks(
      project({
        timeline: [
          { id: "a", phase: "planned", date: "2010", source },
          { id: "b", phase: "proposed", shelved: true, date: "2015", source },
          { id: "c", phase: "proposed", date: "2023", source, now: true },
          { id: "d", phase: "planned", date: "2026-03", source },
          { id: "e", phase: "construction" },
          { id: "f", phase: "completed" },
        ],
      }),
      now,
    )[0],
  ).toMatchObject({ check: "start-passed", reason: "Ny planstart mars 2026 passert" });
});

test("a project set aside after planning has nothing due and isn't stale", () => {
  const source = "https://example.org/kilde";
  const shelved = {
    updated: "2024-01-01T10:00:00Z",
    timeline: [
      { id: "a", phase: "proposed" as const, date: "2005", source },
      { id: "b", phase: "planned" as const, date: "2010", source },
      { id: "c", phase: "proposed" as const, shelved: true as const, date: "2015", source, now: true as const },
    ],
  };
  expect(checks(shelved)).toEqual([]);
  expect(project(shelved)).toMatchObject({ status: "proposed", shelved: true, year: "" });
});

test("dates out of order across steps that come again are flagged, by name", () => {
  const source = "https://example.org/kilde";
  const [issue] = projectChecks(
    project({
      timeline: [
        { id: "a", phase: "planned", date: "2010", source },
        { id: "b", phase: "proposed", shelved: true, date: "2016", source },
        { id: "c", phase: "planned", date: "2014", source, now: true },
        { id: "d", phase: "completed", date: "2030", source },
      ],
    }),
    now,
  );
  expect(issue).toMatchObject({
    check: "phase-order",
    reason: "Ny planstart 2014 før Lagt på is 2016",
  });
});

test("a Ferdig behind where it is dates nothing: the one ahead does", () => {
  const source = "https://example.org/kilde";
  const rebuilt = {
    timeline: [
      { id: "a", phase: "completed" as const, date: "1990", source },
      { id: "b", phase: "planned" as const, date: "2020", source },
      { id: "c", phase: "construction" as const, date: "2024", source, now: true as const },
      { id: "d", phase: "completed" as const },
    ],
  };
  expect(project(rebuilt).year).toBe("");
  expect(checks(rebuilt)).toEqual(["no-finish"]);
});

test("a budget without a source is a minor issue, until it has one", () => {
  const sourced = project({ budget: 4_000_000_000, budgetSource: "https://example.org/budsjett" });
  expect(projectChecks(sourced, now).map((issue) => issue.check)).not.toContain("budget-source");
  const bare = project({ budget: 4_000_000_000 });
  expect(projectChecks(bare, now)).toContainEqual({
    check: "budget-source",
    severity: "minor",
    reason: "Budsjettet mangler kilde",
  });
  // No budget, nothing to source.
  expect(projectChecks(project(), now).map((issue) => issue.check)).not.toContain("budget-source");
});
