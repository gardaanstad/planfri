/**
 * What a section holds where it's cut, read off what's there: today's street
 * off OpenStreetMap, and the planned off the project's map drawing.
 */
import { osloDay } from "../lib/consultations";
import type { Point } from "../lib/data";
import type { MapDrawing } from "../lib/map-drawing/model";
import { cutDrawing } from "../lib/map-drawing/section-cut";
import { type CrossSection, withLayout } from "../lib/street";
import { cutAcross } from "../lib/street-cut";
import { nearest, worldOf } from "../lib/street-line";

const streetsAt = async (at: Point) => (await import("./street-ways")).streetsAround([at]);

/** Today's layout where a section is cut, off OpenStreetMap; none where it has no street there. */
export async function readCut(at: Point, bearing: number | undefined): Promise<Partial<CrossSection> | undefined> {
  const [lines, place] = [await streetsAt(at), worldOf(at)];
  const main = lines
    .filter((one) => one.road)
    .map((one) => ({ one, distance: nearest(one, place).distance }))
    .reduce<{ one: (typeof lines)[number]; distance: number } | undefined>((a, b) => (b.distance < (a?.distance ?? 25) ? b : a), undefined);
  return main && { ...withLayout("before", cutAcross(lines, main.one, place, { bearing })), osm: osloDay(Date.now()), nvdb: undefined };
}

/** The planned one, across all that's drawn by one of the drawing's roads; with those of today's streets that stay, where OpenStreetMap's are to be had. */
export async function readDrawn(drawing: MapDrawing, road: string, { at, bearing, title }: { at: Point; bearing: number; title: string }) {
  const today = await streetsAt(at).catch(() => []);
  return cutDrawing(drawing, road, at, { title, bearing, today });
}
