/**
 * Which stations each corridor's lines run between (sections.json), read
 * once, and the stretch a press on a line picks from it.
 */
import type { SectionLine } from "./entur";
import { type TransitMode, type TransitSections, transitFiles } from "./transit";
import type { TransitSection } from "../components/map-api";

let sectionsLoading: Promise<TransitSections> | null = null;
/** Which stations each corridor's lines run between, read once; again after a failure. */
export function loadSections() {
  sectionsLoading ??= fetch(transitFiles.sections)
    .then((response) => {
      if (!response.ok) throw new Error(`${response.status}`);
      return response.json() as Promise<TransitSections>;
    })
    .catch((error) => {
      sectionsLoading = null;
      throw error;
    });
  return sectionsLoading;
}

/**
 * The stretch of a corridor (`h`, of mode `mode`) at a point, between the
 * stations either side of it: each line's own, the one whose stations the
 * point lies most nearly between (a line stopping at every station has one
 * for each gap; one passing them by, a longer one). Named by the stations
 * most of its lines run it between, and turned so every line's hops run
 * from the first of them towards the second.
 */
export function sectionAt(
  sections: TransitSections,
  h: number,
  mode: TransitMode,
  [lat, lng]: [number, number],
): TransitSection | null {
  const entry = sections.corridors[h];
  if (!entry?.length) return null;
  // Flat metres near the point are good enough over a stretch.
  const scale = Math.cos((lat * Math.PI) / 180);
  const spot = (station: number) => {
    const [, , lon, la] = sections.stations[station];
    return [(lon - lng) * scale * 111_320, (la - lat) * 111_320] as const;
  };
  const length = ([x, y]: readonly [number, number]) => Math.hypot(x, y);
  type Choice = { line: number; x: number; y: number; hops: number[]; off: number };
  const best = new Map<number, Choice>();
  for (const [line, x, y, ...hops] of entry) {
    const a = spot(x);
    const b = spot(y);
    // How far the way from x to y bends to pass the point: none between them.
    const off = length(a) + length(b) - length([b[0] - a[0], b[1] - a[1]]);
    const kept = best.get(line);
    if (!kept || off < kept.off) best.set(line, { line, x, y, hops, off });
  }
  const choices = [...best.values()];
  const pairs = new Map<string, Choice[]>();
  for (const choice of choices) {
    const key = [choice.x, choice.y].join();
    pairs.set(key, [...(pairs.get(key) ?? []), choice]);
  }
  const [main] = [...pairs.values()].sort(
    (a, b) => b.length - a.length || Math.min(...a.map((c) => c.off)) - Math.min(...b.map((c) => c.off)),
  )[0];
  const [mx, my] = [spot(main.x), spot(main.y)];
  const along = [my[0] - mx[0], my[1] - mx[1]];
  const lines: SectionLine[] = choices.map(({ line, x, y, hops }) => {
    const [cx, cy] = [spot(x), spot(y)];
    // A line between other stations, turned the stretch's way.
    const flip = (cy[0] - cx[0]) * along[0] + (cy[1] - cx[1]) * along[1] < 0;
    const ways: [string, string][] = [];
    for (let k = 0; k + 1 < hops.length; k += 2) {
      const [a, b] = [sections.stops[hops[k]], sections.stops[hops[k + 1]]];
      ways.push(flip ? [b, a] : [a, b]);
    }
    return { id: sections.lines[line], hops: ways };
  });
  const end = (station: number) => {
    const [id, name, lon, la] = sections.stations[station];
    return { id, name, point: [la, lon] as [number, number] };
  };
  const ends: TransitSection["ends"] = [end(main.x), end(main.y)];
  return {
    kind: "section",
    corridor: h,
    id: `${h}:${ends[0].id}|${ends[1].id}`,
    ends,
    lines,
    mode,
    point: [lat, lng],
  };
}
