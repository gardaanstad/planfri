import { openDataOptions, openDataResponse } from "../../../lib/server/open-data";

/** Projects as CSV, one row each; see /apne-data. */
export function GET(request: Request) {
  return openDataResponse(request, "csv");
}

export const OPTIONS = openDataOptions;
