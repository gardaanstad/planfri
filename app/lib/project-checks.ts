import {
  dateTime,
  formatPhaseDate,
  ownPhotos,
  type PhaseStep,
  type Point,
  type Project,
  projectEvents,
  unknownDeveloper,
} from "./data";
import { finishIndex, nowIndex, stepDate, stepLabels } from "./timeline";

/**
 * Ettersyn: what's likely wrong or missing on a project, for moderators to
 * check. Wrong statuses come first, then missing facts. Only serious issues
 * count in the moderator navigation, so it doesn't nag.
 */
export const checkIds = [
  // Its status no longer fits its dates.
  "start-passed",
  "overdue",
  "finish-passed",
  // Its dates contradict each other.
  "phase-order",
  // Not on the map as it should be.
  "drawing",
  // Nothing new for a long while.
  "stale",
  // Missing facts.
  "no-finish",
  "description-source",
  "budget-source",
  "date-sources",
  "developer",
  "website",
  "photo",
] as const;
export type CheckId = (typeof checkIds)[number];

export type CheckSeverity = "serious" | "minor";

export type CheckIssue = {
  check: CheckId;
  severity: CheckSeverity;
  /** What's likely wrong, short and in Norwegian. */
  reason: string;
};

/**
 * A moderator's "Ser riktig ut" on one issue of one project. Staleness is
 * silenced for a while (`until`); the rest for as long as the fields the
 * check reads (`fingerprint`) stay as they were.
 */
export type CheckSilence = {
  check: CheckId;
  fingerprint: string;
  /** In ms; set for staleness only. */
  until?: number;
};

const severities: Record<CheckId, CheckSeverity> = {
  "start-passed": "serious",
  overdue: "serious",
  "finish-passed": "serious",
  "phase-order": "serious",
  drawing: "serious",
  stale: "minor",
  "no-finish": "minor",
  "description-source": "minor",
  "budget-source": "minor",
  "date-sources": "minor",
  developer: "minor",
  website: "minor",
  photo: "minor",
};

/** How long nothing new may happen before a project reads as stale. */
export const staleMonths = 12;
/** How long "Ser riktig ut" silences staleness. */
export const staleSilenceMonths = 6;

/**
 * The timeline as the checks of its standing and dates read it: each
 * step's phase, date and whether it's shelved, and which it's in; not its
 * id or source, so a source added never brings back an issue silenced.
 */
const timelineFacts = (project: Pick<Project, "timeline">) =>
  project.timeline.map((step) => [
    step.phase,
    step.date ?? null,
    step.shelved ?? null,
    step.now ?? null,
  ]);

/** The timeline with where each date is from, for the sources' check. */
const timelineSources = (project: Pick<Project, "timeline">) =>
  project.timeline.map((step) => [step.phase, step.date ?? null, step.source ?? null]);

/** What each check reads; a silence holds while it's unchanged. */
const checkInputs: Record<CheckId, (project: Project) => unknown[]> = {
  "start-passed": (p) => [timelineFacts(p)],
  overdue: (p) => [timelineFacts(p)],
  "finish-passed": (p) => [timelineFacts(p)],
  "phase-order": (p) => [timelineFacts(p)],
  drawing: (p) => [p.geometry, p.geometryType],
  stale: () => [],
  "no-finish": (p) => [timelineFacts(p)],
  "description-source": (p) => [p.description, p.descriptionSource],
  "budget-source": (p) => [p.budget, p.budgetSource],
  "date-sources": (p) => [timelineSources(p)],
  developer: (p) => [p.developer],
  website: (p) => [p.website],
  photo: (p) => [p.image, p.images],
};

/** The checks that read the timeline, whose silences the migration moved. */
export const timelineChecks: CheckId[] = [
  "start-passed",
  "overdue",
  "finish-passed",
  "phase-order",
  "no-finish",
  "date-sources",
];

/** FNV-1a, in base 36: short enough to store, stable on server and client. */
function hash(text: string) {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return (value >>> 0).toString(36);
}

/** What `check` reads, as it is now, hashed. */
export function checkFingerprint(project: Project, check: CheckId) {
  return hash(
    JSON.stringify(checkInputs[check](project).map((value) => value ?? null)),
  );
}

/**
 * What `check` read of a project stored before timelines were steps, hashed
 * as it was then: for moving the silences stored for it (see
 * `lib/db/timelines.ts`).
 */
export function legacyCheckFingerprint(
  data: Record<string, unknown>,
  check: CheckId,
) {
  const fields: Partial<Record<CheckId, string[]>> = {
    "start-passed": ["status", "shelved", "phaseDates"],
    overdue: ["status", "year", "skippedPhases"],
    "finish-passed": ["status", "year", "skippedPhases"],
    "phase-order": ["status", "phaseDates", "year", "skippedPhases"],
    "no-finish": ["status", "year", "skippedPhases"],
    "date-sources": ["phaseDates", "year", "skippedPhases", "phaseSources"],
  };
  const keys = fields[check];
  return keys && hash(JSON.stringify(keys.map((key) => data[key] ?? null)));
}

