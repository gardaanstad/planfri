import { formatBudget, type Project, projectHref, type Status } from "./data";
import type { DeveloperSectionKind } from "./developer-profiles";
import { buildYears } from "./figures";
import { categoryHref, placeHref, placesOf, primaryCategory } from "./landing";
import { planHref, projectPlans } from "./plans";

/*
 * The pieces a developer's page shows over its projects, worked out from
 * them on the server: each as its rows, so the page sends no more than it
 * draws. Which and in what order is its profile's (`developer-profiles.ts`).
 */

/** A project's stretch of building, in years. */
export type ScheduleRow = {
  id: string;
  href: string;
  title: string;
  status: Status;
  start: number;
  end: number;
};

/** A share of its projects: a place's, a category's or a plan's. */
export type GroupRow = { name: string; href?: string; count: number; budget: number; budgetText?: string };

export type DeveloperSection =
  | { kind: "schedule"; from: number; to: number; now: number; rows: ScheduleRow[] }
  | { kind: "places" | "categories" | "plans"; rows: GroupRow[] };

/** Its projects grouped by `keys`, most first, with what each group costs. */
function groups(projects: Project[], keys: (project: Project) => { name: string; href?: string }[]): GroupRow[] {
  const found = new Map<string, GroupRow>();
  for (const project of projects)
    for (const key of keys(project)) {
      const row = found.get(key.name) ?? { name: key.name, href: key.href, count: 0, budget: 0 };
      row.count++;
      row.budget += project.budget ?? 0;
      found.set(key.name, row);
    }
  return [...found.values()]
    .sort((a, b) => b.count - a.count || b.budget - a.budget || a.name.localeCompare(b.name, "nb"))
    .map((row) => ({ ...row, budgetText: row.budget ? formatBudget(row.budget) : undefined }));
}

/** The sections asked for, from the developer's projects; none that would be empty. */
export function developerSections(kinds: DeveloperSectionKind[], all: Project[], now: number): DeveloperSection[] {
  const projects = all.filter((project) => !project.programme);
  return kinds.flatMap((kind): DeveloperSection[] => {
    if (kind === "schedule") {
      const rows = projects
        .flatMap((project) => {
          const years = buildYears(project, now);
          return years
            ? [
                {
                  id: project.id,
                  href: projectHref(project.id, project.slug),
                  title: project.title,
                  status: project.status,
                  start: years[0],
                  // Its last year of building is the year before it's done.
                  end: years[1] + 1,
                },
              ]
            : [];
        })
        .sort((a, b) => a.start - b.start || a.end - b.end || a.title.localeCompare(b.title, "nb"))
        .slice(0, 16);
      if (rows.length < 2) return [];
      const from = Math.min(...rows.map((row) => row.start), now);
      const to = Math.max(...rows.map((row) => row.end), now + 1);
      return [{ kind, from, to, now, rows }];
    }
    const rows =
      kind === "places"
        ? groups(projects, (project) => {
            const place = placesOf(project).at(-1);
            return place ? [{ name: place.name, href: placeHref(place.name) }] : [];
          })
        : kind === "categories"
          ? groups(projects, (project) => {
              const category = primaryCategory(project);
              return category ? [{ name: category, href: categoryHref(category) }] : [];
            })
          : groups(all, (project) => projectPlans(project).map((name) => ({ name, href: planHref(name) })));
    return rows.length > (kind === "plans" ? 0 : 1) ? [{ kind, rows }] : [];
  });
}
