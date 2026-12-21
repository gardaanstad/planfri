import {
  categoryLabels,
  finishYear,
  isCategoryName,
  type ListStep,
  matchesCategories,
  type Point,
  type Project,
  projectHref,
  projectInBounds,
  projectPlace,
  slugify,
  statuses,
  statusOrder,
  unknownDeveloper,
  type Bounds,
} from "./data";
import { anyStatus, exploreSearch, parseExploreState } from "./explore-state";
import { categoryBySlug, placeBySlug } from "./landing";
import { inPlace, placesAt } from "./places";
import { searchIds, searchIndex } from "./search";
import { firstDate } from "./timeline";

/**
 * The licence the open data is published under, in one place: the export's
 * files, its headers and the "Åpne data" page all read it from here.
 *
 * ODbL, as OpenStreetMap's: drawings are snapped to OpenStreetMap while
 * they're drawn, so a project's shape may be derived from its data, and a
 * database derived from OpenStreetMap is shared on its terms.
 */
export const openDataLicence = {
  /** Short name, as the files and headers carry it. */
  name: "ODbL 1.0",
  /** The licence's text. */
  url: "https://opendatacommons.org/licenses/odbl/1-0/",
  /** What the page says about it. */
  text:
    "Dataene er tilgjengelige under Open Database License. Du kan kopiere, " +
    "bruke og bearbeide dem fritt, også kommersielt, så lenge du krediterer " +
    "Planfri og OpenStreetMap-bidragsyterne og deler databaser du lager av " +
    "dem på samme vilkår. Tegningene festes til OpenStreetMap mens de tegnes, " +
    "derfor samme lisens som OpenStreetMap.",
  /** The credit to give, wherever the data is used. */
  attribution: "© Planfri og OpenStreetMap-bidragsytere, ODbL",
} as const;

/** The export's two formats and where each is served. */
export const openDataFormats = {
  geojson: {
    label: "GeoJSON",
    path: "/api/data/prosjekter.geojson",
    file: "planfri-prosjekter.geojson",
    type: "application/geo+json; charset=utf-8",
  },
  csv: {
    label: "CSV",
    path: "/api/data/prosjekter.csv",
    file: "planfri-prosjekter.csv",
    type: "text/csv; charset=utf-8",
  },
} as const;
export type OpenDataFormat = keyof typeof openDataFormats;

/** What an export, or an embedded map, is narrowed to. */
export type OpenDataFilters = {
  query: string;
  status: string[];
  category: string[];
  /** A place's name, as "Sted" lists it (`Bergen`, `Vestland`). */
  place: string;
  /** Only projects with a part drawn inside it. */
  bounds: Bounds | null;
  /** Only these projects, by id (`id=a,b`). */
  ids: string[];
  /**
   * What was asked for that nothing goes by: a misspelt place, a status
   * there isn't. Nothing matches then, rather than everything.
   */
  unknown?: UnknownFilter[];
};
export type UnknownFilter = { name: "status" | "kategori" | "sted" | "bbox"; value: string };

/** `west,south,east,north` in degrees, the usual order for a bounding box. */
export function parseBbox(value: string | null): Bounds | null {
  const parts = (value ?? "").split(",").map(Number);
  if (parts.length !== 4 || !parts.every(Number.isFinite)) return null;
  const [west, south, east, north] = parts;
  if (
    Math.abs(south) > 90 ||
    Math.abs(north) > 90 ||
    Math.abs(west) > 180 ||
    Math.abs(east) > 180 ||
    south >= north ||
    west >= east
  )
    return null;
  return { west, south, east, north };
}

const degrees = (value: number) => Math.round(value * 1e5) / 1e5;
export const formatBbox = ({ west, south, east, north }: Bounds) =>
  [west, south, east, north].map(degrees).join(",");

const listed = (value: string | null) =>
  (value ?? "").split(",").map((part) => part.trim()).filter(Boolean);

/**
 * The explorer's filters (`q`, `status`, `kategori`, `sted`), `bbox` and
 * `id`, typed by hand as often as not: names are read whatever their case
 * and accents (`trøndelag`, `sykkel-og-gange`), and those there aren't are
 * told apart from none given (`unknown`).
 */
