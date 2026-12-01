import type { MetadataRoute } from "next";
import { siteURL } from "./lib/auth";
import { hasPhoto, projectHref } from "./lib/data";
import {
  categoriesWithProjects,
  categoryHref,
  placeHref,
  placesWithProjects,
} from "./lib/landing";
import { profileHref } from "./lib/profiles";
import { readOpenProjects } from "./lib/server/open-data";
import { readProfileDates } from "./lib/server/share";

// Read per request, so a new project is listed at once.
export const dynamic = "force-dynamic";

/**
 * The front page, every project's page with its photo, every place's and
 * category's page, members' profiles with comments, and Åpne data.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = siteURL();
  const at = (path: string) => new URL(path, origin).href;
  const [projects, profiles] = await Promise.all([
    readOpenProjects(),
    readProfileDates(),
  ]);
  const newest = projects.reduce(
    (latest, { updated }) => (updated > latest ? updated : latest),
    "",
  );
  return [
    {
      url: at("/"),
      lastModified: newest || undefined,
      changeFrequency: "daily",
      priority: 1,
    },
    ...projects.map((project) => ({
      url: at(projectHref(project.id, project.slug)),
      lastModified: project.updated || undefined,
      changeFrequency: "weekly" as const,
      priority: 0.8,
      ...(hasPhoto(project) && { images: [at(project.image)] }),
    })),
    ...placesWithProjects(projects).map((place) => ({
      url: at(placeHref(place.name)),
      lastModified: newest || undefined,
      changeFrequency: "weekly" as const,
      priority: 0.6,
    })),
    ...categoriesWithProjects(projects).map((category) => ({
      url: at(categoryHref(category)),
      lastModified: newest || undefined,
      changeFrequency: "weekly" as const,
      priority: 0.6,
    })),
    { url: at("/apne-data"), changeFrequency: "monthly", priority: 0.4 },
    ...profiles.map(({ username, updated }) => ({
      url: at(profileHref(username)),
      lastModified: updated || undefined,
      changeFrequency: "weekly" as const,
      priority: 0.3,
    })),
  ];
}
