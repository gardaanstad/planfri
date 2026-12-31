import type { ListProject, Status } from "./data";
import { nowIndex } from "./timeline";

/**
 * The map as it stood, or will stand, in a year ("Tidsreise"): each
 * project's status then, worked out from when its timeline's steps began
 * and where it stands now (its `now` step). A project that went back (set
 * aside as a proposal, planned anew) is in each step in turn, in order.
 *
 * Each step on a project's timeline begins within a window of years:
 *
 * - A dated step it has reached began in its year (a date after this year,
 *   which can't be, counts as this year). One it hasn't reached begins in
 *   its year, if that's still ahead.
 * - An undated step it has reached began between the dated steps around
 *   it (the year after the one before, at the soonest), and this year at
 *   the latest. With none dated before it, it's taken
 *   to have begun within five years (`undatedReach`) of the one after it, or
 *   of this year: before that the project is left out, as not yet there.
 * - An undated step it hasn't reached, or one whose date has passed
 *   without it, begins from next year, by the next dated step at the
 *   latest. With none dated after it, nothing says when, so the project is
 *   taken to stay where it is for five years, and is uncertain after that.
 *
 * In a year, a project is in the last step that had surely begun by then.
 * Where a later step of another phase may have begun too, its status is
 * uncertain (drawn faint), still the earlier step's; where none may have,
 * it's not there. This year it's always as it stands now.
 */
export type YearStatus = {
  status: Status;
  /** Its step then was a proposal set aside. */
  shelved?: boolean;
  /** False where a later step may have begun by then too. */
  certain: boolean;
  /** It's done that year, by its Ferdig step's year. */
  opens: boolean;
};

/** How far from a dated step an undated one is taken to lie, in years. */
export const undatedReach = 5;

const yearOf = (date: string) => {
  const year = Number.parseInt(date.slice(0, 4), 10);
  return Number.isFinite(year) ? year : undefined;
};

/** When each of the project's steps begins, as a window of years. */
function phaseWindows(project: ListProject, nowYear: number) {
  const steps = project.timeline;
  const current = nowIndex(steps);
  const dated = steps.map((step, index) => {
    const year = step.date ? yearOf(step.date) : undefined;
    if (year === undefined) return undefined;
    // Reached, it can't have begun after this year.
    if (index <= current) return Math.min(year, nowYear);
    // Not reached and its date passed: it's late, and when is anyone's guess.
    return year > nowYear ? year : undefined;
  });
  const early = dated.map((year, index) =>
    year ?? (index <= current ? -Infinity : nowYear + 1),
  );
  const late = dated.map((year, index) =>
    year ?? (index <= current ? nowYear : Infinity),
  );
  // None begins after the one after it.
  for (let index = late.length - 2; index >= 0; index--)
    late[index] = Math.min(late[index], late[index + 1]);
  if (early[0] === -Infinity) early[0] = late[0] - undatedReach;
  // None begins before the one before it, and an undated one the year
  // after at the soonest, where it can; with nothing dated after it, an
  // undated one ahead lies some years past the last step there is.
  for (let index = 1; index < early.length; index++) {
    early[index] = Math.max(early[index], early[index - 1]);
    if (dated[index] === undefined)
      early[index] = Math.max(
        early[index],
        Math.min(early[index - 1] + 1, late[index]),
      );
    if (dated[index] === undefined && index > current && late[index] === Infinity)
      early[index] = Math.max(early[index - 1], nowYear) + undatedReach;
  }
  // Dates out of order: the later step's start stands for both.
  for (let index = 0; index < late.length; index++)
    late[index] = Math.max(late[index], early[index]);
  return { steps, early, late, dated };
}

/**
 * A project's status in `year`, or null while it isn't there yet. See the
 * comment above for how missing dates are filled in.
 */
export function statusInYear(
  project: ListProject,
  year: number,
  nowYear: number,
): YearStatus | null {
  const { steps, early, late, dated } = phaseWindows(project, nowYear);
  const possible = early.findLastIndex((start) => start <= year);
  if (possible < 0) return null;
  const sure = late.findLastIndex((start) => start <= year);
  const index = Math.max(sure, 0);
  const { phase: status, shelved } = steps[index];
  // Uncertain where a later step that may have begun is another phase: a
  // proposal set aside some time after it was made is a proposal all along.
  const certain =
    sure >= 0 &&
    steps.slice(sure + 1, possible + 1).every((step) => step.phase === status);
  return {
    status,
    ...(shelved && { shelved: true }),
    certain,
    opens:
      certain && status === "completed" && dated[index] === year,
  };
}

