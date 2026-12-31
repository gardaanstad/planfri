import {
  type Estimate,
  finishYear,
  formatBudget,
  formatDateYear,
  formatPhaseDate,
  type ListProject,
  type Project,
  type Recorded,
  type RecordedFigure,
} from "./data";

/** A revision's two figures, as the summary reads them, oldest first. */
export type RevisionFigures = {
  at: string;
  budget?: number | null;
  year?: string | null;
  via?: string | null;
};

/**
 * What a project's revisions recorded of its budget and Ferdig year: each
 * value as it changed, with when and the member whose correction changed
 * it. Only a figure that has been more than one value is kept; none at all
 * reads as none.
 */
export function summarizeRecorded(
  revisions: RevisionFigures[],
): Recorded | null {
  const budget: RecordedFigure<number>[] = [];
  const year: RecordedFigure<string>[] = [];
  let lastBudget: number | null | undefined;
  let lastYear: string | null | undefined;
  revisions.forEach((revision, index) => {
    const via = revision.via ? { via: revision.via } : {};
    const nextBudget = revision.budget ?? null;
    const nextYear = revision.year || null;
    if ((index === 0 || nextBudget !== lastBudget) && nextBudget !== null)
      budget.push({ value: nextBudget, at: revision.at, ...via });
    if ((index === 0 || nextYear !== lastYear) && nextYear !== null)
      year.push({ value: nextYear, at: revision.at, ...via });
    lastBudget = nextBudget;
    lastYear = nextYear;
  });
  const drifted = <T>(figures: RecordedFigure<T>[]) =>
    new Set(figures.map((figure) => figure.value)).size > 1 ? figures : [];
  const summary = { budget: drifted(budget), year: drifted(year) };
  return summary.budget.length || summary.year.length ? summary : null;
}

/**
 * One figure a budget or completion year has been: entered by hand with its
 * source, or recorded when the project was changed on Planfri.
 */
export type Figure<T> = {
  value: T;
  /** When it was given: a year or a month by hand, a moment when recorded. */
  date?: string;
  source?: string;
  /** Recorded from a member's correction: their username. */
  via?: string;
  recorded?: boolean;
};

/** How a figure has moved: what it was first, and every value since. */
export type Drift<T> = {
  current: T;
  first: Figure<T>;
  /** Oldest first, the current one last; each a change from the one before. */
  figures: Figure<T>[];
};

/**
 * Hand-entered estimates and recorded revisions as one history, oldest
 * first, each a change from the one before. None when the value has never
 * been anything but what it is.
 */
export function figureHistory<T>(
  current: T | undefined,
  estimates: Estimate<T>[] | undefined,
  recorded: RecordedFigure<T>[] | undefined,
  same: (a: T, b: T) => boolean = (a, b) => a === b,
): Drift<T> | undefined {
  if (current === undefined || current === "") return undefined;
  const all: Figure<T>[] = [
    ...(estimates ?? []).map((estimate) => ({
      value: estimate.value,
      date: estimate.date,
      source: estimate.source,
    })),
    ...(recorded ?? []).map((figure) => ({
      value: figure.value,
      date: figure.at,
      via: figure.via,
      recorded: true,
    })),
  ];
  // ISO dates sort as text: `2022` < `2022-03` < `2022-03-05T…`. Not by
  // `localeCompare`, whose first call reads in the browser's rules for every
  // language: a slow phone's page waited 0.05 s for them.
  const dated = ({ date = "" }: Figure<T>) => date;
  all.sort((a, b) => (dated(a) < dated(b) ? -1 : dated(a) > dated(b) ? 1 : 0));
  const figures: Figure<T>[] = [];
  for (const figure of all)
    if (!figures.length || !same(figures.at(-1)!.value, figure.value))
      figures.push(figure);
  if (!figures.length || !same(figures.at(-1)!.value, current))
    figures.push({ value: current });
  if (figures.length < 2) return undefined;
  return { current, first: figures[0], figures };
}

const sameYear = (a: string, b: string) => a.slice(0, 4) === b.slice(0, 4);

export function budgetDrift(
  project: Pick<Project, "budget" | "budgetEstimates" | "recorded">,
) {
  return figureHistory(
    project.budget,
    project.budgetEstimates,
    project.recorded?.budget,
  );
}

