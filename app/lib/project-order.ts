/**
 * The rows of the explorer's list, and their order. Read by the list
 * (components/use-project-list.ts) and by the server, which sends a page
 * with the projects it opens on (lib/server/first-projects.ts): the two
 * agree on which those are.
 */
import type { ProjectActivity } from "./community";
import { dateTime, isPost, projectAddedAt, type ListProject } from "./data";
import { programmeBudget, sectionsOf } from "./programmes";
import { nowIndex } from "./timeline";

/** Rows the page's first render has, on the server and as it hydrates: a screenful or two. */
export const firstRows = 16;

// Dates are ISO strings, which order as plain strings: far quicker than
// `localeCompare`, which without a locale costs as much as the rest of the
// list's first render on a slow phone.
const newestFirst = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);
/**
 * When the project last moved, in ms: the newest of its posts and of the
 * steps it has taken (the one it's in too), by their dates; none when
 * nothing of them is dated. What "Aktuelt" ranks by: an edit to its
 * record is upkeep, not news, and a batch of them would bring a whole
 * town's projects to the top. It reads no clock, so the server's list
 * orders as the page's does.
 */
function latestHappening(project: Pick<ListProject, "timeline" | "updates">) {
  let latest = -Infinity;
  const current = nowIndex(project.timeline);
  project.timeline.forEach((step, index) => {
    if (index <= current && step.date) latest = Math.max(latest, dateTime(step.date));
  });
  for (const update of project.updates)
    if (isPost(update)) latest = Math.max(latest, dateTime(update.date));
  return latest;
}

// Each project's latest happening, read once per record rather than on
// every sort.
const happenings = new WeakMap<ListProject, number>();
function happened(project: ListProject) {
  let latest = happenings.get(project);
  if (latest === undefined) happenings.set(project, (latest = latestHappening(project)));
  return latest;
}
// Made when first sorted with: a collator takes some milliseconds to make,
// which a cold start would pay as this module loads.
let titles: Intl.Collator | undefined;
const byTitle = (a: string, b: string) => (titles ??= new Intl.Collator("nb")).compare(a, b);

/** Each programme's sections, by its id, and the row each project is listed as. */
export function programmeRows(projects: ListProject[]) {
  const sectionLists = new Map<string, ListProject[]>();
  const programmeOf = new Map<string, ListProject>();
  for (const project of projects)
    if (project.programme) {
      const sections = sectionsOf(project, projects);
      sectionLists.set(project.id, sections);
      for (const section of sections) programmeOf.set(section.id, project);
    }
  return {
    sectionLists,
    /** A project's row in the list: a section's is its programme's. */
    rowOf: (project: ListProject) => programmeOf.get(project.id) ?? project,
  };
}

/** Rows as `sort` has them (`sortOptions` in explore-state.ts), each once. */
export function inOrder(
  rows: Iterable<ListProject>,
  sort: string,
  activity: Record<string, ProjectActivity>,
  sectionLists: ReadonlyMap<string, ListProject[]>,
): ListProject[] {
  // A programme ranks as its liveliest part, by its sections' figures
  // where it has none of its own: they are what its row stands for.
  const rank = new Map<ListProject, { recent: number; latest: number; budget: number }>();
  const rankOf = (row: ListProject) => {
    let held = rank.get(row);
    if (held) return held;
    const sections = sectionLists.get(row.id) ?? [];
    held = { recent: 0, latest: -Infinity, budget: programmeBudget(row, sections) ?? -1 };
    for (const item of [row, ...sections]) {
      held.recent += activity[item.id]?.recent ?? 0;
      held.latest = Math.max(held.latest, happened(item));
    }
    rank.set(row, held);
    return held;
  };
  // "Aktuelt" ranks by discussion over the past week, then by what
  // happened last (news, or a step taken), then the larger first: what
  // a visitor would call current, never what was last edited.
  const current = (a: ListProject, b: ListProject) =>
    rankOf(b).recent - rankOf(a).recent ||
    (rankOf(b).latest - rankOf(a).latest || 0) ||
    rankOf(b).budget - rankOf(a).budget;
  const compare = (a: ListProject, b: ListProject) =>
    sort === "title"
      ? byTitle(a.title, b.title)
      : sort === "added"
        ? newestFirst(projectAddedAt(a), projectAddedAt(b))
        : sort === "budget"
          ? // The budget a card shows, largest first; those without one
            // follow, as "Aktuelt" has them.
            rankOf(b).budget - rankOf(a).budget || current(a, b)
          : current(a, b);
  return [...new Set(rows)].sort(compare);
}
