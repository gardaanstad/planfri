/**
 * What the map's overlays (the projects' groups, stand-ins and tooltips,
 * map-project-layer.ts; OpenStreetMap's candidates, map-osm.ts; the drawing
 * editor, map-editor.ts) need of the map under them, whichever engine draws
 * it: where it looks, its container to put things in, places on it to keep
 * elements at, its moves to follow, and the zoom to fly to. MapLibre's map
 * is one through maplibre-surface.ts; the map's own (gl-map/) is another.
 */
import type { Point } from "../lib/data";
import type { Box, View, XY } from "./map-view";

/** An element kept at a place on the map as it moves, centred on it. */
export type SurfaceMarker = {
  element: HTMLElement;
  at: () => Point;
  setAt: (point: Point) => void;
  remove: () => void;
};

export type SurfaceEvent = "move" | "moveend" | "resize";

export type MapSurface = {
  /** What overlays go in: stand-ins, tooltips. */
  container: HTMLElement;
  /** What the keyboard moves the map with, and focus falls back to. */
  canvas: HTMLElement;
  /** The view as it stands. */
  view: () => View;
  /** What of it is in sight, clear of what lies over the map (the list, a sheet), in its pixels. */
  sight: () => Box;
  /** The app's zoom (map-view.ts). */
  zoom: () => number;
  /** The zoom steps the map rests on, and its bounds, in the app's zoom. */
  limits: () => { min: number; max: number; snap: number };
  /** Whether the map is still there (not removed). */
  alive: () => boolean;
  /** Where a place lies in the view, in CSS pixels from its top-left corner. */
  project: (point: Point) => XY;
  /** The place at a point of the view. */
  unproject: (at: XY) => Point;
  on: (type: SurfaceEvent, listener: () => void) => void;
  off: (type: SurfaceEvent, listener: () => void) => void;
  /** Flies to a view, zooming out on the way if it's far. */
  flyTo: (center: Point, zoom: number, options: { duration: number; easing: (t: number) => number }) => void;
  jumpTo: (center: Point, zoom: number) => void;
  /** Moves the view this many pixels at once. */
  panBy: (dx: number, dy: number) => void;
  /** An element kept at a place on the map, once it's put at one; taken off, put at one again. */
  marker: (element: HTMLElement) => SurfaceMarker;
};
