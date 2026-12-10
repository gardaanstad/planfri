import { readOpenProjects } from "../../lib/server/open-data";
import { shortPoint } from "../../lib/server/project-snapshot";

/**
 * What the pages' search reads to suggest as it's typed (`SiteSearch`):
 * each project's name, place, categories, developer and standing, and its
 * address; fresh for five minutes, as the export is.
 */
export async function GET() {
  const projects = (await readOpenProjects()).map((project) => ({
    id: project.id,
    slug: project.slug,
    title: project.title,
    city: project.city,
    district: project.district,
    categories: project.categories,
    developer: project.developer,
    status: project.status,
    center: shortPoint(project.center),
  }));
  return Response.json(projects, {
    headers: { "Cache-Control": "public, max-age=300, s-maxage=300, stale-while-revalidate=3600" },
  });
}
