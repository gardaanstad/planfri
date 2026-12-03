import { type ListProject, projectPhases, type Status } from "./data";
import { phaseDate } from "./phase-track";

/**
 * The map as it stood, or will stand, in a year ("Tidsreise"): each
 * project's status then, worked out from when its phases began
 * (`phaseDates`), the year it's done or due (`year`) and where it stands
 * now (`status`).
 *
 * Each phase on a project's timeline begins within a window of years:
 *
 * - A dated phase it has reached began in its year (a date after this year,
 *   which can't be, counts as this year). One it hasn't reached begins in
 *   its year, if that's still ahead.
 * - An undated phase it has reached began between the dated phases around
 *   it (the year after the one before, at the soonest), and this year at
 *   the latest. With none dated before it, it's taken
 *   to have begun within five years (`undatedReach`) of the one after it, or
 *   of this year: before that the project is left out, as not yet there.
 * - An undated phase it hasn't reached, or one whose date has passed
 *   without it, begins from next year, by the next dated phase at the
 *   latest. With none dated after it, nothing says when, so the project is
 *   taken to stay where it is for five years, and is uncertain after that.
 *
 * In a year, a project is in the last phase that had surely begun by then.
 * Where a later phase may have begun too, its status is uncertain (drawn
 * faint), still the earlier phase's; where none may have, it's not there.
 * This year it's always as it stands now.
 */
export type YearStatus = {
  status: Status;
  /** False where a later phase may have begun by then too. */
  certain: boolean;
  /** It's done that year, by its Ferdig year. */
  opens: boolean;
};

/** How far from a dated step an undated one is taken to lie, in years. */
export const undatedReach = 5;

const yearOf = (date: string) => {
  const year = Number.parseInt(date.slice(0, 4), 10);
  return Number.isFinite(year) ? year : undefined;
};

/** When each of the project's phases begins, as a window of years. */
function phaseWindows(project: ListProject, nowYear: number) {
  const phases = projectPhases(project);
  const current = phases.indexOf(project.status);
  const dated = phases.map((phase, index) => {
    const year = yearOf(phaseDate(project, phase));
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
  // Dates out of order: the later phase's start stands for both.
  for (let index = 0; index < late.length; index++)
    late[index] = Math.max(late[index], early[index]);
  return { phases, early, late, dated };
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
  const { phases, early, late, dated } = phaseWindows(project, nowYear);
  const possible = early.findLastIndex((start) => start <= year);
  if (possible < 0) return null;
  const sure = late.findLastIndex((start) => start <= year);
  const index = Math.max(sure, 0);
  const status = phases[index];
  const certain = sure === possible;
  return {
    status,
    certain,
    opens:
      certain && status === "completed" && dated[index] === year,
  };
}

/** How far back the slider reaches at most: one old date shouldn't make it all history. */
export const yearsBack = 30;

/**
 * The slider's years: from the earliest date there is (at most `yearsBack`
 * years ago) to the last Ferdig year.
 */
export function yearRange(projects: ListProject[], nowYear: number) {
  let min = nowYear;
  let max = nowYear;
  for (const project of projects) {
    for (const phase of projectPhases(project)) {
      const year = yearOf(phaseDate(project, phase));
      if (year === undefined) continue;
      if (year < min) min = year;
      if (phase === "completed" && year > max) max = year;
    }
  }
  return { min: Math.max(min, nowYear - yearsBack), max };
}

// A project in a year: the project itself where nothing differs, else a
// copy kept per status, so stepping through the years hands the map the
// same object for a project whose status hasn't changed, and it redraws
// only those that have.
const copies = new WeakMap<ListProject, Map<string, ListProject>>();
const uncertain = new WeakSet<ListProject>();
const opening = new WeakSet<ListProject>();

/** Drawn faint: a later phase may have begun by then too. */
export const isUncertain = (project: ListProject) => uncertain.has(project);
/** Done in the year shown. */
export const isOpening = (project: ListProject) => opening.has(project);

function asOf(project: ListProject, { status, certain, opens }: YearStatus) {
  if (status === project.status && certain && !opens) return project;
  const key = `${status}${certain ? "" : "?"}${opens ? "!" : ""}`;
  let kept = copies.get(project);
  if (!kept) copies.set(project, (kept = new Map()));
  let copy = kept.get(key);
  if (!copy) {
    copy = { ...project, status };
    if (!certain) uncertain.add(copy);
    if (opens) opening.add(copy);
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
