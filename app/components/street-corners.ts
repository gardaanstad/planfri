/**
 * The corners along a street in OpenStreetMap, for where one of its sections
 * takes over from the one before: read once for a line, as it's asked for.
 */
import { useEffect, useState } from "react";
import type { Point } from "../lib/data";
import { groundLine, lengthOf, placeAt, pointOf } from "../lib/street-line";

/** The longest line whose corners are looked for, in metres, and how far apart along it OpenStreetMap is asked. */
const longest = 5000;
const every = 150;
/** Places along a line near enough together that what's read round them covers it; none where it's too long. */
function placesOver(line: readonly Point[]): Point[] {
  const ground = groundLine(line);
  const length = lengthOf(ground);
  if (length > longest) return [];
  const count = Math.max(2, Math.ceil(length / every) + 1);
  return Array.from({ length: count }, (_, i) => pointOf(placeAt(ground, (length * i) / (count - 1)).at));
}

const asked = new Map<string, Promise<Point[]>>();

export function cornersOf(line: readonly Point[]): Promise<Point[]> {
  const key = JSON.stringify(line);
  const known = asked.get(key);
  if (known) return known;
  const places = placesOver(line);
  const read = Promise.all([import("./street-ways"), import("../lib/street-meetings")]).then(async ([{ streetsAround }, { cornersAlong }]) =>
    places.length ? cornersAlong(await streetsAround(places), groundLine(line)) : [],
  );
  asked.clear();
  asked.set(key, read);
  // Asked again after it failed.
  read.catch(() => asked.delete(key));
  return read;
}

/** Those along a line, once they're there; none while they aren't wanted. */
export function useCorners(line: readonly Point[], wanted: boolean) {
  const [found, setFound] = useState<{ line: readonly Point[]; corners: Point[] }>();
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    cornersOf(line).then(
      (corners) => live && setFound({ line, corners }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [line, wanted]);
  return found?.line === line ? found.corners : none;
}
const none: Point[] = [];
