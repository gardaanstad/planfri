/**
 * The map as all but its drawing needs it, whichever engine draws it: its
 * overlays (the projects' groups, stand-ins and tooltips,
 * map-project-layer.ts; OpenStreetMap's candidates, map-osm.ts; the drawing
 * editor, map-editor.ts), the pointer (map-pointer.ts) and what moves it
 * from outside (map-engine.ts). Where it looks, its container to put things
 * in, places on it to keep elements at, its moves to follow and to make.
 * MapLibre's map is one through maplibre-surface.ts; the map's own
 * (gl-map/) is another.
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

/** `zoom`: a move that changed the zoom. */
export type SurfaceEvent = "movestart" | "move" | "zoom" | "moveend" | "resize";
/** Hears an event. `settling`: the map isn't at rest yet, but goes on at once to a zoom step. */
type Listener = (event?: { settling?: boolean }) => void;
type Ease = { duration: number; easing: (t: number) => number };

export type MapSurface = {
  /** What overlays go in: stand-ins, tooltips. */
  container: HTMLElement;
  /** What the keyboard moves the map with, and focus falls back to. */
  canvas: HTMLElement;
  /** The view as it stands. */
  view: () => View;
  /** The one it's on its way to (a flight's or a throw's end, the step a zoom goes to); none where it isn't, or can't tell. */
  heading: () => View | null;
  /** What of it is in sight, clear of what lies over the map (the list, a sheet), in its pixels. */
  sight: () => Box;
  /** The middle of the view. */
  center: () => Point;
  /** The app's zoom (map-view.ts). */
  zoom: () => number;
  /** The zoom steps the map rests on, and its bounds, in the app's zoom. */
  limits: () => { min: number; max: number; snap: number };
  /** Whether the map is still there (not removed). */
  alive: () => boolean;
  /** Whether a hand, a throw or an animation is moving it, and whether an animation is. */
  moving: () => boolean;
  animating: () => boolean;
  /** Where a place lies in the view, in CSS pixels from its top-left corner. */
  project: (point: Point) => XY;
  /** The place at a point of the view. */
  unproject: (at: XY) => Point;
  on: (type: SurfaceEvent, listener: Listener) => void;
  off: (type: SurfaceEvent, listener: Listener) => void;
  /** Flies to a view, zooming out on the way if it's far. */
  flyTo: (center: Point, zoom: number, options: Ease) => void;
  easeTo: (center: Point, zoom: number, options: Ease) => void;
  jumpTo: (center: Point, zoom: number) => void;
  /** Zooms in (1) or out (-1) a step. */
  zoomBy: (steps: 1 | -1) => void;
  /** Moves the view this many pixels at once. */
  panBy: (dx: number, dy: number) => void;
  /** Takes its container's size as it is now. */
  resize: () => void;
  /** Draws it before the page next paints: a canvas resized is blank until then. */
  redraw: () => void;
  /** An element kept at a place on the map, once it's put at one; taken off, put at one again. `sparing`: one of many, which need only be on the page while it's near the view. */
  marker: (element: HTMLElement, sparing?: boolean) => SurfaceMarker;
};
