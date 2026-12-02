import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import ProjectCollection, { collectionSummary } from "../../components/project-collection";
import { siteURL } from "../../lib/auth";
import {
  inPlacePage,
  placeBySlug,
  placeHeadline,
  placeHref,
  placesWithProjects,
} from "../../lib/landing";
import { pageMetadata, siteName } from "../../lib/share";
import { collectionGraph } from "../../lib/structured-data";
import { readOpenProjects } from "../../lib/server/open-data";
import { textLink } from "../../lib/ui";

type Props = { params: Promise<{ slug: string }> };

/** A place and its projects, by title; none for a place without any. */
const readPlace = cache(async (slug: string) => {
  const place = placeBySlug(slug);
  if (!place) return null;
  const all = await readOpenProjects();
  const projects = all
    .filter((project) => inPlacePage(project, place))
    .sort((a, b) => a.title.localeCompare(b.title, "nb"));
  return projects.length ? { place, projects, all } : null;
});

const descriptionOf = (name: string, summary: string) =>
  `Byutviklingsprosjekter, vei, bane, kollektiv og sykkel i ${name}. ${summary} Se status, når de står ferdige, budsjett og kart.`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = await readPlace((await params).slug);
  if (!found) notFound();
  const { place, projects } = found;
  return pageMetadata({
    title: `${placeHeadline(place.name)} · ${siteName}`,
    description: descriptionOf(place.name, collectionSummary(projects)),
    path: placeHref(place.name),
  });
}

/** `/sted/bergen`: a county's or a city's projects. */
export default async function PlacePage({ params }: Props) {
  const found = await readPlace((await params).slug);
  if (!found) notFound();
  const { place, projects, all } = found;
  const withProjects = placesWithProjects(all);
  const county = place.county ? withProjects.find((item) => item.name === place.county) : undefined;
  const cities = withProjects.filter((item) => item.county === place.name);
  const summary = collectionSummary(projects);
  return (
    <ProjectCollection
      title={placeHeadline(place.name)}
      intro={`Boliger, byrom, veier, baner og annen infrastruktur som planlegges og bygges i ${place.name}: hvor langt hvert prosjekt har kommet, når det skal stå ferdig og hva det koster.`}
      mapHref={`/?sted=${encodeURIComponent(place.name)}`}
      projects={projects}
      groups={
        cities.length
          ? [
              {
                title: `Byer i ${place.name}`,
                links: cities.map((city) => ({
                  name: city.name,
                  href: placeHref(city.name),
                  count: all.filter((project) => inPlacePage(project, city)).length,
                })),
              },
            ]
          : []
      }
      others={{
        title: "Andre steder",
        links: withProjects
          .filter((item) => item.name !== place.name)
          .map((item) => ({ name: item.name, href: placeHref(item.name) })),
      }}
      structuredData={collectionGraph({
        site: siteURL(),
        path: placeHref(place.name),
        title: placeHeadline(place.name),
        description: descriptionOf(place.name, summary),
        crumbs: [
          ...(county ? [{ name: county.name, path: placeHref(county.name) }] : []),
          { name: place.name, path: placeHref(place.name) },
        ],
        projects,
      })}
    />
  );
}
