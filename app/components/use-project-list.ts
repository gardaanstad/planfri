"use client";
import { useMemo } from "react";
import { matchesCategories, type ListProject } from "../lib/data";
import type { ProjectActivity } from "../lib/community";
import { inPlace as placeHas, placesAt } from "../lib/places";
import { searchIds, searchIndex } from "../lib/search";
import { sectionsOf } from "../lib/programmes";
import { inOrder, programmeRows } from "../lib/project-order";

/**
 * The explorer's projects through its filters: those on the map, and those
 * in the list, sorted, where a programme's row stands for its sections.
 * The list holds the place "Sted" names, never the map's view: moving the
 * map leaves it as it is. Each step is memoized on its own inputs, so
 * re-sorting the list never redraws the map, and the reverse.
 */
export function useProjectList({
  projects,
  activity,
  query,
  status,
  category,
  sort,
  selectedId,
  place,
}: {
  projects: ListProject[];
  activity: Record<string, ProjectActivity>;
  query: string;
  status: string[];
  category: string[];
  sort: string;
  /** An open project stays on the map even when the filters leave it out. */
  selectedId: string | null;
  /** The list's place, "" for all of Norway. */
  place: string;
}) {
  const placesOf = useMemo(
    () =>
      new Map(
        projects.map((project) => [
          project.id,
          placesAt(project.center),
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
  // A search made (Enter, or a project picked from its results) narrows
  // the list and the map alike, so the map shows where what was found
  // lies; the list holds every hit, in the view or not.
  const searchHits = useMemo(() => {
    const ids = needle ? searchIds(searchIndex(projects), needle) : null;
    return ids ? matching.filter((project) => ids.has(project.id)) : matching;
  }, [matching, needle, projects]);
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
  const { sectionLists, rowOf } = useMemo(() => programmeRows(projects), [projects]);
  // Whether a project is in the list's place. A programme is wherever any
  // of its sections is.
  const inArea = useMemo(() => {
    const inside = (project: ListProject) =>
      !place || placeHas(placesOf.get(project.id), place);
    return (project: ListProject): boolean => {
      const sections = sectionLists.get(project.id);
      return sections?.length ? sections.some(inside) : inside(project);
    };
  }, [place, placesOf, sectionLists]);
  // A section is listed as its programme, once, there when any of its
  // matching parts is.
  const listed = useMemo(
    () => inOrder(searchHits.filter(inArea).map(rowOf), sort, activity, sectionLists),
    [activity, inArea, rowOf, searchHits, sectionLists, sort],
  );
  return {
    placesOf,
    matching,
    mapProjects,
    needle,
    searchHits,
    listed,
    /** Each programme's sections, by its id, as its row lists them. */
    sectionLists,
  };
}
