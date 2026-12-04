"use client";
import { useMemo } from "react";
import {
  matchesCategories,
  projectAddedAt,
  projectInBounds,
  type Bounds,
  type ListProject,
} from "../lib/data";
import type { ProjectActivity } from "../lib/community";
import { inPlace as placeHas, projectPlaces } from "../lib/places";
import { searchText } from "../lib/project-filters";
import { sectionsOf } from "../lib/programmes";

// Dates are ISO strings, which order as plain strings: far quicker than
// `localeCompare`, which without a locale costs as much as the rest of the
// list's first render on a slow phone.
const newestFirst = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);
const byTitle = new Intl.Collator("nb").compare;

/**
 * The explorer's projects through its filters: those on the map, and those
 * in the list, sorted. Each step is memoized on its own inputs, so moving the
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
  // The map gets every match in Norway, unsorted, so re-ranking never redraws it.
  const matching = useMemo(
    () =>
      projects.filter(
        (project) =>
          (status.length === 0 || status.includes(project.status)) &&
          matchesCategories(project.categories, category),
      ),
    [category, projects, status],
  );
  // Programmes aren't drawn: their sections are. An open programme's
  // sections stay on the map with it, as an open project does.
  const mapProjects = useMemo(() => {
    const open = projects.find((project) => project.id === selectedId);
    const drawn = matching.some((project) => project.programme)
      ? matching.filter((project) => !project.programme)
      : matching;
    const kept = open?.programme ? sectionsOf(open, projects) : open ? [open] : [];
    const missing = kept.filter((project) => !drawn.includes(project));
    return missing.length ? [...drawn, ...missing] : drawn;
  }, [matching, projects, selectedId]);
  const needle = query.trim().toLocaleLowerCase("nb");
  // Search narrows the list, not the map; it can find places outside the view.
  const searchHits = useMemo(
    () =>
      needle
        ? matching.filter((project) => searchText(project).includes(needle))
        : matching,
    [matching, needle],
  );
  // Each programme's sections, found once per read.
  const sectionLists = useMemo(
    () =>
      new Map(
        projects
          .filter((project) => project.programme)
          .map((project) => [project.id, sectionsOf(project, projects)]),
      ),
    [projects],
  );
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
  const [listed, offMap] = useMemo(() => {
    // "Aktuelt" ranks by discussion over the past week, then by latest update.
    const current = (a: ListProject, b: ListProject) =>
      (activity[b.id]?.recent ?? 0) - (activity[a.id]?.recent ?? 0) ||
      newestFirst(a.updated, b.updated);
    const compare = (a: ListProject, b: ListProject) =>
      sort === "title"
        ? byTitle(a.title, b.title)
        : sort === "added"
          ? newestFirst(projectAddedAt(a), projectAddedAt(b))
          : sort === "budget"
            ? // The budget a card shows, largest first; those without one
              // follow, as "Aktuelt" has them.
              (b.budget ?? -1) - (a.budget ?? -1) || current(a, b)
            : current(a, b);
    const shown: ListProject[] = [];
    const rest: ListProject[] = [];
    for (const project of searchHits) {
      if (inArea(project)) shown.push(project);
      else if (bounds && nearby && placeHas(placesOf.get(project.id), nearby))
        rest.push(project);
    }
    return [shown.sort(compare), rest.sort(compare)];
  }, [activity, bounds, inArea, nearby, placesOf, searchHits, sort]);
  return {
    placesOf,
    matching,
    mapProjects,
    needle,
    searchHits,
    listed,
    /** Matches in `nearby` that the map's view leaves out, sorted alike. */
    offMap,
    /** Matches, or search hits, the map's view leaves out of the list. */
    outsideHits: bounds ? searchHits.length - listed.length : 0,
  };
}
