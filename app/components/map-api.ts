/**
 * What the explorer's map is to the rest of the app, whichever engine draws
 * it (MapLibre in project-map.tsx, the map's own in planfri-map.tsx): how
 * it's moved from outside, what it reports, and the layers and modes its
 * menus list. Types only, so importing them loads no map.
 */
import type { ReactNode } from "react";
import type { ListProject, Point, ViewBounds } from "../lib/data";
import type { SectionLine } from "../lib/entur";
import type { MapView } from "../lib/explore-state";
import type { SnapStatus } from "../lib/osm-snap-source";
import type { MapLayer } from "./base-style";
import type { TransitLine, TransitMode } from "../lib/transit";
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

/** A station on the transit layer, as a press on the map picks it. */
export type TransitStation = {
  kind: "station";
  /** The stop place departures are read for: a station's multimodal parent. */
  id: string;
  name: string;
  mode: TransitMode;
  point: Point;
};
/** A stretch of a transit corridor between two stations, as a press on a line picks it. */
export type TransitSection = {
  kind: "section";
  /** The corridor and its stations: another reads afresh. */
  id: string;
  /** The stations it runs between, as station features' `p` name them. */
  ends: [{ id: string; name: string }, { id: string; name: string }];
  /** Its lines, each with the hops it runs the stretch on, from the first station's side. */
  lines: SectionLine[];
  mode: TransitMode;
  /** Where it was pressed. */
  point: Point;
};
export type TransitPick = TransitStation | TransitSection;
/** A box over the map, in client pixels. */
export type TransitCover = { left: number; top: number; right: number; bottom: number };
/** The transit layer: Entur's trains, metros, trams and boats over the map. */
export type TransitLayer = {
  /** Lines by id, for vehicles' colours, once loaded. */
  lines: Map<string, TransitLine> | null;
  /** Whether its live vehicles show; hidden, they aren't followed at all. */
  vehicles: boolean;
  /** The speed view: each corridor one line, coloured by its speed limit. */
  speeds?: boolean;
  /** Every project, for the railways being built to name theirs. */
  projects?: ListProject[];
  /** Opens a project, as a railway being built that's its is pressed. */
  onProject?: (id: string) => void;
  /** The pick open: a station, or a stretch of line. */
  selectedId: string | null;
  /** Stations marked as picked: the station, or the stretch's ends. */
  picked?: string[];
  onSelect: (pick: TransitPick | null) => void;
  /**
   * The part of the window that what shows the picked station covers, in
   * client pixels, where it lies over the map (a sheet, a panel over its
   * left edge): the map moves the station clear of it.
   */
  cover?: () => TransitCover | null;
  /** Lines to bring out, the others fading back. */
  highlight?: string[] | null;
  /** Lines brought out while nothing else brings any out: a picked stretch's. */
  kept?: string[] | null;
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

/** What the map shell (map-shell.tsx) gives an engine: the explorer's map, a preview's or a drawing map's. */
export type EngineProps = DrawingProps & {
  projects?: ListProject[];
  /**
   * Explorer: where to open; otherwise the last view here, or all of Norway.
   * Drawing maps: where to open in place of the place's preset view.
   */
  initialView?: MapView | null;
  /** Where it opens, asked as it's made: the view of the engine it takes over from; null for `initialView`. */
  openAt?: () => MapView | null;
  onViewChange?: (view: MapViewChange) => void;
  onReady?: (api: MapEngine) => void;
  /** The user starts panning or zooming the map by hand: a drag, a pinch or a double tap. */
  onGestureStart?: () => void;
  /**
   * The user moves the map by hand in any way: a drag, a pinch, the wheel,
   * a double tap or the keyboard.
   */
  onUserMove?: () => void;
  /**
   * Pixels along the bottom that a sheet covers, such as the mobile drawer.
   * Reported bounds leave them out, and framing keeps clear of them.
   */
  bottomInset?: () => number;
  /**
   * Pixels along the left that something lying over the map covers, such
   * as the desktop sidebar. Framing keeps clear of them.
   */
  leftInset?: () => number;
  selectedId?: string | null;
  /**
   * Drawn selected along with the open project, standing out as it does:
   * an open programme's sections.
   */
  selectedGroup?: string[];
  onSelect?: (id: string | null) => void;
  /** A right click on the map: the point under it, and where on screen. */
  onContextMenu?: (at: MapContextMenuAt) => void;
  /** A preview (an embed's, a suggestion's), framed on its projects as it opens; the explorer's view is left alone. */
  frame?: boolean;
  /** A preview framed on these points (a place, say) instead of its projects. */
  framePoints?: Point[];
  /** The credits ride with the controls on a drawer (the shell shows them there), else they're in the map's corner. */
  docked?: boolean;
  /** The base map: the overview (vector) or OpenStreetMap's own (raster). */
  layer?: MapLayer;
  /** Moderators' OpenStreetMap mode; on a drawing map, a click picks a line to be the drawing. */
  osm?: OsmLayer;
  /** The transit layer, while it's on. */
  transit?: TransitLayer;
  /** The base map has drawn all the view needs and the map is still. */
  onIdle?: () => void;
  /** The map can't draw here: no WebGL to give, or no base map served. */
  onFail?: () => void;
  /**
   * Coming up under the other engine to take over from it, or going once
   * that has: its root isn't the explorer's map (`data-project-map`) for
   * what finds it.
   */
  standby?: boolean;
};
