/** Where a map opens, whichever engine draws it: on Norway, on its projects, or on a drawing or its place. */
import { cities, norwayBounds, type Point } from "../lib/data";
import { type MapView, storedMapView } from "../lib/explore-state";
import { mobileQuery } from "../lib/media";
import { extentPoints, placeExtent } from "../lib/places";
import type { EngineProps } from "./map-api";
import { boxOf, type Covered, framing, type Limits, mapMaxZoom } from "./map-view";

export const mapLimits: Limits = { min: 3, max: mapMaxZoom, snap: 0.5 };
/** A drawing map's: whole steps, and not out past most of Norway. */
export const drawLimits: Limits = { min: 4, max: mapMaxZoom, snap: 1 };

export const norwayBox = boxOf(norwayBounds);

type Size = { width: number; height: number };

/** All of Norway in what's in sight; on phones clear of the search's bar too (8px down, 44px tall). */
export const norwayView = (size: Size, { left, bottom }: Covered) =>
  framing(size, norwayBox, { topLeft: [16 + left, window.matchMedia(mobileQuery).matches ? 64 : 16], bottomRight: [16, 16 + bottom] }, mapLimits);

/** Framed on some points, as far off every side. */
const frameOn = (size: Size, points: Point[], padding: number, limits: Limits, maxZoom?: number) =>
  framing(size, boxOf(points), { topLeft: [padding, padding], bottomRight: [padding, padding], maxZoom }, limits);

/** A drawing map on its place: the place's preset view or its extent; else on Norway. */
export function placeView(size: Size, city: string | undefined): MapView {
  const place = city ? cities[city] : undefined;
  if (place) return { center: place.center, zoom: place.zoom };
  const extent = city ? placeExtent(city) : undefined;
  return frameOn(size, extent ? extentPoints(extent) : norwayBounds, 0, drawLimits);
}

/** What a map opens on, as it's first rendered: a drawing's points, or what a preview is to frame, where it's one. */
export const openedOn = ({ draw, points = [], city, frame, framePoints, projects = [], initialView = null }: EngineProps) => ({
  drawing: draw ? points : null,
  city,
  frame: frame ? (framePoints ?? projects.flatMap((project) => project.geometry)) : null,
  start: initialView,
});

/**
 * Where a map opens. A preview: framed on what it's to. Taking over from
 * another map, where that was (`over`). A drawing map: on the drawing, or
 * where it was asked to (a spot right-clicked) while there's none, else on
 * its place. The explorer's: where it was asked to, else on the last view
 * here, else on Norway.
 */
export function openingView(size: Size, { drawing, city, frame, start }: ReturnType<typeof openedOn>, over: MapView | null, covered: Covered): MapView {
  if (frame?.length) return frameOn(size, frame, 32, mapLimits, 15);
  if (over) return over;
  if (drawing) return drawing.length ? frameOn(size, drawing, 40, drawLimits, 17) : (start ?? placeView(size, city));
  return start ?? (frame ? null : storedMapView()) ?? norwayView(size, covered);
}
