/**
 * The places of a map drawing its project's page shows pictures of: those it
 * names (`views`), or where it names none the one with most drawn, as close
 * as what's drawn there allows. Pure.
 */
import type { Point } from "../data";
import { distinct, groundLine, lengthOf } from "../street-line";
import { type DrawingView, type MapDrawing, type Surface, busiest, drawingSummary, lineInfo, placesIn } from "./model";

export type ShownView = Pick<DrawingView, "id" | "at" | "reach"> & { name?: string };

/** The least and the most a view it doesn't name shows, in metres from its middle, and the room round what's drawn. */
const [nearest, furthest, room] = [40, 220, 1.12];
/** How much broader than high a picture is at least: what's drawn may reach as much further out to its sides. */
const broader = 1.3;

export function viewsOf(drawing: MapDrawing | undefined): ShownView[] {
  if (!drawing) return [];
  if (drawing.views?.length) return drawing.views;
  const shown = aroundAll(inside(placesIn(drawing), busiest(drawing)));
  return shown ? [{ id: "all", ...shown }] : [];
}

/** Those of some places between two corners. */
function inside(places: readonly Point[], [low, high]: readonly Point[]) {
  return low ? places.filter(([lat, lng]) => lat >= low[0] && lat <= high[0] && lng >= low[1] && lng <= high[1]) : [];
}
/** A view of all of some places. */
export function aroundAll(places: readonly Point[]): Pick<ShownView, "at" | "reach"> | undefined {
  if (!places.length) return undefined;
  const [lats, lngs] = [places.map(([lat]) => lat), places.map(([, lng]) => lng)];
  const [south, north, west, east] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const at: Point = [(south + north) / 2, (west + east) / 2];
  const metres = (a: Point, b: Point) => groundLine([a, b]).at[1];
  const high = metres([south, at[1]], [north, at[1]]) / 2;
  const wide = metres([at[0], west], [at[0], east]) / 2;
  return { at, reach: Math.round(Math.min(furthest, Math.max(nearest, Math.max(high, wide / broader) * room))) };
}

/** What the surfaces worth a mention are called where they're told of together. */
const grounds: Partial<Record<Surface, string>> = { paving: "plass", water: "vann", grass: "gress", planting: "beplantning", platform: "plattform", building: "bygning" };
const mostTold = 4;
/** What a drawing has, as its project's page says it: its roads, then what one would notice there: "2 veier · plass, vann og gress · 1 gangfelt · 31 trær · 9 benker". */
export function drawingCaption(drawing: MapDrawing) {
  const { roads, areas = [], lines = [], things = [] } = drawing;
  const found = (Object.keys(grounds) as Surface[]).filter((surface) => areas.some((area) => area.surface === surface)).map((surface) => grounds[surface]!);
  const count = (number: number, one: string, more: string) => (number ? [`${number} ${number === 1 ? one : more}`] : []);
  const rows = lines.filter(({ kind }) => kind === "trees").reduce((sum, { line, every = lineInfo.trees.every! }) => sum + Math.max(1, Math.floor(lengthOf(groundLine(distinct(line))) / every + 1e-6) + 1), 0);
  const told = [
    ...(roads.length ? drawingSummary({ roads }).split(" · ") : []),
    ...(found.length ? [found.slice(0, 3).join(", ").replace(/, ([^,]+)$/, " og $1")] : []),
    ...count(lines.filter(({ kind }) => kind === "crossing").length, "gangfelt", "gangfelt"),
    ...count(things.filter(({ kind }) => kind === "tree").length + rows, "tre", "trær"),
    ...count(things.filter(({ kind }) => kind === "bench").length, "benk", "benker"),
  ].slice(0, mostTold);
  const text = told.length ? told.join(" · ") : drawingSummary(drawing);
  return text === "–" ? "" : text[0].toLocaleUpperCase("nb") + text.slice(1);
}
