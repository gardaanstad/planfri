import { expect, test } from "@playwright/test";
import { unknownDeveloper, type Project } from "../app/lib/data";
import {
  checkQueue,
  periodPassed,
  projectChecks,
  seriousProjects,
  silenceFor,
} from "../app/lib/project-checks";

// Noon in Oslo on 1 December 2026.
const now = Date.parse("2026-12-01T11:00:00Z");

/** A project with every fact in place, nothing to check. */
function project(overrides: Partial<Project> = {}): Project {
  const source = "https://example.org/kilde";
  return {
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
  };
}
const checks = (overrides: Partial<Project>, at = now) =>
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
    reason: "Byggestart mars 2025 er passert, men står som Foreslått",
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
    reason: "Datoene mangler kilde: Byggestart, Ferdig",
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
    { check: "drawing", severity: "serious", reason: "Mangler tegning i kartet" },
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
  // Another field changing doesn't bring it back.
  expect(projectChecks({ ...late, title: "Nytt navn" }, now, [silence])).toEqual([]);
  // The year changing, or the status, does.
  const moved = projectChecks({ ...late, year: "2024" }, now, [silence]);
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