export function parseOpenDataFilters(
  params: Pick<URLSearchParams, "get">,
): OpenDataFilters {
  const unknown: UnknownFilter[] = [];
  const known = <T,>(name: UnknownFilter["name"], value: string, found: T | undefined): T[] => {
    if (found !== undefined) return [found];
    unknown.push({ name, value });
    return [];
  };
  // As the explorer writes them.
  const status = params.get("status");
  const any = status?.trim().toLowerCase() === anyStatus;
  const place = params.get("sted")?.trim() ?? "";
  const bbox = params.get("bbox")?.trim() ?? "";
  const state = parseExploreState({
    get: (name) => {
      if (name === "status")
        return status === null || any
          ? null
          : listed(status)
              .flatMap((value) =>
                known("status", value, statusOrder.find((other) => other === value.toLowerCase())),
              )
              .join(",");
      if (name === "kategori")
        return listed(params.get("kategori"))
          .flatMap((value) =>
            known("kategori", value, isCategoryName(value) ? value : categoryBySlug(slugify(value))),
          )
          .join(",");
      return params.get(name);
    },
  });
  const bounds = parseBbox(bbox);
  if (bbox && !bounds) unknown.push({ name: "bbox", value: bbox });
  return {
    query: state.query.trim(),
    status: state.status,
    category: state.category,
    place: place ? (known("sted", place, placeBySlug(slugify(place)))[0]?.name ?? "") : "",
    bounds,
    ids: listed(params.get("id")),
    ...(unknown.length > 0 && { unknown }),
  };
}

const filterNames: Record<UnknownFilter["name"], string> = {
  status: "Ukjent status",
  kategori: "Ukjent kategori",
  sted: "Ukjent sted",
  bbox: "Ugyldig utsnitt",
};
const filterHelp: Record<UnknownFilter["name"], string> = {
  status: `Bruk ${statusOrder.join(", ")}.`,
  kategori: "Kategoriene står på /kategorier.",
  sted: "Fylkene og byene står på /steder.",
  bbox: "bbox må være vest,sør,øst,nord i grader.",
};
/** What was asked for that there isn't, and what there is, as a sentence or two. */
export function unknownFilterText(unknown: UnknownFilter[]) {
  return unknown
    .map(({ name, value }) => `${filterNames[name]}: «${value}». ${filterHelp[name]}`)
    .join(" ");
}

/** The query string ("?…", or "") an export or embed takes for filters. */
export function openDataSearch(filters: Partial<OpenDataFilters>) {
  const search = new URLSearchParams(
    exploreSearch({
      query: filters.query ?? "",
      status: filters.status ?? [],
      category: filters.category ?? [],
      sort: "current",
      view: null,
    }),
  );
  if (filters.place) search.set("sted", filters.place);
  if (filters.bounds) search.set("bbox", formatBbox(filters.bounds));
  if (filters.ids?.length) search.set("id", filters.ids.join(","));
  const text = search.toString().replaceAll("%2C", ",");
  return text ? `?${text}` : "";
}

/** The projects meeting the filters, by title. */
export function filterOpenData(projects: Project[], filters: OpenDataFilters) {
  if (filters.unknown?.length) return [];
  // Searched as the explorer's list is, so a download holds what it shows.
  const found = filters.query.trim() ? searchIds(searchIndex(projects), filters.query) : null;
  return projects
    .filter(
      (project) =>
        (filters.ids.length === 0 || filters.ids.includes(project.id)) &&
        (filters.status.length === 0 || filters.status.includes(project.status)) &&
        matchesCategories(project.categories, filters.category) &&
        (!found || found.has(project.id)) &&
        (!filters.place ||
          inPlace(placesAt(project.center), filters.place)) &&
        (!filters.bounds || projectInBounds(project, filters.bounds)),
    )
    .sort((a, b) => a.title.localeCompare(b.title, "nb"));
}

/**
 * A timeline as one field: each step `phase:date` (`shelved` for a proposal
 * set aside, the date left off while unknown), `;` between, `*` after the
 * one it's in: `proposed:2005;planned:2010;shelved:2015*`.
 */
export function timelineText(steps: readonly ListStep[]) {
  return steps
    .map(
      (step) =>
        `${step.shelved ? "shelved" : step.phase}${step.date ? `:${step.date}` : ""}${step.now ? "*" : ""}`,
    )
    .join(";");
}

/** A project's public fields, flat, as both formats carry them. */
export type OpenDataRecord = {
  id: string;
  title: string;
  url: string;
  city: string;
  district: string;
  place: string;
  categories: string[];
  status: string;
  status_label: string;
  shelved: boolean;
  /** Ferdig: the year it's done or due. */
  year: string;
  proposed_from: string;
  planned_from: string;
  construction_from: string;
  /** Every step, in order: `phase:date`, `;` between, `*` on where it is now. */
  timeline: string;
  developer: string;
  budget_nok: number | null;
  website: string;
  updated: string;
  lat: number;
  lng: number;
};

