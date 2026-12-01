import type { Metadata } from "next";
import { siteURL } from "../lib/auth";
import { norwayBounds, type Point } from "../lib/data";
import { exploreSearch } from "../lib/explore-state";
import {
  filterOpenData,
  parseOpenDataFilters,
} from "../lib/open-data";
import { extentPoints, placeExtent } from "../lib/places";
import { readOpenProjects } from "../lib/server/open-data";
import { EmbedMap } from "../components/embed";
import { EmbedTheme, searchOf } from "./embed-theme";

export const metadata: Metadata = {
  title: "Prosjektkart · Planfri",
  robots: { index: false },
};

/**
 * A map of projects for other sites to frame: the explorer's filters (`q`,
 * `status`, `kategori`) and a place (`sted`) or box (`bbox`) to frame.
 */
export default async function EmbedMapPage({ searchParams }: PageProps<"/embed">) {
  const search = searchOf(await searchParams);
  const filters = parseOpenDataFilters(search);
  const projects = filterOpenData(await readOpenProjects(), filters).map(
    // What the map draws: no texts, photos or posts.
    (project) => ({ ...project, image: "", images: undefined, description: "", updates: [] }),
  );
  const { bounds, place } = filters;
  const extent = place ? placeExtent(place) : undefined;
  const framePoints: Point[] | undefined = bounds
    ? [
        [bounds.south, bounds.west],
        [bounds.north, bounds.east],
      ]
    : extent
      ? extentPoints(extent)
      : projects.length
        ? undefined
        : norwayBounds;
  // The explorer opens on the same filters, framed on the place.
  const explore = new URLSearchParams(
    exploreSearch({
      query: filters.query,
      status: filters.status,
      category: filters.category,
      sort: "current",
      view: bounds
        ? {
            center: [(bounds.south + bounds.north) / 2, (bounds.west + bounds.east) / 2],
            // About as close as frames the box in a window 1000px wide.
            zoom: Math.min(16, Math.max(4, Math.floor(Math.log2((360 * 4) / (bounds.east - bounds.west))))),
          }
        : null,
    }),
  );
  if (place) explore.set("sted", place);
  const query = explore.toString().replaceAll("%2C", ",");
  return (
    <>
      <EmbedTheme tema={search.get("tema") ?? undefined} />
      <EmbedMap
        projects={projects}
        framePoints={framePoints}
        explorerHref={query ? `/?${query}` : "/"}
        site={siteURL()}
      />
    </>
  );
}
