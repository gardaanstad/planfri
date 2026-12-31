import { conditionalJson } from "@/app/lib/server/http";
import { sentDrawing } from "@/app/lib/server/plan-drawings";
import { projectSnapshot } from "@/app/lib/server/project-snapshot";
import { type StreetPlans, layoutOf } from "@/app/lib/street";

/**
 * Every street project's planned layouts, which the map draws in place of
 * its line close in: its line and its sections' planned strips and cuts.
 * Of what's drawn on the map only where it lies and what it's asked for by,
 * as one's drawing may take as much as all the sections. Tagged by what it
 * holds.
 */
export async function GET(request: Request) {
  const { projects } = await projectSnapshot();
  const plans: StreetPlans = projects.flatMap((project) => {
    const { id, title, geometryType, geometry, crossSections } = project;
    const line = geometryType === "line" && geometry.length > 1 ? geometry : [];
    const sections = (line.length ? (crossSections ?? []) : []).flatMap((section) => {
      const { id, at, bearing, from, after, afterDecks } = section;
      return layoutOf(section, "after") && !section.drawn ? [{ id, at, bearing, from, after, afterDecks }] : [];
    });
    const drawing = sentDrawing(project);
    return sections.length || drawing ? [{ projectId: id, title, line, sections, ...(drawing && { drawn: { box: drawing.box, v: drawing.v } }) }] : [];
  });
  return conditionalJson(request, plans);
}
