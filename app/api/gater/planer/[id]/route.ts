import { taggedJson } from "@/app/lib/server/http";
import { sentDrawing } from "@/app/lib/server/plan-drawings";
import { projectSnapshot } from "@/app/lib/server/project-snapshot";

/**
 * What one project has drawn on the map, as `/api/gater/planer` names it
 * (`?v=`): asked for as the map comes near it. By that name it never
 * changes, and is cached for good; else it's read again each time.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  let id = "";
  try {
    id = decodeURIComponent((await params).id);
  } catch {
    /* A stray `%`: no project's. */
  }
  const project = (await projectSnapshot()).projects.find((one) => one.id === id);
  const drawing = project && sentDrawing(project);
  if (!drawing) return Response.json({ error: "Karttegningen finnes ikke." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  if (new URL(request.url).searchParams.get("v") !== drawing.v) return taggedJson(request, `"${drawing.v}"`, () => drawing.json);
  return new Response(drawing.json, { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=31536000, immutable" } });
}
