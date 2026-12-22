/**
 * The corners along a street in OpenStreetMap, for where one of its sections
 * takes over from the one before: read once for a line, as it's asked for.
 */
import { useEffect, useState } from "react";
import type { Point } from "../lib/data";
import { groundLine } from "../lib/street-line";
import { placesOver } from "./junction-finder";

const asked = new Map<string, Promise<Point[]>>();

export function cornersOf(line: readonly Point[]): Promise<Point[]> {
  const key = JSON.stringify(line);
  const known = asked.get(key);
  if (known) return known;
  const places = placesOver(line, [], line[0]);
  const read = Promise.all([import("./street-source"), import("../lib/junction-read")]).then(async ([{ streetsAround }, { junctionsAlong }]) =>
    places.length ? junctionsAlong(await streetsAround(places), groundLine(line)).map(({ at }) => at) : [],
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
