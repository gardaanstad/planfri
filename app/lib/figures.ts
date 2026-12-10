import { categories, type Category, finishYear, formatBudget, isMainCategory, type Project } from "./data";
import { driftSummary, percentText, totalBudget, yearsText } from "./drift";
import { builtBy, developerHref, developersOf } from "./developers";
import { categoryHref, inCategoryPage } from "./landing";
import { firstDate } from "./timeline";

/*
 * The figures page (`/tall`): what's being built year by year, and how
 * budgets and years have moved, by category and by developer, read off the
 * projects as they stand. "Under bygging nær meg" (`/naer-meg`) is its
 * neighbour.
 */
export const figuresPath = "/tall";
export const nearPath = "/naer-meg";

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
 * began). A project being built with no Ferdig year is counted through
 * `now`. None without a Byggestart, or with one and no end.
 */
export function buildYears(project: Project, now: number): [number, number] | undefined {
  const start = Number(firstDate(project.timeline, "construction")?.slice(0, 4));
  if (!start) return undefined;
  const done = Number(finishYear(project)) || Number(firstDate(project.timeline, "completed")?.slice(0, 4));
  const end = done ? done - 1 : project.status === "construction" ? now : undefined;
  if (end === undefined) return undefined;
  // Done the year it began: that year.
  return [start, Math.max(start, end)];
}

/**
 * For each year from `from` to `to`, the budgets of the projects being
 * built in it, added up. Programmes are left out: their sections count.
 */
export function buildingByYear(projects: Project[], now: number, from = now - 10, to = now + 8): YearBar[] {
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

function driftRow(name: string, href: string, projects: Project[]): DriftRow {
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
export function driftByCategory(projects: Project[], least = 2): DriftRow[] {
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
export function driftByDeveloper(projects: Project[], least = 2): DriftRow[] {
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
