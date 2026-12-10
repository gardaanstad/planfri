import { findRouteProject, mapProjectPrefix, type Project } from "./data";

/** The explorer's list and map, under the front page. */
export const mapPath = "/kart";

/**
 * The map with a filter or a view in its address: `/kart?sted=Bergen`.
 * Commas stay as they are, as the explorer writes them.
 */
export function mapHref(params: Record<string, string | undefined> = {}) {
  const search = new URLSearchParams(
    Object.entries(params).filter((entry): entry is [string, string] => !!entry[1]),
  )
    .toString()
    .replaceAll("%2C", ",");
  return search ? `${mapPath}?${search}` : mapPath;
}

/** The map framed on all of Norway, whatever view this browser left last: the pages' way in. */
export const norwayMapHref = `${mapPath}?sted=Norge`;

/**
 * Whether path segments name an explorer view: the list (`/kart`), a
 * project beside the map (`/kart/prosjekt/<slug>`), `/forslag` or
 * `/profil/<username>`. The front page (`/`) and a project's page
 * (`/prosjekt/<slug>`) are pages of their own.
 */
export function isExplorerPath([first, ...rest]: string[]) {
  if (first === undefined) return false;
  if (first === "kart") return rest.length === 0 || (rest[0] === "prosjekt" && rest.length === 2);
  if (first === "forslag") return rest.length === 0;
  return first === "profil" && rest.length === 1;
}

/**
 * The id of the project a pathname opens, named by its slug. Unknown, it's
 * the address's own, which no project has.
 */
export function routeProjectId(
  pathname: string,
  projects: Pick<Project, "id" | "slug">[],
) {
  const param = routeParam(pathname, mapProjectPrefix);
  if (param === undefined) return undefined;
  return findRouteProject(param, projects)?.id ?? param;
}

/** The segments of a pathname such as `/prosjekt/akerselva`. */
export const pathSegments = (pathname: string) =>
  pathname.split("/").filter(Boolean);

/** The decoded id after a route prefix such as "/prosjekt/", if on that route. */
export function routeParam(pathname: string, prefix: string) {
  return pathname.startsWith(prefix)
    ? decodeURIComponent(pathname.slice(prefix.length).split("/")[0])
    : undefined;
}

/**
 * What the explorer reads from the front page's address, from before the
 * list moved to `/kart`: a link shared then (`/?sted=Bergen`) is sent on
 * there.
 */
export const explorerParams = ["q", "status", "kategori", "sorter", "kart", "sted", "ar"];
