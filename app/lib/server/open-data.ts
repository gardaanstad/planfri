import "server-only";
import { siteURL } from "../auth";
import type { Project } from "../data";
import {
  filterOpenData,
  openDataFormats,
  parseOpenDataFilters,
  toCsv,
  toGeoJson,
  type OpenDataFormat,
  unknownFilterText,
} from "../open-data";
import { projectSnapshot } from "./project-snapshot";

/**
 * Every published project. The project table holds only what moderators
 * approved; suggestions, photos' uploaders and members live elsewhere. A
 * programme as the explorer reads it: its standing from its sections; each
 * project with how its budget and year have moved, and its slug. Shared:
 * never changed by its readers.
 */
export async function readOpenProjects(): Promise<Project[]> {
  return (await projectSnapshot()).open();
}

export async function readOpenProject(id: string): Promise<Project | null> {
  return (await projectSnapshot()).openProject(id) ?? null;
}

/** Anyone may read the export, from any site. */
export const openDataCors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Max-Age": "86400",
};

/** The export in one format, narrowed by the request's query string. */
export async function openDataResponse(request: Request, format: OpenDataFormat) {
  const params = new URL(request.url).searchParams;
  const filters = parseOpenDataFilters(params);
  // Rather than every project, or none without a word as to why.
  if (filters.unknown)
    return Response.json(
      { error: unknownFilterText(filters.unknown) },
      { status: 400, headers: openDataCors },
    );
  const projects = filterOpenData(await readOpenProjects(), filters);
  const site = siteURL();
  const { type, file } = openDataFormats[format];
  const body =
    format === "csv"
      ? toCsv(projects, site)
      : JSON.stringify(toGeoJson(projects, site));
  return new Response(body, {
    headers: {
      ...openDataCors,
      "Content-Type": type,
      "Content-Disposition": `inline; filename="${file}"`,
      // Projects change a few times a day: five minutes fresh, then served
      // while a new copy is fetched.
      "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
    },
  });
}

export function openDataOptions() {
  return new Response(null, { status: 204, headers: openDataCors });
}
