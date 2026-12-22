import { conditionalJson } from "@/app/lib/server/http";
import { projectSnapshot } from "@/app/lib/server/project-snapshot";
import { type StreetPlans, layoutOf } from "@/app/lib/street";

/**
 * Every street project's planned layouts, which the map draws in place of
 * its line close in: its line, its sections' planned strips and cuts, and
 * its planned intersections (otherwise only in its own record). Tagged by
 * what it holds.
 */
export async function GET(request: Request) {
  const { projects } = await projectSnapshot();
  const plans: StreetPlans = projects.flatMap(({ id, title, geometryType, geometry, crossSections, junctions: all }) => {
    // Laid along its line; an area's intersections stand alone.
    const line = geometryType === "line" && geometry.length > 1 ? geometry : [];
    const sections = (line.length ? (crossSections ?? []) : []).flatMap((section) => {
      const { id, at, bearing, from, after, afterDecks } = section;
      return layoutOf(section, "after") ? [{ id, at, bearing, from, after, afterDecks }] : [];
    });
    const junctions = (all ?? []).flatMap(({ id, at, after }) => (after ? [{ id, at, after }] : []));
    return sections.length || junctions.length ? [{ projectId: id, title, line, sections, junctions }] : [];
  });
  return conditionalJson(request, plans);
}
