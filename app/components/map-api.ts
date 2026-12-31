/**
 * What the explorer's map is to the rest of the app, whichever engine draws
 * it (MapLibre in project-map.tsx, the map's own in planfri-map.tsx): how
 * it's moved from outside, what it reports, and the layers and modes its
 * menus list. Types only, so importing them loads no map.
 */
import type { ReactNode } from "react";
import type { ListProject, Point, Status, ViewBounds } from "../lib/data";
import type { SectionLine } from "../lib/entur";
import type { MapDrawing } from "../lib/map-drawing/model";
import type { DrawingEdited } from "../lib/map-drawing/editing";
import type { CrossSection, StreetPlans } from "../lib/street";
import type { OpenStreet } from "../lib/street-view";
import type { MapView, TransitView } from "../lib/explore-state";
import type { SnapStatus } from "../lib/osm-snap-source";
import type { MapLayer } from "./base-style";
import type { TransitLine, TransitMode } from "../lib/transit";
import type { ProjectTracks } from "../lib/transit-projects";
import type { DrawTool, FoundShapes } from "./map-draw-tools";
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
  /** The corridor's entry in sections.json. */
  corridor: number;
  /** The stations it runs between, as station features' `p` name them. */
  ends: [{ id: string; name: string; point: Point }, { id: string; name: string; point: Point }];
  /** Its lines, each with the hops it runs the stretch on, from the first station's side. */
  lines: SectionLine[];
  mode: TransitMode;
  /** Where it was pressed. */
  point: Point;
};
/** One line, whole: by Entur's id. */
export type TransitLinePick = { kind: "line"; id: string };
/** A live vehicle, by its id, with where it was as it was pressed: on phones, where a sheet tells of it (open-vehicle.ts). */
export type TransitVehicle = { kind: "vehicle"; id: string; name: string; point: Point };
export type TransitPick = TransitStation | TransitSection | TransitLinePick | TransitVehicle;
export type { TransitView };
/** A mode the layer can leave out: the lines', and buses, which are only vehicles. */
export type TransitFilter = TransitMode | "bus";
/** A box over the map, in client pixels. */
export type TransitCover = { left: number; top: number; right: number; bottom: number };
/** The transit layer: Entur's trains, metros, trams and boats over the map. */
export type TransitLayer = {
  /** Lines by id, for vehicles' colours, once loaded. */
  lines: Map<string, TransitLine> | null;
  /** Whether its live vehicles show; hidden, they aren't followed at all. */
  vehicles: boolean;
  /** Hears whether vehicles are still to come for where the map has moved. */
  onVehiclesLoading?: (loading: boolean) => void;
  /** Hears of a vehicle pressed, or closed or gone, where a sheet tells of it (phones); else a card on the map does. */
  onVehicle?: (vehicle: TransitVehicle | null) => void;
  /** What its lines are coloured by; or the network at rest, part of the map in its own ink, until it's brought forward or something of it is picked. */
  view: TransitView | "rest";
  /** The year the network's shown as it was, or will be, in; null today. */
  year?: number | null;
  /** The map is close enough in for the network to show, at rest. */
  onNear?: () => void;
  /** Modes left out, of the lines and stations, and of the vehicles. */
  hidden: TransitFilter[];
  /** Every project, for the railways being built to name theirs. */
  projects?: ListProject[];
  /** Opens a project, as a railway being built that's its is pressed. */
  onProject?: (id: string) => void;
  /** Which project made each stretch of track, once found. */
  tracks?: ProjectTracks | null;
  /** The project whose track is marked: the picked stretch's, or one pointed at in a panel. */
  project?: string | null;
  /**
   * The project the panel tells of, whose track is drawn whole: `alone` while
   * it's what is picked, not its lines, which then stay in till one is asked
   * about; else outlined round the line that is.
   */
  opened?: { id: string; alone: boolean } | null;
  /** The pick open: a station, a line, or a stretch of one. */
  selectedId: string | null;
  /** The vehicle open in a sheet, if that's what is. */
  vehicle?: string | null;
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
  /** Lines brought out while nothing else brings any out: the picked one, or a picked stretch's. */
  kept?: string[] | null;
};

/**
 * Streets drawn to scale (lib/street-geometry.ts): OpenStreetMap's, lane by
 * lane, which the overview is close in; projects' planned
 * layouts laid along their lines; and an open project's street, its
 * sections' cuts marked. Absent, none of it.
 */
