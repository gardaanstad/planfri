import {
  categoryLabels,
  finishYear,
  hasPhoto,
  type Project,
  projectAddedAt,
  projectHref,
  projectPlace,
  unknownDeveloper,
} from "./data";
import { placeHref, placesOf } from "./landing";
import { openDataFormats, openDataLicence } from "./open-data";
import { shareDescription, shareImagePath, shareStatus, siteDescription, siteName } from "./share";

/**
 * Schema.org descriptions of the pages, as JSON-LD: what search engines and
 * other machines read beside the page. Each names the site by `@id`, so
 * they join up into one graph.
 */
type Node = Record<string, unknown>;

const absolute = (site: string, path: string) => new URL(path, site).href;
const websiteId = (site: string) => `${absolute(site, "/")}#website`;
const organizationId = (site: string) => `${absolute(site, "/")}#organization`;

function organization(site: string): Node {
  return {
    "@type": "Organization",
    "@id": organizationId(site),
    name: siteName,
    url: absolute(site, "/"),
    logo: absolute(site, "/icon.svg"),
  };
}

export const graph = (...nodes: Node[]) => ({
  "@context": "https://schema.org",
  "@graph": nodes,
});

/** The front page: the site, its publisher, and its search. */
export function siteGraph(site: string) {
  return graph(
    {
      "@type": "WebSite",
      "@id": websiteId(site),
      url: absolute(site, "/"),
      name: siteName,
      description: siteDescription,
      inLanguage: "nb-NO",
      publisher: { "@id": organizationId(site) },
      potentialAction: {
        "@type": "SearchAction",
        target: {
          "@type": "EntryPoint",
          urlTemplate: `${absolute(site, "/")}?q={search_term_string}`,
        },
        "query-input": "required name=search_term_string",
      },
    },
    organization(site),
  );
}

type Crumb = { name: string; path: string };

function breadcrumbs(site: string, id: string, crumbs: Crumb[]): Node {
  return {
    "@type": "BreadcrumbList",
    "@id": id,
    itemListElement: [{ name: siteName, path: "/" }, ...crumbs].map(
      (crumb, index) => ({
        "@type": "ListItem",
        position: index + 1,
        name: crumb.name,
        item: absolute(site, crumb.path),
      }),
    ),
  };
}

const property = (name: string, value: string | number, unitCode?: string) => ({
  "@type": "PropertyValue",
  name,
  value,
  ...(unitCode && { unitCode }),
});

/**
 * A project's page: the page, the project as a place (where it is, what it
 * is, where it stands), and the way to it from its county and city.
 */
export function projectGraph(project: Project, site: string) {
  const url = absolute(site, projectHref(project.id, project.slug));
  // Its city, if it's in one, then its county.
  const places = placesOf(project);
  const county = places.at(-1);
  const city = places.length > 1 ? places[0] : undefined;
  const year = finishYear(project);
  const developer =
    project.developer && project.developer !== unknownDeveloper
      ? project.developer
      : "";
  const about = project.description.split(/\n\s*\n/)[0].trim();
  return graph(
    {
      "@type": "WebPage",
      "@id": url,
      url,
      name: `${project.title} · ${siteName}`,
      description: shareDescription(project),
      inLanguage: "nb-NO",
      isPartOf: { "@id": websiteId(site) },
      datePublished: projectAddedAt(project),
      dateModified: project.updated,
      primaryImageOfPage: {
        "@type": "ImageObject",
        url: absolute(site, shareImagePath(project)),
      },
      breadcrumb: { "@id": `${url}#breadcrumb` },
      about: { "@id": `${url}#prosjekt` },
    },
    {
      "@type": "Place",
      "@id": `${url}#prosjekt`,
      name: project.title,
      ...(about && { description: about }),
      ...(project.website && { url: project.website, sameAs: project.website }),
      ...(hasPhoto(project) && { image: absolute(site, project.image) }),
      geo: {
        "@type": "GeoCoordinates",
        latitude: project.center[0],
        longitude: project.center[1],
      },
      address: {
        "@type": "PostalAddress",
        addressLocality: projectPlace(project),
        ...(county && { addressRegion: county.name }),
        addressCountry: "NO",
      },
      additionalProperty: [
        property("Status", shareStatus(project)),
        ...categoryLabels(project.categories).map((name) => property("Kategori", name)),
        ...(year ? [property("Ferdig", year)] : []),
        ...(project.budget ? [property("Budsjett", project.budget, "NOK")] : []),
        ...(developer ? [property("Utvikler", developer)] : []),
      ],
    },
    breadcrumbs(site, `${url}#breadcrumb`, [
      ...[county, city]
        .filter((place) => place !== undefined)
        .map((place) => ({ name: place.name, path: placeHref(place.name) })),
      { name: project.title, path: projectHref(project.id, project.slug) },
    ]),
  );
}

/** An entry (a place, a category, a developer, a plan): its projects, in order, and the way to it. */
export function collectionGraph({
  site,
  path,
  title,
  description,
  crumbs,
  projects,
}: {
  site: string;
  path: string;
  title: string;
  description: string;
  crumbs: Crumb[];
  projects: Pick<Project, "id" | "slug" | "title">[];
}) {
  const url = absolute(site, path);
  return graph(
    {
      "@type": "CollectionPage",
      "@id": url,
      url,
      name: title,
      description,
      inLanguage: "nb-NO",
      isPartOf: { "@id": websiteId(site) },
      breadcrumb: { "@id": `${url}#breadcrumb` },
      mainEntity: {
        "@type": "ItemList",
        numberOfItems: projects.length,
        itemListElement: projects.map((project, index) => ({
          "@type": "ListItem",
          position: index + 1,
          name: project.title,
          url: absolute(site, projectHref(project.id, project.slug)),
        })),
      },
    },
    breadcrumbs(site, `${url}#breadcrumb`, crumbs),
  );
}

/** Åpne data: the export as a dataset, for dataset search engines. */
export function datasetGraph(site: string) {
  return graph(
    {
      "@type": "Dataset",
      "@id": `${absolute(site, "/apne-data")}#dataset`,
      name: "Infrastruktur- og byutviklingsprosjekter i Norge",
      alternateName: `${siteName}: prosjekter`,
      description:
        "Vei, jernbane, T-bane, trikk, sykkelveier, byutvikling, energi og vann " +
        "i hele Norge: hvert prosjekts status, faser, år, utvikler, budsjett " +
        "og tegning på kartet, slik de vises på Planfri.",
      url: absolute(site, "/apne-data"),
      inLanguage: "nb-NO",
      isAccessibleForFree: true,
      license: openDataLicence.url,
      creditText: openDataLicence.attribution,
      creator: organization(site),
      spatialCoverage: {
        "@type": "Place",
        name: "Norge",
        geo: { "@type": "GeoShape", box: "57.9 4.4 71.2 31.2" },
      },
      keywords: [
        "infrastruktur",
        "byutvikling",
        "samferdsel",
        "jernbane",
        "vei",
        "kollektivtransport",
        "Norge",
      ],
      distribution: Object.values(openDataFormats).map((format) => ({
        "@type": "DataDownload",
        name: format.label,
        encodingFormat: format.type.split(";")[0],
        contentUrl: absolute(site, format.path),
      })),
    },
  );
}

/** The script tag's text: JSON that can't close the tag it's in. */
export const jsonLdText = (data: unknown) =>
  JSON.stringify(data).replace(/</g, "\\u003c");
