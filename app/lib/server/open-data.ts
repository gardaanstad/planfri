import "server-only";
import { getDb } from "../db/client";
import { project } from "../db/schema";
import { siteURL } from "../auth";
import type { Project } from "../data";
import { withSlug } from "../db/slugs";
import {
  filterOpenData,
  openDataFormats,
  parseOpenDataFilters,
  toCsv,
  toGeoJson,
  type OpenDataFormat,
} from "../open-data";
import { withProgrammes } from "../programmes";
import { withRecorded } from "./revisions";

/**
 * Every published project. The project table holds only what moderators
 * approved; suggestions, photos' uploaders and members live elsewhere.
 */
export async function readOpenProjects(): Promise<Project[]> {
  const rows = await getDb()
    .select({ data: project.data, recorded: project.recorded, slug: project.slug })
    .from(project);
  // A programme as the explorer reads it: its standing from its sections;
  // each project with how its budget and year have moved, and its slug.
  return withProgrammes(
    rows.map((row) => withSlug(withRecorded(row.data, row.recorded), row.slug)),
  );
}

export async function readOpenProject(id: string): Promise<Project | null> {
  return (await readOpenProjects()).find((item) => item.id === id) ?? null;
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
  if (params.has("bbox") && !filters.bounds)
    return Response.json(
      { error: "bbox må være vest,sør,øst,nord i grader." },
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
      "Cache-Control": "public, max-age=300, s-maxage=300, stale-while-revalidate=3600",
    },
  });
}

export function openDataOptions() {
  return new Response(null, { status: 204, headers: openDataCors });
}
