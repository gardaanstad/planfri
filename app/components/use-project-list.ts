"use client";
import { startTransition, useEffect, useMemo, useState } from "react";
import {
  matchesCategories,
  projectAddedAt,
  projectInBounds,
  type Bounds,
  type ListProject,
} from "../lib/data";
import type { ProjectActivity } from "../lib/community";
import { inPlace as placeHas, projectPlaces } from "../lib/places";
import { searchIds, searchIndex } from "../lib/search";
import { programmeBudget, sectionsOf } from "../lib/programmes";
import { latestHappening } from "../lib/project-timeline";

// Dates are ISO strings, which order as plain strings: far quicker than
// `localeCompare`, which without a locale costs as much as the rest of the
// list's first render on a slow phone.
const newestFirst = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);
// Each project's latest happening, read once per record rather than on
// every move of the map.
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

/**
 * The explorer's projects through its filters: those on the map, and those
 * in the list, sorted, where a programme's row stands for its sections. Each step is memoized on its own inputs, so moving the
 * map re-sorts the list without redrawing the map, and the reverse.
 */
export function useProjectList({
  projects,
  activity,
  query,
  status,
  category,
  sort,
  selectedId,
  bounds,
  place,
  nearby = "",
}: {
  projects: ListProject[];
  activity: Record<string, ProjectActivity>;
  query: string;
  status: string[];
  category: string[];
  sort: string;
  /** An open project stays on the map even when the filters leave it out. */
  selectedId: string | null;
  /** The list's area: the map's view, or null for Norway or `place`. */
  bounds: Bounds | null;
  /** The list's place filter, when it isn't the map's view. */
  place: string;
  /** Beside the map, the place its view is on: its projects out of view
   * follow the list's, muted. */
  nearby?: string;
}) {
  const placesOf = useMemo(
    () =>
      new Map(
        projects.map((project) => [
          project.id,
          projectPlaces(project.city, project.center),
        ]),
      ),
    [projects],
  );
  // The map gets every match in Norway, unsorted, so re-ranking never
  // redraws it.
  const matching = useMemo(
    () =>
      projects.filter(
        (project) =>
          (status.length === 0 || status.includes(project.status)) &&
          matchesCategories(project.categories, category),
      ),
    [category, projects, status],
  );
  const needle = query.trim();
  // Read once per list, so each search is quick to run as it's typed.
  const index = useMemo(() => searchIndex(projects), [projects]);
  // A search made (Enter, or a project picked from its results) narrows
  // the list and the map alike, so the map shows where what was found
  // lies; the list holds every hit, in the view or not.
  const searchHits = useMemo(() => {
    const ids = needle ? searchIds(index, needle) : null;
    return ids ? matching.filter((project) => ids.has(project.id)) : matching;
  }, [index, matching, needle]);
  // Programmes aren't drawn: their sections are, a programme found by
  // name as the sections of it that match. An open programme's sections
  // stay on the map with it, as an open project does.
  const mapProjects = useMemo(() => {
    const open = projects.find((project) => project.id === selectedId);
    let drawn = searchHits;
    if (needle && searchHits.some((project) => project.programme)) {
      const found = new Set(searchHits);
      const shown = new Set(matching);
      for (const hit of searchHits)
        if (hit.programme)
          for (const section of sectionsOf(hit, projects))
            if (shown.has(section)) found.add(section);
      drawn = [...found];
    }
    if (drawn.some((project) => project.programme))
      drawn = drawn.filter((project) => !project.programme);
    const kept = open?.programme ? sectionsOf(open, projects) : open ? [open] : [];
    const missing = kept.filter((project) => !drawn.includes(project));
    return missing.length ? [...drawn, ...missing] : drawn;
  }, [matching, needle, projects, searchHits, selectedId]);
  // Each programme's sections, found once per read, and the programme each
  // section is listed as.
  const { sectionLists, rowOf } = useMemo(() => {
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
  }, [projects]);
  // Whether a project is in the list's area: the map's view, or the place.
  // A programme is wherever any of its sections is.
  const inArea = useMemo(() => {
    const inside = (project: ListProject) =>
      bounds
        ? projectInBounds(project, bounds)
        : !place || placeHas(placesOf.get(project.id), place);
    return (project: ListProject): boolean => {
      const sections = sectionLists.get(project.id);
      return sections?.length ? sections.some(inside) : inside(project);
    };
  }, [bounds, place, placesOf, sectionLists]);
  const [listed, offMap, outsideHits] = useMemo(() => {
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
    // A section is listed as its programme, once, there when any of its
    // matching parts is.
    const shown = new Set<ListProject>();
    const rest = new Set<ListProject>();
    const rows = new Set<ListProject>();
    for (const project of searchHits) {
      const row = rowOf(project);
      rows.add(row);
      if (inArea(project)) shown.add(row);
      else if (bounds && nearby && placeHas(placesOf.get(project.id), nearby))
        rest.add(row);
    }
    for (const row of shown) rest.delete(row);
    return [
      [...shown].sort(compare),
      [...rest].sort(compare),
      bounds ? rows.size - shown.size : 0,
    ] as const;
  }, [activity, bounds, inArea, nearby, placesOf, rowOf, searchHits, sectionLists, sort]);
  return {
    placesOf,
    /** Every project, ready to search (see `lib/search.ts`). */
    index,
    matching,
    mapProjects,
    needle,
    searchHits,
    listed,
    /** Matches in `nearby` that the map's view leaves out, sorted alike. */
    offMap,
    /** Rows of matches, or of search hits, the map's view leaves out. */
    outsideHits,
    /** Each programme's sections, by its id, as its row lists them. */
    sectionLists,
  };
}

/** Rows the page's first render has, on the server and as it hydrates: a screenful or two. */
const firstRows = 16;
/** Rows each step adds after it, so no step holds up the page for long. */
const stepRows = 16;
/** Whether the page has hydrated: rows mounted after it show at once. */
let hydrated = false;

/**
 * The rows a list shows: all of them, but in the page's first render only
 * the first screenful or two, the rest added in steps once the page is
 * live, each a task of its own and rendered as a transition, so input and
 * the map's start go between them. The page's HTML and its hydration carry
 * a few cards rather than a hundred, and the cards below the fold follow
 * within a second or so, out of sight. Crawlers that don't run the page
 * find every project in the sitemap. (Waiting for idle time instead, they
 * took many seconds on a slow phone while the map started.)
 */
export function useRevealed<T>(rows: T[]): T[] {
  const [count, setCount] = useState(() => (hydrated ? Infinity : firstRows));
  const more = count < rows.length;
  useEffect(() => {
    hydrated = true;
    if (!more) return;
    const next = setTimeout(() => startTransition(() => setCount((count) => count + stepRows)));
    return () => clearTimeout(next);
  }, [more, count]);
  return more ? rows.slice(0, count) : rows;
}
