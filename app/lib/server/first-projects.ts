import "server-only";
import type { ProjectActivity } from "../community";
import type { ListProject } from "../data";
import { defaultSort, defaultStatus, parseExploreState, sameValues } from "../explore-state";
import { perList } from "../memo";
import { relatedOf, withProgrammes } from "../programmes";
import { firstRows, inOrder, programmeRows } from "../project-order";
import { doneByYear, yearRange } from "../time-travel";
import type { ProjectsToCome } from "../projects-to-come";

/**
 * The projects an explorer page draws as it opens, sent with the page: the
 * rows the list opens with, and an open project with those its page names.
 * All of them, some hundred kilobytes, follow once the page is live
 * (components/community-provider.tsx): on a phone's line they held it back
 * by most of a second, for rows and a map no one saw yet. The server draws
 * the page from these alone too, so the browser hydrates what it got.
 */
export function firstProjects(all: ListProject[], activity: Record<string, ProjectActivity>, open?: string) {
  const projects = withProgrammes(all);
  const { rowOf, sectionLists } = programmeRows(projects);
  const rows = inOrder(projects.map(rowOf), defaultSort, activity, sectionLists);
  const wanted = new Set<string>();
  // One in a programme with it, and a programme with its sections: where a
  // programme stands is read off them, and so is a section's row.
  const want = (project: ListProject) => {
    const row = rowOf(project);
    for (const one of [row, ...(sectionLists.get(row.id) ?? [])]) wanted.add(one.id);
  };
  rows.slice(0, firstRows).forEach(want);
  const opened = projects.find((project) => project.id === open);
  if (opened) for (const project of [opened, ...relatedOf(opened, projects)]) want(project);
  const { done, max } = built(projects);
  return {
    // In the order they're all in, by which rows of the same rank stand.
    projects: all.filter((project) => wanted.has(project.id)),
    toCome: { rows: rows.length, max, done } satisfies ProjectsToCome,
  };
}

/** The time rail's bars and its last year, which it opens with. */
const built = perList((projects: ListProject[]) => {
  const nowYear = new Date().getFullYear();
  return { done: [...doneByYear(projects)], max: yearRange(projects, nowYear).max };
});

/**
 * Whether an address opens the list as it is with nothing chosen: with
 * filters, a search, a place or a year, which rows it opens on is worked
 * out from all the projects, which the page then waits for.
 */
export function opensUnfiltered(search: URLSearchParams) {
  const { query, status, category, sort, place, year } = parseExploreState(search);
  return !query.trim() && sameValues(status, defaultStatus) && !category.length && sort === defaultSort && !place && year === undefined;
}