/** The silence to store when a moderator says an issue looks right. */
export function silenceFor(
  project: Project,
  check: CheckId,
  now: number,
): CheckSilence {
  return check === "stale"
    ? { check, fingerprint: "", until: addMonths(now, staleSilenceMonths) }
    : { check, fingerprint: checkFingerprint(project, check) };
}

function silenced(
  project: Project,
  check: CheckId,
  silences: CheckSilence[],
  now: number,
) {
  return silences.some((silence) =>
    silence.check !== check
      ? false
      : check === "stale"
        ? (silence.until ?? 0) > now
        : silence.fingerprint === checkFingerprint(project, check),
  );
}

const oslo = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Oslo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Today in Oslo, `2026-12-01`. */
export function osloDay(now: number) {
  return oslo.format(now);
}

/**
 * Whether a year or a month (`2025`, `2025-03`) is wholly behind us in
 * Oslo: a start in 2025 may still fall in December, so it has passed only
 * once 2026 has begun.
 */
export function periodPassed(date: string, now: number) {
  const today = osloDay(now);
  return /^\d{4}(-\d{2})?$/.test(date) && today.slice(0, date.length) > date;
}

function addMonths(time: number, months: number) {
  const date = new Date(time);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.getTime();
}

/** A line needs two distinct points, an area three that enclose something. */
export function degenerateDrawing(
  project: Pick<Project, "geometry" | "geometryType">,
) {
  const points = project.geometry;
  const distinct = new Set(points.map(([lat, lng]) => `${lat},${lng}`)).size;
  if (project.geometryType === "line") return distinct < 2;
  // A dot on an address is one point on purpose.
  if (points.length === 1) return false;
  if (distinct < 3) return true;
  // Shoelace: an area whose corners all lie on one line has none.
  const area = points.reduce((sum, [lat, lng], index) => {
    const [nextLat, nextLng]: Point = points[(index + 1) % points.length];
    return sum + lng * nextLat - nextLng * lat;
  }, 0);
  return Math.abs(area) < 1e-12;
}

/**
 * When anything last happened to the project, in ms: its last edit, its
 * creation, or a post or event that has happened.
 */
export function lastChange(project: Project, now: number) {
  const times = [project.updated, project.created ?? ""]
    .map((date) => Date.parse(date))
    .filter((time) => !Number.isNaN(time));
  for (const event of projectEvents(project)) {
    const time = dateTime(event.date);
    if (time <= now) times.push(time);
  }
  return times.length ? Math.max(...times) : undefined;
}
/** A step date's span, as its first and last month (`2015` is all of it). */
function dateSpan(date: string) {
  const [year, month] = date.split("-").map(Number);
  return month
    ? { from: year * 12 + month, to: year * 12 + month }
    : { from: year * 12 + 1, to: year * 12 + 12 };
}

/** A step as a check names it: its place, its label on the line and its date. */
export type NamedStep = { step: PhaseStep; index: number; label: string; date: string };

/** The steps with a date, each named as the timeline names it. */
function datedSteps(project: Pick<Project, "timeline">): NamedStep[] {
  const labels = stepLabels(project.timeline);
  return project.timeline.flatMap((step, index) =>
    step.date && stepDate.test(step.date)
      ? [{ step, index, label: labels[index], date: step.date }]
      : [],
  );
}

/**
 * The first step dated before one that comes ahead of it on the
 * timeline (planning begun in 2015 for a project proposed in 2017),
 * with that one.
 */
export function phaseOutOfOrder(project: Pick<Project, "timeline">) {
  const dated = datedSteps(project);
  for (let later = 1; later < dated.length; later++)
    for (let earlier = 0; earlier < later; earlier++)
      if (
        dateSpan(dated[later].date).to < dateSpan(dated[earlier].date).from
      )
        return { earlier: dated[earlier], later: dated[later] };
  return undefined;
}

/**
 * The first step ahead of where the project is, Ferdig aside, whose date
 * has wholly gone by: Byggestart due in 2024, still planned in 2026. None
 * while it's a proposal set aside, which has nothing due.
 */
export function stepPassed(project: Pick<Project, "timeline">, now: number) {
  const current = nowIndex(project.timeline);
  if (project.timeline[current]?.shelved) return undefined;
  return datedSteps(project).find(
    ({ step, index, date }) =>
      index > current && step.phase !== "completed" && periodPassed(date, now),
  );
}

/**
 * The step that dates the year it's done or due: Ferdig, at or after "Nå".
 * None for a proposal, which has no year.
 */
export function finishStep(project: Pick<Project, "timeline">) {
  const index = finishIndex(project.timeline);
  return index < 0
    ? undefined
    : { step: project.timeline[index], index, label: "Ferdig" };
}

