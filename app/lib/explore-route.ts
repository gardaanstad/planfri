import { findRouteProject, type Project } from "./data";
import { entryOf } from "./entries";

/** The explorer's list and map: the front page. */
export const mapPath = "/";

/**
 * The map with a filter or a view in its address: `/?sted=Bergen`.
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

/**
 * Whether path segments name an explorer view: the list (no segments),
 * `/forslag`, `/prosjekt/<id>`, `/profil/<username>`, or an entry beside
 * the map (`/utvikler/<navn>`, `/sted/<navn>`, `/tall` …; see
 * `lib/entries.ts`).
 */
export function isExplorerPath(segments: string[]) {
  const [first, ...rest] = segments;
  if (first === undefined) return true;
  if (first === "forslag") return rest.length === 0;
  if ((first === "prosjekt" || first === "profil") && rest.length === 1) return true;
  return entryOf(segments) !== undefined;
}

/**
 * The id of the project a pathname opens, named by its slug. Unknown, it's
 * the address's own, which no project has.
 */
export function routeProjectId(
  pathname: string,
  projects: Pick<Project, "id" | "slug">[],
) {
  const param = routeParam(pathname, "/prosjekt/");
  if (param === undefined) return undefined;
  return findRouteProject(param, projects)?.id ?? param;
}

/** The segments of a pathname such as `/prosjekt/akerselva`. */
export const pathSegments = (pathname: string) =>
  pathname.split("/").filter(Boolean);

/** The decoded id after a route prefix such as "/prosjekt/", if on that route. */
export function routeParam(pathname: string, prefix: string) {
  if (!pathname.startsWith(prefix)) return undefined;
  const param = pathname.slice(prefix.length).split("/")[0];
  try {
    return decodeURIComponent(param);
  } catch {
    // A stray `%` (`/prosjekt/100%`): no project's, as it's written.
    return param;
  }
}
