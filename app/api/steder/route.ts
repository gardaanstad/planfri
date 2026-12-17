import { farPlaces, type FarPlace } from "../../lib/far-places";

/**
 * Places anywhere in Norway by name, for the search to offer as they're
 * typed: towns, villages, city districts and municipalities, from
 * Kartverket's place names (`ws.geonorge.no/stedsnavn`). The site's own
 * places are those its projects name; a town without a project of its own
 * (Jessheim, Ski, Majorstuen) is found here, and the map goes there to show
 * what's near it. Asked through the site rather than from the page, so what
 * readers type goes no further than here, and kept a day.
 *
 * `PLACE_SEARCH=off` (the specs, which run without the network) finds none.
 */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get("q") ?? "";
  let found: FarPlace[] = [];
  if (process.env.PLACE_SEARCH !== "off") {
    try {
      found = await farPlaces(query);
    } catch {
      // Kartverket away or slow: the search goes on with the site's own.
      return Response.json([], { headers: { "Cache-Control": "no-store" } });
    }
  }
  return Response.json(found, {
    headers: {
      "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
      // Cloudflare keeps it a week (a stale copy only beside `max-age`).
      "Cloudflare-CDN-Cache-Control": "max-age=604800, stale-while-revalidate=604800",
    },
  });
}
