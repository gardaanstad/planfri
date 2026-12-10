import type { Sitemap } from "../server/metadata-routes";
import { siteURL } from "./lib/auth";
import { hasPhoto, projectHref } from "./lib/data";
import {
  categoriesWithProjects,
  categoryHref,
  placeHref,
  placesWithProjects,
} from "./lib/landing";
import { profileHref } from "./lib/profiles";
import { developerHref, developersOf } from "./lib/developers";
import { planHref, plansOf } from "./lib/plans";
import { readOpenProjects } from "./lib/server/open-data";
import { readProfileDates } from "./lib/server/share";

/**
 * The front page, every project's page with its photo, every place's,
 * category's, developer's and plan's page, the map and the overviews,
 * members' profiles with comments, and Åpne data.
 */
export default async function sitemap(): Promise<Sitemap> {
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
    ...developersOf(projects).map((developer) => ({
      url: at(developerHref(developer.name)),
      lastModified: newest || undefined,
      changeFrequency: "weekly" as const,
      priority: 0.6,
    })),
    ...plansOf(projects).map((plan) => ({
      url: at(planHref(plan.name)),
      lastModified: newest || undefined,
      changeFrequency: "weekly" as const,
      priority: 0.6,
    })),
    ...["/kart", "/tall", "/naer-meg", "/horinger", "/apner-i-ar", "/sist-endret", "/byggestart", "/overskridelser", "/utviklere", "/planer"].map(
      (path) => ({
        url: at(path),
        lastModified: newest || undefined,
        changeFrequency: "daily" as const,
        priority: 0.5,
      }),
    ),
    { url: at("/apne-data"), changeFrequency: "monthly", priority: 0.4 },
    ...profiles.map(({ username, updated }) => ({
      url: at(profileHref(username)),
      lastModified: updated || undefined,
      changeFrequency: "weekly" as const,
      priority: 0.3,
    })),
  ];
}
