import { after } from "next/server";
import { api, HttpError } from "@/app/lib/server/http";
import { estimatedVehicles } from "@/app/lib/server/estimated-vehicles";

/**
 * The vehicles in an area that send no positions of their own, placed by
 * their trips' live timetables: `?s=&w=&n=&e=`, and `buses=1` for buses too.
 */
export function GET(request: Request) {
  return api(async () => {
    const params = new URL(request.url).searchParams;
    const [south, west, north, east] = ["s", "w", "n", "e"].map((key) => Number(params.get(key)));
    if (![south, west, north, east].every(Number.isFinite) || south > north || west > east)
      throw new HttpError(400, "Ugyldig område.");
    const { vehicles, pending } = await estimatedVehicles(
      { south, west, north, east },
      params.get("buses") === "1",
    );
    // A read of the timetables still going finishes after the answer.
    if (pending) after(() => pending);
    return Response.json({ vehicles }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
