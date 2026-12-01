import { openDataOptions, openDataResponse } from "../../../lib/server/open-data";

/** Projects as a GeoJSON FeatureCollection; see /apne-data. */
export function GET(request: Request) {
  return openDataResponse(request, "geojson");
}

export const OPTIONS = openDataOptions;
