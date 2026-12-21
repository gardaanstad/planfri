import { categories, type Category, finishYear, formatBudget, isMainCategory, type ListProject } from "./data";
import { driftSummary, percentText, totalBudget, yearsText } from "./drift";
import { builtBy, developerHref, developersOf } from "./developers";
import { categoryHref, inCategoryPage } from "./landing";
import { firstDate, nowIndex } from "./timeline";

/*
 * Tall (`/tall`, an entry in the sidebar): what's being built year by year,
 * and how budgets and years have moved, by category and by developer, read
 * off the projects as they stand.
 */

/** A year's column: what the projects being built that year are budgeted at. */
export type YearBar = {
  year: number;
  budget: number;
  count: number;
  /** A year still ahead: read off the projects' plans, not what happened. */
  ahead: boolean;
};

/**
 * When a project is being built, as years: from its first Byggestart to its
 * Ferdig, the year it's done left out (but for one done the year it
 * began). One being built now is counted through `now`, whenever it's due,
 * so this year's column is what's under construction; one that isn't yet,
 * from next year at the soonest. None without a Byggestart, or with one and
 * no end.
 */
export function buildYears(project: ListProject, now: number): [number, number] | undefined {
  const start = Number(firstDate(project.timeline, "construction").slice(0, 4));
  if (!start) return undefined;
  const done = Number(finishYear(project) || firstDate(project.timeline, "completed").slice(0, 4));
  if (project.status === "construction") return [start, Math.max(start, now, done - 1)];
  if (!done) return undefined;
  const begun =
    project.status === "completed" ||
    project.timeline.slice(0, nowIndex(project.timeline)).some((step) => step.phase === "construction");
  const from = begun ? start : Math.max(start, now + 1);
  // Done the year it began: that year.
  return [from, Math.max(from, done - 1)];
}

/**
 * For each year from `from` to `to`, the budgets of the projects being
 * built in it, added up. Programmes are left out: their sections count.
 */
export function buildingByYear(projects: ListProject[], now: number, from = now - 10, to = now + 8): YearBar[] {
  const bars: YearBar[] = [];
  for (let year = from; year <= to; year++) bars.push({ year, budget: 0, count: 0, ahead: year > now });
  for (const project of projects) {
    if (project.programme || !project.budget) continue;
    const years = buildYears(project, now);
    if (!years) continue;
    for (let year = Math.max(years[0], from); year <= Math.min(years[1], to); year++) {
      const bar = bars[year - from];
      bar.budget += project.budget;
      bar.count++;
    }
  }
  return bars;
}

/** A row of the drift tables: a category or a developer and how its projects have done. */
export type DriftRow = {
  name: string;
  /** A subcategory, under its main. */
  sub?: boolean;
  href: string;
  count: number;
  budget?: string;
  /** Median change in percent among those whose budget has moved, and how many. */
  budgetChange?: number;
  budgetMoved: number;
  budgetOf: number;
  /** Median change in years among those whose Ferdig year has moved. */
  yearChange?: number;
  yearMoved: number;
  yearOf: number;
};

function driftRow(name: string, href: string, projects: ListProject[]): DriftRow {
  const { budget, year } = driftSummary(projects);
  const total = totalBudget(projects);
  return {
    name,
    href,
    count: projects.filter((project) => !project.programme).length,
    budget: total ? formatBudget(total) : undefined,
    budgetChange: budget.median,
    budgetMoved: budget.moved,
    budgetOf: budget.of,
    yearChange: year.median,
    yearMoved: year.moved,
    yearOf: year.of,
  };
}

/**
 * Each category with `least` projects or more and how they've done, as the
 * tree orders them: a main, then its subcategories (`sub`).
 */
export function driftByCategory(projects: ListProject[], least = 2): DriftRow[] {
  return categories
    .map((category: Category) => ({
      ...driftRow(
        category,
        categoryHref(category),
        projects.filter((project) => inCategoryPage(project, category)),
      ),
      ...(!isMainCategory(category) && { sub: true }),
    }))
    .filter((row) => row.count >= least);
}

/** Each developer with two projects or more, and how they've done. */
export function driftByDeveloper(projects: ListProject[], least = 2): DriftRow[] {
  return developersOf(projects)
    .filter((developer) => developer.count >= least)
    .map((developer) =>
      driftRow(
        developer.name,
        developerHref(developer.name),
        projects.filter((project) => builtBy(project, developer.slug)),
      ),
    );
}

export const changeText = {
  budget: (row: DriftRow) => (row.budgetChange === undefined ? undefined : percentText(row.budgetChange)),
  year: (row: DriftRow) => (row.yearChange === undefined ? undefined : yearsText(row.yearChange)),
};
