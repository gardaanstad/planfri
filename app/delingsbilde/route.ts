import { readProjectShapes } from "../lib/server/share";
import { siteImage } from "../lib/server/share-image";

/** The site's preview image, for links to pages that aren't a project's. */
export async function GET() {
  return siteImage(await readProjectShapes(), {
    "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
  });
}