/** What each field holds, for the "Åpne data" page. */
export const openDataFields: [keyof OpenDataRecord, string][] = [
  ["id", "Prosjektets faste ID, som i adressen på Planfri."],
  ["title", "Navnet på prosjektet."],
  ["url", "Prosjektsiden på Planfri."],
  ["city", "By eller fylke."],
  ["district", "Bydel eller område, når det er oppgitt."],
  ["place", "Bydel og by som de vises på siden."],
  ["categories", "Kategorier. En liste i GeoJSON, skilt med «; » i CSV."],
  ["status", "proposed, planned, construction eller completed."],
  ["status_label", "Status på norsk: Foreslått, Planlegges, Under bygging eller Ferdigstilt."],
  ["shelved", "Lagt på is: et forslag som er satt til side."],
  ["year", "Året prosjektet er eller blir ferdig. Tomt for forslag."],
  ["proposed_from", "Når prosjektet først ble foreslått (år eller år-måned)."],
  ["planned_from", "Når planleggingen først startet."],
  ["construction_from", "Når byggingen først startet, eller skal starte."],
  [
    "timeline",
    "Hele tidslinjen i rekkefølge, skilt med «;»: hver fase som fase:dato (proposed, shelved for et forslag lagt på is, planned, construction, completed), datoen år eller år-måned, utelatt når den ikke er kjent. Fasen prosjektet er i nå er merket med *. En fase kan komme flere ganger, som proposed:2005;planned:2010;shelved:2015*.",
  ],
  ["developer", "Utvikler, når den er kjent."],
  ["budget_nok", "Budsjett i hele kroner, når det er kjent."],
  ["website", "Prosjektets egen nettside."],
  ["updated", "Sist endret på Planfri (ISO 8601)."],
  ["lat", "Breddegrad for prosjektets midtpunkt (bare i CSV)."],
  ["lng", "Lengdegrad for prosjektets midtpunkt (bare i CSV)."],
];

const coordinate = (value: number) => Math.round(value * 1e6) / 1e6;

/**
 * Only what the project's page shows anyone: no photos (their credits and
 * terms are each photographer's), comments, contributors or suggestions.
 */
export function openDataRecord(project: Project, site: string): OpenDataRecord {
  return {
    id: project.id,
    title: project.title,
    url: new URL(projectHref(project.id, project.slug), site).href,
    city: project.city,
    district: project.district !== project.city ? project.district : "",
    place: projectPlace(project),
    categories: categoryLabels(project.categories),
    status: project.status,
    status_label: statuses[project.status].label,
    shelved: project.status === "proposed" && Boolean(project.shelved),
    year: finishYear(project),
    proposed_from: firstDate(project.timeline, "proposed"),
    planned_from: firstDate(project.timeline, "planned"),
    construction_from: firstDate(project.timeline, "construction"),
    timeline: timelineText(project.timeline),
    developer: project.developer !== unknownDeveloper ? project.developer : "",
    budget_nok: project.budget ?? null,
    website: project.website ?? "",
    updated: project.updated,
    lat: coordinate(project.center[0]),
    lng: coordinate(project.center[1]),
  };
}

const lngLat = ([lat, lng]: Point) => [coordinate(lng), coordinate(lat)];

/** The drawing in GeoJSON's order, lng before lat; a point when there is none. */
export function openDataGeometry(project: Project) {
  const points = project.geometry;
  if (project.geometryType === "area" && points.length >= 3) {
    const ring = points.map(lngLat);
    return { type: "Polygon" as const, coordinates: [[...ring, ring[0]]] };
  }
  if (points.length >= 2)
    return { type: "LineString" as const, coordinates: points.map(lngLat) };
  return { type: "Point" as const, coordinates: lngLat(project.center) };
}

export function toGeoJson(projects: Project[], site: string) {
  return {
    type: "FeatureCollection" as const,
    licence: openDataLicence.name,
    attribution: openDataLicence.attribution,
    features: projects.map((project) => {
      // The drawing says where it is; the centre is CSV's.
      const properties: Partial<OpenDataRecord> = openDataRecord(project, site);
      delete properties.lat;
      delete properties.lng;
      return {
        type: "Feature" as const,
        id: project.id,
        geometry: openDataGeometry(project),
        properties,
      };
    }),
  };
}

const csvColumns = openDataFields.map(([field]) => field);

/** A cell, quoted when it must be; text a spreadsheet would run as a formula is kept as text. */
function csvCell(value: OpenDataRecord[keyof OpenDataRecord]) {
  const text = Array.isArray(value)
    ? value.join("; ")
    : value === null
      ? ""
      : String(value);
  const safe = typeof value === "string" && /^[=+@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** RFC 4180, with a byte-order mark so spreadsheets read it as UTF-8. */
export function toCsv(projects: Project[], site: string) {
  const rows = projects.map((project) => {
    const record = openDataRecord(project, site);
    return csvColumns.map((column) => csvCell(record[column])).join(",");
  });
  return `﻿${[csvColumns.join(","), ...rows].join("\r\n")}\r\n`;
}
