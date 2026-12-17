/**
 * What the explorer's map is to the rest of the app, whichever engine draws
 * it (MapLibre in project-map.tsx, the map's own in planfri-map.tsx): how
 * it's moved from outside, what it reports, and the layers and modes its
 * menus list. Types only, so importing them loads no map.
 */
import type { ReactNode } from "react";
import type { Point, ViewBounds } from "../lib/data";
import type { MapView } from "../lib/explore-state";
import type { SnapStatus } from "../lib/osm-snap-source";
import type { PointPick } from "./map-editor";
import type { OsmLine } from "./map-osm";

/**
 * OpenStreetMap candidates, for moderators: drawn beneath the projects, so
 * a project over one still takes the click.
 */
export type OsmLayer = {
  lines: OsmLine[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
};

/** A switchable layer in the layer menu, such as the OSM mode. */
export type MapOverlay = {
  label: string;
  icon: ReactNode;
  on: boolean;
  onToggle: () => void;
  /** Only changes how the map is read, such as the legend: no dot on the button. */
  quiet?: boolean;
  /** A part of the overlay above it, listed only while that's on: set in under it. */
  nested?: boolean;
};

/** Moves the explorer map from outside, e.g. to frame an opened project. */
export type MapApi = {
  /**
   * Frames the points; `bottom` keeps room for a sheet over the map, `left`
   * for a panel over its left edge, `top` for a card over its top.
   */
  fit: (
    points: Point[],
    options?: {
      bottom?: number;
      left?: number;
      top?: number;
      maxZoom?: number;
    },
  ) => void;
  /**
   * Centers the points in the part of the map a sheet leaves open, at the
   * current zoom; zoomed far out, it zooms in to frame them.
   */
  center: (points: Point[], options?: { bottom?: number; maxZoom?: number }) => void;
  /**
   * Shows the view; with `area`, the middle of that area is centered above
   * a sheet that may have changed height since, at the view's zoom.
   * `bottom` is the height the sheet comes to rest at, if not its current.
   */
  show: (view: MapView, area?: ViewBounds, bottom?: number) => void;
  showNorway: () => void;
  /**
   * The view down to `inset` pixels above the map's bottom edge, and right
   * of `left` pixels from the window's left edge, where the map lies under it.
   */
  boundsAbove: (inset: number, left?: number) => ViewBounds;
  /**
   * The map follows its container on its own, keeping the geography on
   * screen in place; `syncSize` does so at once. While the container is
   * resized by hand, views are reported once it ends.
   */
  beginResize: () => void;
  syncSize: () => void;
  endResize: () => void;
  /**
   * Draws the project like the selected one, e.g. while its list card is
   * hovered. Outside React, so hovering re-renders nothing.
   */
  highlight: (id: string | null) => void;
  /**
   * Marks where the reader is ("Nær meg"), an ink dot ringed in the
   * surface, apart from every status's colour; null takes it away.
   */
  markPosition: (point: Point | null) => void;
};

/**
 * What the map shell (map-shell.tsx) asks of an engine beyond
 * MapApi: its controls' zoom, and the view, to hand it to the other engine.
 */
export type MapEngine = MapApi & {
  zoomIn: () => void;
  zoomOut: () => void;
  /** The view as it stands, mid-move too. */
  view: () => MapView;
  /** Whether a hand, a throw or an animation is moving it. */
  moving: () => boolean;
  /** Moves to the view at once. */
  jumpTo: (view: MapView) => void;
};

/** A right click on the map: the point under it at the map's zoom, and where on screen. */
export type MapContextMenuAt = { point: Point; zoom: number; x: number; y: number };

/** A view the map has settled on, and the area it covers. */
export type MapViewChange = MapView & { bounds: ViewBounds };

/** A drawing map's (drawing-map.tsx): the drawing it edits, and how it's edited. */
export type DrawingProps = {
  /** A drawing map: the drawing's editor over it, and nothing of the explorer's. */
  draw?: boolean;
  /** Drawing maps open on this place's preset view. */
  city?: string;
  points?: Point[];
  geometryType?: "area" | "line";
  /**
   * Every drawing edit: added, moved, inserted or removed points, with the
   * points picked after it (the new end, while drawing on).
   */
  onPointsChange?: (points: Point[], picked?: number[]) => void;
  /**
   * The point drawing goes on from, or null when not drawing (an empty
   * drawing is always drawn). On a route, its first point grows it
   * backwards; any other, forwards. On an area, new points follow it.
   */
  extendFrom?: number | null;
  /** The drawing's selected points, by index. */
  pickedPoints?: readonly number[];
  /**
   * A point clicked: alone, with Shift (it and those between it and the
   * last one picked) or with Ctrl or ⌘ (in or out of the selection). Null
   * for a click on the map with points picked and nothing to draw on from,
   * which clears them.
   */
  onPointPick?: (index: number | null, how: PointPick) => void;
  /**
   * Points snap to OpenStreetMap's lines and outlines, and a point placed
   * further along a line follows it there; Alt held draws freely.
   */
  snap?: boolean;
  /** Whether what snapping needs for the view is there yet. */
  onSnapStatus?: (status: SnapStatus) => void;
};