/** The time rail's first year: Hovedbanen opened, and the network the map shows began. */
export const firstYear = 1854;

/** The time rail's years: from the first railway to the last Ferdig year. */
export function yearRange(projects: ListProject[], nowYear: number) {
  let max = nowYear;
  for (const project of projects)
    for (const step of project.timeline) {
      const year = step.date ? yearOf(step.date) : undefined;
      if (step.phase === "completed" && year !== undefined && year > max) max = year;
    }
  return { min: firstYear, max };
}

/** How many years up to this one have the most of the rail, with those to come; and how much the years before get. */
const recentYears = 30;
const earlyShare = 0.34;
/** Where each year lies along the time rail, from 0 to 1: long gone, closer together. */
export function yearScale(min: number, max: number, nowYear: number) {
  const bend = Math.max(min, Math.min(max, nowYear - recentYears));
  const early = bend > min ? (max > bend ? earlyShare : 1) : 0;
  return {
    /** The year from which they stand further apart. */
    bend,
    at: (year: number) => (year <= bend ? (early * (year - min)) / Math.max(1, bend - min) : early + ((1 - early) * (year - bend)) / Math.max(1, max - bend)),
    yearAt: (share: number) => Math.round(share <= early ? min + (share / (early || 1)) * (bend - min) : bend + ((share - early) / (1 - early || 1)) * (max - bend)),
  };
}

/** How many projects are done in each year, for the rail to show when it was built. */
export function doneByYear(projects: ListProject[]) {
  const done = new Map<number, number>();
  for (const project of projects) {
    if (project.programme) continue;
    const step = project.timeline.findLast(({ phase }) => phase === "completed");
    const year = step?.date ? yearOf(step.date) : undefined;
    if (year !== undefined) done.set(year, (done.get(year) ?? 0) + 1);
  }
  return done;
}

// A project in a year: the project itself where nothing differs, else a
// copy kept per status, so stepping through the years hands the map the
// same object for a project whose status hasn't changed, and it redraws
// only those that have.
const copies = new WeakMap<ListProject, Map<string, ListProject>>();
const uncertain = new WeakSet<ListProject>();
const opening = new WeakSet<ListProject>();
const toCome = new WeakSet<ListProject>();

/** Drawn faint: a later phase may have begun by then too. */
export const isUncertain = (project: ListProject) => uncertain.has(project);
/** Done in the year shown. */
export const isOpening = (project: ListProject) => opening.has(project);

/** Not done today, though it is in the year shown: the base map doesn't have it. */
export const isYetToCome = (project: ListProject) => toCome.has(project);

/** How many years a finished project is outlined on the map; after that it's the map's own. */
export const outlinedYears = 2;
/**
 * Done more than `outlinedYears` before `year`'s end, or before today with
 * none given: nothing marks it on the map until it's open or pointed at. A
 * date that's only a year counts as its end, and one with no date is as old
 * as can be. What isn't done today is never so: the map hasn't got it.
 */
export function isLongDone(project: ListProject, year: number | null = null) {
  if (project.status !== "completed" || isYetToCome(project)) return false;
  const now = new Date();
  const [at, month] = year === null ? [now.getFullYear(), now.getMonth() + 1] : [year, 12];
  const since = `${at - outlinedYears}-${String(month).padStart(2, "0")}`;
  const date = project.timeline.findLast(({ phase }) => phase === "completed")?.date ?? "";
  return date < since.slice(0, date.length || undefined);
}

function asOf(
  project: ListProject,
  { status, shelved = false, certain, opens }: YearStatus,
) {
  if (
    status === project.status &&
    shelved === Boolean(project.shelved) &&
    certain &&
    !opens
  )
    return project;
  const key = `${status}${shelved ? "~" : ""}${certain ? "" : "?"}${opens ? "!" : ""}`;
  let kept = copies.get(project);
  if (!kept) copies.set(project, (kept = new Map()));
  let copy = kept.get(key);
  if (!copy) {
    copy = { ...project, status, shelved: shelved || undefined };
    if (!certain) uncertain.add(copy);
    if (opens) opening.add(copy);
    if (status === "completed" && project.status !== "completed") toCome.add(copy);
    kept.set(key, copy);
  }
  return copy;
}

/** The projects there in `year`, each in its status then. */
export function projectsInYear(
  projects: ListProject[],
  year: number,
  nowYear: number,
): ListProject[] {
  const shown: ListProject[] = [];
  for (const project of projects) {
    const then = statusInYear(project, year, nowYear);
    if (then) shown.push(asOf(project, then));
  }
  return shown;
}