/** The dated steps with no source, each named as the timeline names it. */
export function unsourcedSteps(project: Pick<Project, "timeline">) {
  return datedSteps(project).filter(({ step }) => !step.source);
}

/**
 * Every issue the project has that no moderator has silenced, in the
 * order of `checkIds`: wrong statuses, then missing facts.
 */
export function projectChecks(
  project: Project,
  now: number,
  silences: CheckSilence[] = [],
): CheckIssue[] {
  const issues: CheckIssue[] = [];
  const add = (check: CheckId, reason: string) => {
    if (!silenced(project, check, silences, now))
      issues.push({ check, severity: severities[check], reason });
  };
  const { status } = project;
  const finish = finishStep(project);
  // When it's done or due, a year or a month; a proposal has none.
  const year = finish?.step.date ?? "";
  // A shelved proposal is set aside on purpose: neither late nor stale.
  const shelved = status === "proposed" && project.shelved;
  // A programme's standing, dates and shape are its sections', checked
  // there; only its own facts are its to check.
  const own = !project.programme;

  const passed = own ? stepPassed(project, now) : undefined;
  if (passed)
    add("start-passed", `${passed.label} ${formatPhaseDate(passed.date)} passert`);
  if (own && status === "construction" && year && periodPassed(year, now))
    add("overdue", `Ferdig ${formatPhaseDate(year)} passert`);
  if (own && status === "planned" && year && periodPassed(year, now))
    add("finish-passed", `Ferdig ${formatPhaseDate(year)} passert`);

  const order = own ? phaseOutOfOrder(project) : undefined;
  if (order)
    add(
      "phase-order",
      `${order.later.label} ${formatPhaseDate(order.later.date)} før ${order.earlier.label} ${formatPhaseDate(order.earlier.date)}`,
    );

  if (own && !project.geometry.length) add("drawing", "Mangler tegning");
  else if (own && degenerateDrawing(project))
    add(
      "drawing",
      project.geometryType === "line"
        ? "For få punkter i traseen"
        : "For få punkter i området",
    );

  const last = lastChange(project, now);
  if (
    own &&
    status !== "completed" &&
    !shelved &&
    last !== undefined &&
    last < addMonths(now, -staleMonths)
  )
    add("stale", `Ingenting nytt på ${staleMonths} måneder`);

  if (own && (status === "planned" || status === "construction") && finish && !finish.step.date)
    add("no-finish", "Mangler ferdigår");

  if (project.description.trim() && !project.descriptionSource)
    add("description-source", "Beskrivelsen mangler kilde");
  // A programme's sum is its sections'; its own budget needs one.
  if (project.budget && !project.budgetSource) add("budget-source", "Budsjettet mangler kilde");
  const unsourced = own ? unsourcedSteps(project) : [];
  if (unsourced.length)
    add(
      "date-sources",
      `${unsourced.length === 1 ? "Datoen" : "Datoene"} mangler kilde`,
    );

  if (!project.developer.trim() || project.developer === unknownDeveloper)
    add("developer", "Mangler utvikler");
  if (!project.website) add("website", "Mangler nettside");
  if (!ownPhotos(project).length) add("photo", "Mangler bilde");
  return issues;
}

/** One project's row in the queue. */
export type CheckRow = {
  project: Project;
  issues: CheckIssue[];
  /** When anything last happened to it, in ms. */
  lastChange?: number;
};

/**
 * The queue: one row per project with issues, those with a wrong status
 * first, then by their most serious issue, how many, and title.
 */
export function checkQueue(
  projects: Project[],
  now: number,
  silences: Record<string, CheckSilence[]> = {},
): CheckRow[] {
  const rank = (row: CheckRow) => checkIds.indexOf(row.issues[0].check);
  return projects
    .map((project) => ({
      project,
      issues: projectChecks(project, now, silences[project.id]),
      lastChange: lastChange(project, now),
    }))
    .filter((row) => row.issues.length > 0)
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        seriousCount(b) - seriousCount(a) ||
        b.issues.length - a.issues.length ||
        a.project.title.localeCompare(b.project.title, "nb"),
    );
}

const seriousCount = (row: Pick<CheckRow, "issues">) =>
  row.issues.filter((issue) => issue.severity === "serious").length;

/** Projects with a serious issue: the count in the moderator navigation. */
export function seriousProjects(rows: CheckRow[]) {
  return rows.filter((row) => seriousCount(row) > 0).length;
}

/** What the queue shows of a project: its name and the facts checked. */
export type CheckFacts = Pick<
  Project,
  | "id"
  | "slug"
  | "title"
  | "district"
  | "city"
  | "status"
  | "shelved"
  | "year"
  | "timeline"
  | "updated"
>;
/** A queue row as the server sends it. */
export type CheckQueueRow = Omit<CheckRow, "project"> & { project: CheckFacts };

/** The queue's changes: "Ser riktig ut", and taking it back. */
export type CheckMutation = {
  action: "silence" | "unsilence";
  projectId: string;
  check: CheckId;
};
