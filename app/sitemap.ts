import type { MetadataRoute } from "next";
import { siteURL } from "./lib/auth";
import { projectHref } from "./lib/data";
import { readProjectDates } from "./lib/server/share";

// Read per request, so a new project is listed at once.
export const dynamic = "force-dynamic";

/** The front page and every project's page. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = siteURL();
  const projects = await readProjectDates();
  const newest = projects.reduce(
    (latest, { updated }) => (updated > latest ? updated : latest),
    "",
  );
  return [
    {
      url: `${origin}/`,
      lastModified: newest || undefined,
      changeFrequency: "daily",
      priority: 1,
    },
    ...projects.map(({ id, updated }) => ({
      url: `${origin}${projectHref(id)}`,
      lastModified: updated || undefined,
      changeFrequency: "weekly" as const,
      priority: 0.8,
    })),
  ];
}