export function yearDrift(
  project: Pick<Project, "status" | "year" | "yearEstimates" | "recorded">,
) {
  const year = finishYear(project);
  return figureHistory(
    year || undefined,
    project.yearEstimates,
    project.recorded?.year,
    sameYear,
  );
}

/** The year a figure was given in, for "siden 2022". */
const yearOf = (figure: Figure<unknown>) => figure.date?.slice(0, 4);

/**
 * "+86 % siden 2022": how far the budget has moved from its first known
 * figure. None when it's back where it began.
 */
export function budgetDriftText(drift: Drift<number>) {
  const { first, current } = drift;
  if (first.value === current || !first.value) return undefined;
  const percent = Math.round(((current - first.value) / first.value) * 100);
  const sign = percent > 0 ? "+" : percent < 0 ? "−" : "±";
  const since = yearOf(first);
  return `${sign}${Math.abs(percent)} %${since ? ` siden ${since}` : ""}`;
}

/** "først 2025": the year it was first due, when that's not the year now. */
export function yearDriftText(drift: Drift<string>) {
  const { first, current } = drift;
  return sameYear(first.value, current)
    ? undefined
    : `først ${first.value.slice(0, 4)}`;
}

/** When a figure was given, as the history lists it. */
export function figureDate(figure: Figure<unknown>) {
  if (!figure.date) return "Nå";
  return figure.date.length > 7
    ? formatDateYear(figure.date)
    : formatPhaseDate(figure.date);
}

export const showBudget = (value: number) => formatBudget(value);
export const showYear = (value: string) => value;

/** A source link's host, as the history names it: `banenor.no`. */
export function sourceHost(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** The middle value, or the mean of the two in the middle. */
export function median(values: number[]) {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** How far a budget has moved since its first known figure, in percent. */
export function budgetChange(project: Pick<Project, "budget" | "budgetEstimates" | "recorded">) {
  const drift = budgetDrift(project);
  if (!drift || !drift.first.value) return undefined;
  return ((drift.current - drift.first.value) / drift.first.value) * 100;
}

/** How many years later it's due than it first was; negative if sooner. */
export function yearChange(project: Pick<Project, "status" | "year" | "yearEstimates" | "recorded">) {
  const drift = yearDrift(project);
  if (!drift) return undefined;
  const years = Number(drift.current.slice(0, 4)) - Number(drift.first.value.slice(0, 4));
  return Number.isFinite(years) ? years : undefined;
}

/**
 * How a set of projects' budgets and years have moved: of those with the
 * figure (`of`), how many have a history that moved it (`moved`), and the
 * median change among those: percent for budgets, years for completion.
 * Programmes are left out; their sections count.
 */
export type DriftSummary = {
  budget: { of: number; moved: number; median?: number };
  year: { of: number; moved: number; median?: number };
};

export function driftSummary(projects: ListProject[]): DriftSummary {
  const own = projects.filter((project) => !project.programme);
  const budgets = own.filter((project) => project.budget);
  const years = own.filter((project) => finishYear(project));
  const budgetMoves = budgets.map(budgetChange).filter((value) => value !== undefined && value !== 0) as number[];
  const yearMoves = years.map(yearChange).filter((value) => value !== undefined && value !== 0) as number[];
  return {
    budget: { of: budgets.length, moved: budgetMoves.length, median: median(budgetMoves) },
    year: { of: years.length, moved: yearMoves.length, median: median(yearMoves) },
  };
}

/** "+34 %", "−5 %": a change in percent, signed, rounded. */
export function percentText(value: number) {
  const rounded = Math.round(value);
  return `${rounded > 0 ? "+" : rounded < 0 ? "−" : "±"}${Math.abs(rounded)} %`;
}

/** "+2 år", "−1 år", "+1,5 år": a change in years, signed. */
export function yearsText(value: number) {
  const rounded = Math.round(value * 2) / 2;
  const sign = rounded > 0 ? "+" : rounded < 0 ? "−" : "±";
  return `${sign}${Math.abs(rounded).toLocaleString("nb-NO")} år`;
}

/** What a set of projects is budgeted to cost, programmes left out (their sections count). */
export const totalBudget = (projects: Pick<Project, "budget" | "programme">[]) =>
  projects.reduce((sum, project) => sum + (!project.programme && project.budget ? project.budget : 0), 0);
