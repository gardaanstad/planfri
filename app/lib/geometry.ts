/**
 * Douglas–Peucker: the points of `line` that keep it within `tolerance` of
 * itself, its ends kept. `distance` is how far a point lies off the
 * segment from `a` to `b`, in the tolerance's unit.
 */
export function douglasPeucker<T>(
  line: T[],
  tolerance: number,
  distance: (point: T, a: T, b: T) => number,
): T[] {
  if (line.length < 3) return line;
  const keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const stack: [number, number][] = [[0, line.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    let worst = 0;
    let index = 0;
    for (let i = first + 1; i < last; i++) {
      const d = distance(line[i], line[first], line[last]);
      if (d > worst) {
        worst = d;
        index = i;
      }
    }
    if (worst > tolerance) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return line.filter((_, i) => keep[i]);
}

/** Whether `point` lies inside `polygon` (ray casting), both in the same axes. */
export function insidePolygon(
  [x, y]: readonly [number, number],
  polygon: readonly (readonly [number, number])[],
) {
  let within = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
      within = !within;
  }
  return within;
}

/** Whether `[lat, lng]` is one in or near Norway (Svalbard too). */
export function inNorway(point: unknown): point is [number, number] {
  if (!Array.isArray(point) || point.length !== 2) return false;
  const [lat, lng] = point;
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    lat >= 57 &&
    lat <= 81 &&
    lng >= 3 &&
    lng <= 35
  );
}

/** The distance between two points on the earth, in kilometres. */
export function distanceKm([lat1, lng1]: [number, number], [lat2, lng2]: [number, number]) {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}