export type StreetLayer = {
  /** OpenStreetMap's streets, lane by lane, close in. */
  lanes: boolean;
  /** A project's street, as its page or its editor has it: planned or as it is today. */
  open?: OpenStreet;
  /** The other projects' planned layouts, laid along their lines over today's streets, while `planned`. */
  plans: StreetPlan[];
  /** Whether those are drawn (unless it says not), or today's streets with the projects' lines over them. */
  planned?: boolean;
  /** Whether a planned street lies in sight, drawn or not, as the map comes to rest; undefined further out than streets are drawn. */
  onPlansInView?: (some: boolean | undefined) => void;
  /** The street picked (its panel open): its way outlined, and where its section is cut marked. */
  picked?: StreetPicked | null;
  /** Projects drawn as lines: those that follow a street laid out step aside with its own. */
  projects?: readonly { id: string; status?: Status; geometry: Point[]; geometryType: "area" | "line" }[];
  /** Those on a street that's there whose plan isn't known: close in, the street itself is outlined in place of their lines. */
  traced?: readonly { id: string; title: string; status: Status; line: readonly Point[] }[];
  /** A press on a street, after projects and transit had their turn; without it, streets aren't named under the pointer either. */
  onPress?: (press: StreetPress) => void;
  /** The map is close enough in for streets to show. */
  onNear?: () => void;
  /** The open street's marks can be dragged along its line (`moveMark`): where it's edited. */
  movable?: boolean;
  /** The project's map drawing as it's drawn on the map now, which takes its presses. */
  edited?: DrawingEdited;
};
/** Where a street was picked, and its section there: where on the street's middle line it's cut, the way it's looked along and how far it reaches to each side, in metres. */
export type StreetPicked = { way: number; at: Point; foot: Point; bearing: number; from: number; to: number };
/** A project's line, `[lat, lng]`, its sections, each one's planned layout (`after`) laid along the stretch nearest its cut; and what it has drawn on the map (`drawing`), or where that lies and the version it's to be fetched by (`drawn`, plan-drawings.ts). */
export type StreetPlan = {
  projectId: string;
  /** Its project's title, that says which road it's about. */
  title?: string;
  line: Point[];
  /** Where its project stands, whose colour it's outlined in; the accent where it isn't said. */
  status?: Status;
  sections: Pick<CrossSection, "id" | "at" | "bearing" | "from" | "after" | "afterDecks">[];
  drawing?: MapDrawing;
  drawn?: StreetPlans[number]["drawn"];
};
export type StreetPress = {
  /** The OpenStreetMap way pressed. */
  way: number;
  /** Where, `[lat, lng]`. */
  at: Point;
};
/** `far`: zoomed out past where streets are drawn; `error`: OpenStreetMap didn't answer. */
export type StreetStatus = "far" | "loading" | "ready" | "error";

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
   * for a panel over its left edge, `top` for a card over its top. No
   * further off than `minZoom`, though some of them are past its edges.
   * `unseen`, a sheet covering all of it: at once.
   */
  fit: (
    points: Point[],
    options?: {
      bottom?: number;
      left?: number;
      top?: number;
      minZoom?: number;
      maxZoom?: number;
      unseen?: boolean;
    },
  ) => void;
  /**
   * Centers the points in the part of the map a sheet leaves open, at the
   * current zoom; it zooms out if they reach past that part, till all of
   * them show, and, zoomed far out, in to frame them.
   */
  center: (points: Point[], options?: { bottom?: number; maxZoom?: number; unseen?: boolean }) => void;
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
  /** The one picked was pressed, not just drawn: a corner has a handle that rounds it. */
  roundable?: boolean;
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
  /** How it's drawn: point by point, or with a tool that makes a whole shape. */
  drawTool?: DrawTool;
  /** Such a tool has made its shape. */
  onDrawDone?: () => void;
  /** The map's own shapes where it was pressed, with the tool that takes them. */
  onMapShapes?: (found: FoundShapes) => void;
  /** What the drawing would become, shown over it. */
  proposed?: readonly Point[] | null;
  /**
   * Something along the drawing is edited, not the drawing: its line is thin
   * and its points gone till the pointer is by it; a press on it on touch
   * asks for it back (`onPointPick` with null). `away`: gone altogether,
   * while the project's roads are drawn where it runs.
   */
  quiet?: boolean | "away";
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
  /** Streets drawn to scale: OpenStreetMap's lane by lane, planned layouts, sections' cuts. */
  streets?: StreetLayer;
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
