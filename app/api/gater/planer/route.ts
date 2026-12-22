import { conditionalJson } from "@/app/lib/server/http";
import { projectSnapshot } from "@/app/lib/server/project-snapshot";
import { type StreetPlans, hasLayout, layoutOf, sectionLetter } from "@/app/lib/street";

/**
 * Every street project's planned layouts, for Gatebilde's "Planlagt": its
 * line, its sections' planned strips and cuts, today's they're compared with
 * where one's pressed, and its planned intersections (otherwise only in its
 * own record). Tagged by what it holds.
 */
export async function GET(request: Request) {
  const { projects } = await projectSnapshot();
  const plans: StreetPlans = projects.flatMap(({ id, title, geometryType, geometry, crossSections, junctions: all }) => {
    // Laid along its line, by their letters as the project's page shows them; an area's intersections stand alone.
    const line = geometryType === "line" && geometry.length > 1 ? geometry : [];
    const sections = (line.length ? (crossSections ?? []) : [])
      .filter(hasLayout)
      .flatMap((section, index) => {
        const { id, at, bearing, from, before, beforeDecks, after, afterDecks } = section;
        return layoutOf(section, "after") ? [{ id, letter: sectionLetter(index), at, bearing, from, before, beforeDecks, after, afterDecks }] : [];
      });
    const junctions = (all ?? []).flatMap(({ id, at, after }) => (after ? [{ id, at, after }] : []));
    return sections.length || junctions.length ? [{ projectId: id, title, line, sections, junctions }] : [];
  });
  return conditionalJson(request, plans);
}
