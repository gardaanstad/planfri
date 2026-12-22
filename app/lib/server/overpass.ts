import "server-only";

/**
 * Public Overpass servers, OpenStreetMap's data by query: the main one is
 * often at capacity, so they're tried in turn. OSM_OVERPASS_URL puts another
 * first, such as a self-hosted one.
 */
export const overpassServers = [
  process.env.OSM_OVERPASS_URL,
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
].filter((url): url is string => Boolean(url));
