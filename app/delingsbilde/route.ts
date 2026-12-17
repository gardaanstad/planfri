import { readProjectShapes } from "../lib/server/share";
import { siteImage } from "../lib/server/share-image";

/**
 * The site's preview image, for links to pages that aren't a project's.
 * Kept a day by browsers and the CDN, then served a week while it's drawn
 * anew: each one drawn takes hundreds of milliseconds and the map's tiles.
 */
export async function GET() {
  return siteImage(await readProjectShapes(), {
    "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
  });
}
