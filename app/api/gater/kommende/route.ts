import { z } from "zod";
import { api, HttpError, json, requireUser } from "@/app/lib/server/http";
import { projectSnapshot } from "@/app/lib/server/project-snapshot";
import { readComingRoads } from "@/app/lib/server/streets";
import { isBuiltAsRoad } from "@/app/lib/street";

const box = z.tuple([z.coerce.number().min(57).max(72), z.coerce.number().min(4).max(32), z.coerce.number().min(57).max(72), z.coerce.number().min(4).max(32)]);

/**
 * OpenStreetMap's roads under construction and proposed inside a box
 * (`?b=south,west,north,east`), for a member who draws a project's roads;
 * and the other projects' lines there, whose roads some of them are.
 */
export function GET(request: Request) {
  return api(async () => {
    await requireUser(request);
    const asked = box.safeParse((new URL(request.url).searchParams.get("b") ?? "").split(","));
    if (!asked.success) throw new HttpError(400, "Ukjent område.");
    const ways = await readComingRoads(asked.data);
    if (!ways) throw new HttpError(503, "OpenStreetMap svarer ikke akkurat nå.");
    const [south, west, north, east] = asked.data;
    const { projects } = await projectSnapshot();
    const beside = projects
      .filter((project) => isBuiltAsRoad(project) && project.geometry.some(([lat, lng]) => lat > south && lat < north && lng > west && lng < east))
      .map(({ id, title, geometry }) => ({ id, title, line: geometry }));
    return json({ ways, beside });
  });
}
