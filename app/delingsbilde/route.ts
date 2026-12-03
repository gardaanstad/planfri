import { readProjectShapes } from "../lib/server/share";
import { siteImage } from "../lib/server/share-image";

/**
 * The site's preview image, for links to pages that aren't a project's.
 * Kept a day by browsers and Vercel's CDN (s-maxage): each one drawn takes
 * hundreds of milliseconds and the map's tiles.
 */
export async function GET() {
  return siteImage(await readProjectShapes(), {
    "Cache-Control": "public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800",
  });
}
