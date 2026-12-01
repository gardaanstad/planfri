import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import ProjectCollection, { collectionSummary } from "../../components/project-collection";
import { siteURL } from "../../lib/auth";
import { inPlacePage, placeBySlug, placeHref, placesWithProjects } from "../../lib/landing";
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

const titleOf = (name: string) => `Infrastruktur og byutvikling i ${name}`;
const descriptionOf = (name: string, summary: string) =>
  `${summary} Følg vei, bane, kollektiv, sykkel og byutvikling i ${name}: status, år, budsjett og kart.`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = await readPlace((await params).slug);
  if (!found) notFound();
  const { place, projects } = found;
  return pageMetadata({
    title: `${titleOf(place.name)} · ${siteName}`,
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
      kicker={
        county ? (
          <>
            By i{" "}
            <a href={placeHref(county.name)} className={textLink}>
              {county.name}
            </a>
          </>
        ) : place.kind === "county" ? "Fylke" : "By"
      }
      title={place.name}
      intro={`${summary} Her er prosjektene innen samferdsel, byutvikling og annen infrastruktur i ${place.name} som følges på ${siteName}.`}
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
        title: titleOf(place.name),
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
