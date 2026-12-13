"use client";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import maplibregl from "maplibre-gl";
import "./project-map.css";
import { useTheme } from "./theme-toggle";
import { Building2, Info, Layers, LoaderCircle, Minus, Plus, Telescope, X } from "lucide-react";
import {
  categoryLabels,
  cities,
  finishYear,
  type ListProject,
  norwayBounds,
  type Point,
  statuses,
  type ViewBounds,
} from "../lib/data";
import { projectPoints } from "../lib/project-filters";
import { isUncertain } from "../lib/time-travel";
import { type MapView, storedMapView, storeMapView } from "../lib/explore-state";
import {
  formatLength,
  formatRef,
  type OsmCandidate,
  osmColors,
  osmModeLabels,
  osmStatusLabels,
} from "../lib/osm-candidates";
import type { SnapStatus } from "../lib/osm-snap-source";
import {
  allFamilies,
  lengthOf,
  lineFamilies,
  pixel,
  simplifyWorld,
  toLatLng,
  toWorld,
  type SnapNetwork,
  type Spot,
  type XY as WorldXY,
} from "../lib/osm-snap";
import { cx } from "../lib/cn";
import { extentPoints, inMapGroup, mapGroupExtent, placeExtent } from "../lib/places";
import { mobileQuery, reducedMotion, useMediaQuery } from "../lib/media";
import ActionSheet, { SwitchTrack, type SheetAction } from "./action-sheet";
import { Radio } from "./choice-mark";
import { useDropdownShield } from "./dropdown-shield";
import { iconButton, mapControlButton, mapControlDivider, mapControls } from "../lib/ui";
import type { SectionLine } from "../lib/entur";
import type { TransitLine, TransitMode } from "../lib/transit";
import { addRoadSign, placeRoadSigns, roadSignSource } from "./road-style";
import type { TransitMarks } from "./transit-state";
import {
  addMarkImage,
  type BaseTone,
  basemapEnabled,
  cityLabelFilters,
  enturCredit,
  localize,
  mapAttribution,
  type MapLayer,
  norwegianName,
  osmAttribution,
  projectMarks,
  type ProjectMarks,
  readBaseStyle,
} from "./map-style";
import MapLegend from "./map-legend";
import {
  bandWeight,
  type Drawn,
  drawnOf,
  dotFeature,
  dotRadius,
  appearState,
  type DotState,
  dotSource,
  emptyCollection,
  featureState,
  hitAt,
  type Hit,
  projectLayers,
  projectSources,
  selectingState,
  shapeFeature,
  type ShapeState,
  shapeSource,
  statusStack,
  Tier,
} from "./map-projects";
import { circleSize, clusterZoom, type Group, groupsAt, pillHeight } from "./map-groups";
import {
  areaInSight,
  type Box,
  boundsZoom,
  boxOf,
  closestOnSegment,
  distanceToPath,
  framing,
  glZoom,
  limitsOf,
  lineInSight,
  mapAlive,
  padBox,
  pointOf,
  screenOf,
  viewOf,
  watchRemoval,
  worldAt,
  worldOf,
  type XY,
  zoomOf,
} from "./map-view";
import { mapTooltip, type MapTooltip } from "./map-tooltip";

/**
 * The transit layer's map code (its style, marks, vehicles and tooltips),
 * loaded only once the layer is turned on: the map costs nothing more
 * while it's off.
 */
type TransitKit = typeof import("./transit-map");
let transitCode: Promise<TransitKit> | null = null;
const loadTransitKit = () => (transitCode ??= import("./transit-map"));

/**
 * Snapping's tile reader (vector tiles, pbf), loaded once a drawing snaps:
 * the map costs nothing more without it.
 */
type SnapKit = typeof import("../lib/osm-snap-source");
let snapCode: Promise<SnapKit> | null = null;
let snapLoaded: SnapKit | null = null;
const loadSnapKit = () =>
  (snapCode ??= import("../lib/osm-snap-source").then((kit) => (snapLoaded = kit)));

// Snapping reaches this far from the pointer, and corners a little less.
const snapReach = { fine: 12, coarse: 22 };

/** A view's corners in snapping's world (see osm-snap.ts), grown by a fraction each way. */
function worldView(map: maplibregl.Map, pad = 0): [WorldXY, WorldXY] {
  const bounds = map.getBounds();
  const dy = (bounds.getNorth() - bounds.getSouth()) * pad;
  const dx = (bounds.getEast() - bounds.getWest()) * pad;
  return [
    toWorld([bounds.getNorth() + dy, bounds.getWest() - dx]),
    toWorld([bounds.getSouth() - dy, bounds.getEast() + dx]),
  ];
}

/** An SVG path through points on the map's container, closed or not. */
const pathThrough = (points: XY[], closed: boolean) =>
  points.length
    ? `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}${closed ? "Z" : ""}`
    : "";

/**
 * OpenStreetMap candidates, for moderators: drawn beneath the projects, so
 * a project over one still takes the click.
 */
export type OsmLine = {
  candidate: OsmCandidate;
  title: string;
  /** New, already covered by a project, or hidden by a moderator. */
  state: "new" | "exists" | "dismissed";
  /** The covering project's title. */
  match?: string;
};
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
  /** Whether its lines, stations and names show. */
  network: boolean;
  /** Whether its live vehicles show; hidden, they aren't followed at all. */
  vehicles: boolean;
  /** The speed view: each corridor one line, coloured by its speed limit. */
  speeds?: boolean;
  /** Every project, for the speed view's railways being built to name theirs. */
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
};
/** A right click on the map: the point under it at the map's zoom, and where on screen. */
export type PointPick = "one" | "range" | "toggle";

export type MapContextMenuAt = { point: Point; zoom: number; x: number; y: number };

/** A view the map has settled on, and the area it covers. */
export type MapViewChange = MapView & { bounds: ViewBounds };

const layerOptions: ReadonlyArray<{
  value: MapLayer;
  label: string;
  swatch: string;
}> = [
  {
    value: "standard",
    label: "Oversiktskart",
    swatch:
      "bg-[linear-gradient(32deg,#e0e9d4_0_35%,white_35%_45%,#e9e4d8_45%_65%,#d4e4e0_65%)] saturate-[0.3] dark:bg-[linear-gradient(32deg,#1d201e_0_35%,#3b3e3c_35%_45%,#252826_45%_65%,#161a1c_65%)]",
  },
  {
    value: "streets",
    label: "Gatekart",
    swatch:
      "bg-[repeating-linear-gradient(36deg,transparent_0_8px,#fff_8px_11px,transparent_11px_24px),repeating-linear-gradient(-38deg,#e3ebd9_0_12px,#fff_12px_16px,#e7e2d9_16px_27px)]",
  },
  {
    value: "osm",
    label: "OpenStreetMap",
    swatch:
      "bg-[repeating-linear-gradient(-38deg,transparent_0_9px,#f7fabf_9px_12px,transparent_12px_22px),repeating-linear-gradient(40deg,#f2efe9_0_10px,#e8a7a3_10px_13px,#cdebb0_13px_25px)]",
  },
];

// Rows as in the other menus: a tint at once on hover, a radio by each layer.
const layerOptionButton = cx(
  "flex min-h-11 w-full items-center gap-2.5 rounded-lg px-1.5 py-1 text-left text-ui text-ink -outline-offset-2",
  "hover:bg-surface-muted focus-visible:bg-surface-muted aria-pressed:font-medium",
);
// A map layer's preview, or an overlay's icon in the same frame.
// (`cx` doesn't merge, so the background is the caller's: `bg-surface`
// under a swatch, `bg-surface-muted` behind an icon.)
const layerThumb =
  "flex h-8 w-10 shrink-0 items-center justify-center rounded-md border border-border";
// A part of an overlay: its icon unframed, its label under the overlay's.
const nestedThumb = "flex h-8 w-10 shrink-0 items-center justify-center text-muted";

/** The halo round shapes and dots, in the base map's tone (see project-map.css). */
const haloOf = (tone: BaseTone) => (tone === "dark" ? "rgb(12,12,12)" : "#ffffff");

// ---------------------------------------------------------------------------
// Tooltips' content.

const clusterLabel = (count: number, city?: string) => {
  const projects = `${count} ${count === 1 ? "prosjekt" : "prosjekter"}`;
  return city ? `${projects} ${inMapGroup(city)}` : projects;
};
/** A group's count and what to do about it, over the balloon (desktop). */
function clusterTooltip(count: number, city?: string) {
  const tooltip = document.createElement("div");
  const title = document.createElement("strong");
  title.className = "block text-ui font-semibold";
  title.textContent = clusterLabel(count, city);
  const meta = document.createElement("span");
  meta.className = "mt-0.5 block text-xs text-muted";
  meta.textContent = "Zoom inn for å se dem";
  tooltip.append(title, meta);
  return tooltip;
}
function projectTooltip(project: ListProject) {
  const tooltip = document.createElement("div");
  const title = document.createElement("strong");
  title.className = "block text-ui font-semibold";
  title.textContent = project.title;
  const meta = document.createElement("span");
  meta.className = "mt-0.5 block text-xs text-muted";
  meta.textContent = [
    categoryLabels(project.categories).join(", "),
    statuses[project.status].label + (isUncertain(project) ? " (usikkert)" : ""),
    finishYear(project),
  ]
    .filter(Boolean)
    .join(" · ");
  tooltip.append(title, meta);
  return tooltip;
}
function osmTooltip({ candidate, title, match }: OsmLine, draw: boolean) {
  const tooltip = document.createElement("div");
  const heading = document.createElement("strong");
  heading.className = "block text-ui font-semibold";
  heading.textContent = title;
  const meta = document.createElement("span");
  meta.className = "mt-0.5 block text-xs text-muted";
  meta.textContent = [
    osmStatusLabels[candidate.status],
    osmModeLabels[candidate.mode],
    candidate.ref && formatRef(candidate.ref),
    formatLength(candidate.length),
  ]
    .filter(Boolean)
    .join(" · ");
  tooltip.append(heading, meta);
  if (match) {
    const exists = document.createElement("span");
    exists.className = "mt-0.5 block text-xs text-muted";
    exists.textContent = `Finnes: ${match}`;
    tooltip.append(exists);
  }
  if (draw) {
    const use = document.createElement("span");
    use.className = "mt-0.5 block text-xs text-muted";
    use.textContent = "Klikk for å bruke som trasé";
    tooltip.append(use);
  }
  return tooltip;
}

// ---------------------------------------------------------------------------
// OpenStreetMap candidates.

const osmSource = "osm-lines";
const osmSelectingState = "osmSelecting";
const osmLineWeight = (selected: boolean) => (selected ? 6 : 3.5);
const osmHoverWeight = 5.5;
// Proposed lines dotted: round dots spaced evenly at every zoom.
const osmDots = [0.1, 7];

function osmLayers(halo: string): maplibregl.LayerSpecification[] {
  const flag = (key: string): maplibregl.ExpressionSpecification => ["boolean", ["feature-state", key], false];
  // With one picked, the others step back.
  const stepBack: maplibregl.ExpressionSpecification = [
    "case",
    ["all", ["boolean", ["global-state", osmSelectingState], false], ["!", flag("s")]],
    0.45,
    1,
  ];
  const dismissed = (on: number, off: number): maplibregl.ExpressionSpecification => [
    "case",
    ["get", "dismissed"],
    on,
    off,
  ];
  const weight: maplibregl.ExpressionSpecification = [
    "case",
    flag("s"),
    osmLineWeight(true),
    flag("h"),
    osmHoverWeight,
    osmLineWeight(false),
  ];
  const round = { "line-cap": "round", "line-join": "round" } as const;
  // Dotted lines, one layer for each width, so the dots keep their spacing.
  const dotted = (id: string, state: "normal" | "h" | "s", width: number): maplibregl.LayerSpecification => ({
    id,
    type: "line",
    source: osmSource,
    filter: ["==", ["get", "proposed"], true],
    layout: round,
    paint: {
      "line-color": ["get", "color"],
      "line-width": [
        "case",
        state === "s"
          ? flag("s")
          : state === "h"
            ? ["all", flag("h"), ["!", flag("s")]]
            : ["all", ["!", flag("h")], ["!", flag("s")]],
        width,
        0,
      ],
      "line-opacity": ["*", dismissed(0.45, 1), stepBack],
      "line-dasharray": osmDots.map((length) => length / width),
    },
  });
  return [
    // Casings first, so no candidate's halo cuts through another's line.
    {
      id: "osm-casing",
      type: "line",
      source: osmSource,
      layout: round,
      paint: {
        "line-color": halo,
        "line-width": ["+", weight, 4],
        "line-opacity": ["*", dismissed(0.4, 0.9), stepBack],
      },
    },
    {
      id: "osm-line",
      type: "line",
      source: osmSource,
      filter: ["==", ["get", "proposed"], false],
      layout: round,
      paint: {
        "line-color": ["get", "color"],
        "line-width": weight,
        "line-opacity": ["*", dismissed(0.45, 1), stepBack],
      },
    },
    dotted("osm-dotted", "normal", osmLineWeight(false)),
    dotted("osm-dotted-hovered", "h", osmHoverWeight),
    dotted("osm-dotted-picked", "s", osmLineWeight(true)),
  ];
}

function osmFeatures(lines: OsmLine[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: lines.map(({ candidate, state }) => ({
      type: "Feature",
      geometry: {
        type: "MultiLineString",
        coordinates: candidate.lines.map((line) => line.map(([lat, lng]) => [lng, lat])),
      },
      properties: {
        id: candidate.id,
        color: osmColors[candidate.kind],
        proposed: candidate.status === "proposed",
        dismissed: state === "dismissed",
      },
    })),
  };
}

// ---------------------------------------------------------------------------
// The style the map is drawn with.

// MapLibre's workers start as its code comes in, while the page renders,
// rather than once the map is made, which holds up the projects' first draw.
if (typeof window !== "undefined") maplibregl.prewarm();

/** No base map (Playwright runs, see basemapEnabled): the page shows through. */
const blankStyle: maplibregl.StyleSpecification = { version: 8, sources: {}, layers: [] };

/** Focus as a press gives it: no ring shown, nothing scrolled. */
const quietFocus = (element: HTMLElement | null | undefined) =>
  element?.focus({ preventScroll: true, focusVisible: false } as FocusOptions);

/** Leaves at full speed and settles gently, sharper than MapLibre's own curve. */
const easeOut = (t: number) => 1 - (1 - t) ** 4;
/** A pan in step with a drawer sliding (450ms, easing out). */
const panEase = (t: number) => 1 - (1 - t) ** 5;
/** MapLibre's flyTo's own easing, gentler, for a group's zoom. */
const groupEase = (t: number) => 1 - (1 - t) ** 1.5;
/** Resolves once the next frame has been painted. */
const afterPaint = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve)));

/** A project as drawn, with what's on screen for it and the state it's drawn in. */
type Entry = Drawn & {
  /** Its place in the order the projects came in. */
  order: number;
  /**
   * Focusable stand-ins over the shape and the dot, for the keyboard and
   * assistive technology: the shape's kept while the project is drawn, the
   * dot's only while the dot shows.
   */
  shapeButton: HTMLButtonElement | null;
  dotButton: HTMLButtonElement | null;
  shape: ShapeState;
  dotState: DotState;
};

const noProjects: ListProject[] = [];
const noPoints: Point[] = [];
const noSelect = () => {};
const noOverlays: MapOverlay[] = [];
const noIds: string[] = [];
const noIndices: readonly number[] = [];

type Props = {
  projects?: ListProject[];
  /** Drawing maps open on this place's preset view. */
  city?: string;
  /**
   * Explorer: where to open; otherwise the last view here, or all of Norway.
   * Drawing maps: where to open in place of the place's preset view.
   */
  initialView?: MapView | null;
  onViewChange?: (view: MapViewChange) => void;
  onReady?: (api: MapApi) => void;
  /** The user starts panning or zooming the map by hand: a drag, a pinch or a double tap. */
  onGestureStart?: () => void;
  /**
   * The user moves the map by hand in any way: a drag, a pinch, the wheel,
   * a double tap, the keyboard or the zoom buttons.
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
  /** Something else sits above the drawer for now: the credits fold away. */
  foldCredits?: boolean;
  selectedId?: string | null;
  /**
   * Drawn selected along with the open project, standing out as it does:
   * an open programme's sections.
   */
  selectedGroup?: string[];
  onSelect?: (id: string | null) => void;
  draw?: boolean;
  /** Small inline map: no layer menu. */
  compact?: boolean;
  /** A preview framed on its projects; the explorer's view is left alone. */
  frame?: boolean;
  /** A preview framed on these points (a place, say) instead of its projects. */
  framePoints?: Point[];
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
  /**
   * Where the zoom and layer controls go instead of over the map, such as a
   * slot on the mobile drawer so they move with it. `null` holds them back
   * until that slot exists.
   */
  controlsContainer?: HTMLElement | null;
  /** Moderators' OpenStreetMap mode; on a drawing map, a click picks a line
   * to be the drawing. */
  osm?: OsmLayer;
  /** The transit layer, while it's on. */
  transit?: TransitLayer;
  /** A right click on the map: the point under it, and where on screen. */
  onContextMenu?: (at: MapContextMenuAt) => void;
  /** Switchable layers in the layer menu; the button shows when one is on. */
  overlays?: MapOverlay[];
  /**
   * The map's modes (Tidsreise, Kollektivtransport …), each a switch in
   * Visninger, beside Kartlag; its button shows when one is on.
   */
  modes?: MapOverlay[];
  /** What the statuses' colours and lines mean, in the top-left corner. */
  legend?: boolean;
  /** No zoom or layer buttons: a map only looked at (the front page's). */
  hideControls?: boolean;
  /** How far the legend steps in, past what lies over the map's corner. */
  legendOffset?: { top?: number | string; left?: number | string };
  /** Tidsreise is on: the legend explains faint, uncertain projects. */
  legendUncertain?: boolean;
  /** The transit layer's speed view is on: the legend gives its colours. */
  legendSpeeds?: boolean;
};

/** What lies under the pointer, for each kind of thing on the map that answers it. */
type Pointer<T> = {
  /** What's under a point of the map's container. */
  at: (point: XY) => T | null;
  /** Hovered: what's under the pointer, or null; where it is, while on the map. */
  hover: (target: T | null, point: XY | null) => void;
  /** Pressed. */
  press: (target: T) => void;
};

/** The metric scale bar's length and label: a round distance at most `max` pixels long. */
function scaleOf(map: maplibregl.Map, max: number) {
  const view = viewOf(map);
  const y = view.height / 2;
  const a = pointOf(worldAt(view, [0, y]));
  const b = pointOf(worldAt(view, [max, y]));
  // Along the parallel through the middle, as Leaflet measured.
  const metres = new maplibregl.LngLat(a[1], a[0]).distanceTo(new maplibregl.LngLat(b[1], b[0]));
  const round = (value: number) => {
    const power = 10 ** (`${Math.floor(value)}`.length - 1);
    const d = value / power;
    return power * (d >= 10 ? 10 : d >= 5 ? 5 : d >= 3 ? 3 : d >= 2 ? 2 : 1);
  };
  const length = round(metres);
  return {
    width: Math.round((max * length) / metres),
    label: length < 1000 ? `${length} m` : `${length / 1000} km`,
  };
}

export default function ProjectMap({
  projects = noProjects,
  city,
  initialView = null,
  onViewChange,
  onReady,
  onGestureStart,
  onUserMove,
  bottomInset,
  leftInset,
  foldCredits = false,
  selectedId = null,
  selectedGroup = noIds,
  onSelect = noSelect,
  draw = false,
  compact = false,
  frame = false,
  framePoints,
  points = noPoints,
  geometryType = "area",
  onPointsChange,
  extendFrom = null,
  pickedPoints = noIndices,
  onPointPick,
  snap = false,
  onSnapStatus,
  controlsContainer,
  osm,
  transit,
  overlays = noOverlays,
  modes = noOverlays,
  hideControls = false,
  legend = false,
  legendOffset,
  legendUncertain = false,
  legendSpeeds = false,
  onContextMenu,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  // Each project as drawn, in the order they came in, kept while the
  // project is unchanged so filtering touches only those that come and go.
  const drawnRef = useRef(new Map<string, Entry>());
  const drawProjectsRef = useRef<(projects: ListProject[]) => void>(() => {});
  // Regroups projects, e.g. so the selected one leaves its group.
  const clusterRef = useRef(() => {});
  // The group each grouped project is drawn in, as of the last grouping.
  const groupOfRef = useRef(new Map<string, maplibregl.Marker>());
  // Restyles projects for the current selection and highlight.
  const styleRef = useRef<(...ids: (string | null)[]) => void>(() => {});
  const projectsRef = useRef(projects);
  // Editing an existing shape opens framed on it.
  const initialPoints = useRef(points);
  // The shape as drawn now: once it has points, a new place leaves the view.
  const drawnPoints = useRef(points);
  useEffect(() => {
    drawnPoints.current = points;
  });
  const framedOnce = useRef(false);
  // A preview frames these once, as it opens.
  const framed = useRef(framePoints);
  // As `frame`, which an effect below shadows.
  const preview = frame;
  const startView = useRef(initialView);
  const selectedRef = useRef(selectedId);
  const groupRef = useRef(new Set(selectedGroup));
  const highlightedRef = useRef<string | null>(null);
  /** The alignment or dot under the pointer on the map, drawn as its card's hover draws it. */
  const pointedRef = useRef<string | null>(null);
  const handlers = useRef<{
    onSelect: (id: string | null) => void;
    onViewChange?: (view: MapViewChange) => void;
    onReady?: (api: MapApi) => void;
    onGestureStart?: () => void;
    onUserMove?: () => void;
    bottomInset?: () => number;
    leftInset?: () => number;
    onContextMenu?: (at: MapContextMenuAt) => void;
    draw: boolean;
    commit: (next: Point[], picked?: number[]) => void;
    pick?: (index: number | null, how: PointPick) => void;
    picked: readonly number[];
  }>({ onSelect, onViewChange, onReady, draw, commit: () => {}, picked: [] });
  const resizing = useRef(false);
  // Set while the map catches up with its container's new size and place.
  const syncing = useRef(false);
  const syncRef = useRef(() => {});
  // Starts or ends a resize by hand (see `reach`).
  const holdRef = useRef((on: boolean) => {
    resizing.current = on;
  });
  // Reports the view as it stands, once the map settles.
  const reportRef = useRef(() => {});
  // What answers the pointer, topmost first: the projects, then the OSM
  // candidates. What lies under neither is the transit layer's.
  const projectPointer = useRef<Pointer<Hit> | null>(null);
  const osmPointer = useRef<Pointer<string> | null>(null);
  // A press on a drawing map, which draws.
  const drawClick = useRef<((event: maplibregl.MapMouseEvent) => void) | null>(null);
  const transitPointer = useRef<{
    hover: (point: XY | null) => void;
    press: (event: maplibregl.MapMouseEvent) => void;
    pressedOther: () => void;
  } | null>(null);
  // The projects' dots and groups as last placed, for the base map's labels
  // to keep clear of (see projectMarks).
  const marksRef = useRef<ProjectMarks>({ type: "FeatureCollection", features: [], cities: [] });
  const pushMarks = useRef(() => {});
  // The projects' and candidates' data, as last given to the map: the
  // style carries it, so a style set afresh draws them still.
  const projectData = useRef({ shapes: emptyCollection(), dots: emptyCollection() });
  const osmData = useRef(emptyCollection());
  // Sets the style afresh from what's on now; set once the map is made.
  const restyle = useRef(() => {});
  // The base style as last read, before it's made ours; null without one.
  const baseJson = useRef<maplibregl.StyleSpecification | null>(null);
  // Feature state set afresh after the style is, if it came back new.
  const restateRef = useRef(() => {});
  // Drawing maps and previews have no transit layer.
  const transitOn = Boolean(transit) && !draw && !compact && !frame;
  const transitNetwork = transit?.network ?? true;
  const transitVehicles = transit?.vehicles ?? true;
  const transitSpeeds = transit?.speeds ?? false;
  // Its code, once it's first turned on.
  const [kit, setKit] = useState<TransitKit | null>(null);
  const kitRef = useRef<TransitKit | null>(null);
  useEffect(() => {
    kitRef.current = kit;
    if (!transitOn || kit) return;
    let live = true;
    loadTransitKit()
      .then((loaded) => {
        if (live) setKit(loaded);
      })
      .catch(() => {
        /* Retried the next time the layer is turned on. */
        transitCode = null;
      });
    return () => {
      live = false;
    };
  }, [transitOn, kit]);
  const transitSelect = useRef(transit?.onSelect);
  const transitCover = useRef(transit?.cover);
  // A station or stretch just picked, to keep clear of what shows it.
  const transitPicked = useRef<Point | null>(null);
  const transitSelected = useRef(transit?.selectedId ?? null);
  const transitStations = useRef(transit?.picked ?? []);
  // Lines brought out, by who asks, the first that asks winning: the
  // panel, an open vehicle's card, a picked stretch.
  const transitHighlight = useRef<string[] | null>(transit?.highlight ?? null);
  const transitVehicle = useRef<string | null>(null);
  // The station under the pointer.
  const transitHovered = useRef<string | null>(null);
  const transitKept = useRef<string[] | null>(transit?.kept ?? null);
  const transitLinesRef = useRef(transit?.lines ?? null);
  const transitNetworkRef = useRef(transit?.network ?? true);
  const transitProjectsRef = useRef(transit?.projects ?? null);
  const transitOnProject = useRef(transit?.onProject);
  const vehicleOpen = useRef(false);
  // Sets the marks on the map as they stand now; a no-op until it can.
  const transitRemark = useRef(() => {});
  const transitMarks = (): TransitMarks => ({
    picked: transitStations.current,
    hovered: transitHovered.current,
    highlight:
      transitHighlight.current ??
      (transitVehicle.current ? [transitVehicle.current] : null) ??
      transitKept.current,
  });
  const osmSelect = useRef(osm?.onSelect);
  const osmSelected = useRef(osm?.selectedId ?? null);
  // Restyles the candidates for the current selection.
  const osmStyle = useRef<(previous: string | null, next: string | null) => void>(() => {});
  // Feature state for the candidates, set afresh after a new style.
  const osmRestate = useRef(() => {});
  // The map is made, and takes moves and input.
  const [ready, setReady] = useState(false);
  // Its style is in: what's added to it can be.
  const [styled, setStyled] = useState(false);
  // Counts styles set afresh, so what's added to the map follows each.
  const [styleCount, setStyleCount] = useState(0);
  // Which of the controls' menus is open: Kartlag, or Visninger (the modes).
  const [openMenu, setOpenMenu] = useState<"layers" | "modes" | null>(null);
  const layersOpen = openMenu !== null;
  const setLayersOpen = useCallback((open: boolean) => setOpenMenu(open ? "layers" : null), []);
  const [layer, setLayer] = useState<MapLayer>(draw ? "osm" : "standard");
  const [mapMessage, setMapMessage] = useState("");
  // Whether the live vehicles of the area in view are still on their way.
  const [vehiclesLoading, setVehiclesLoading] = useState(false);
  // On a drawer the map's credits ride with the controls, folded behind a
  // button: a tap opens them, and moving the map folds them again.
  const docked = controlsContainer !== undefined;
  const [creditsOpen, setCreditsOpen] = useState(false);
  // Folded as something takes their place; they stay folded after.
  const [creditsFolded, setCreditsFolded] = useState(foldCredits);
  if (creditsFolded !== foldCredits) {
    setCreditsFolded(foldCredits);
    if (foldCredits) setCreditsOpen(false);
  }
  // The scale bar, metric, under 80px.
  const [scale, setScale] = useState<{ width: number; label: string } | null>(null);
  // Shapes outlined to stand out from the base map; see project-map.css.
  const theme = useTheme();
  const darkBase = theme === "dark" && layer === "standard";
  const baseTone: BaseTone = darkBase ? "dark" : "light";
  const layerMenu = useRef<HTMLDivElement>(null);
  const layerButton = useRef<HTMLButtonElement>(null);
  const modeButton = useRef<HTMLButtonElement>(null);
  // Phones choose a layer from a sheet; the sheet minds its own focus.
  const mobile = useMediaQuery(mobileQuery);
  // Desktop: a dropdown as the others are (see dropdown.tsx). A clear layer
  // takes the pointer from all but the menu and its button, and a press on
  // it only closes the menu.
  const {
    shield: layerShield,
    show: showLayerShield,
    hide: hideLayerShield,
  } = useDropdownShield(openMenu === "modes" ? modeButton : layerButton, () => setLayersOpen(false));
  useLayoutEffect(() => {
    const popup = layerMenu.current;
    if (!layersOpen || mobile || !popup) return;
    // The layer first, so the menu lands over it in the top layer.
    showLayerShield();
    popup.showPopover();
    // Above the controls, their right edges lined up.
    const place = () => {
      const button = layerButton.current?.parentElement?.getBoundingClientRect();
      if (!button) return;
      popup.style.right = `${Math.round(window.innerWidth - button.right)}px`;
      popup.style.bottom = `${Math.round(window.innerHeight - button.top + 8)}px`;
    };
    place();
    popup
      .querySelector<HTMLButtonElement>('[aria-pressed="true"], [role="switch"]')
      ?.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      if (popup.matches(":popover-open")) popup.hidePopover();
      hideLayerShield();
    };
  }, [layersOpen, openMenu, mobile, showLayerShield, hideLayerShield]);
  useEffect(() => {
    if (!layersOpen || mobile) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        (openMenu === "modes" ? modeButton : layerButton).current?.focus();
        setLayersOpen(false);
      }
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [layersOpen, mobile, openMenu, setLayersOpen]);
  useEffect(() => {
    handlers.current = {
      onSelect,
      onViewChange,
      onReady,
      onGestureStart,
      onUserMove,
      bottomInset,
      leftInset,
      onContextMenu,
      draw,
      commit(next, picked) {
        onPointsChange?.(next, picked);
      },
      pick: onPointPick,
      picked: pickedPoints,
    };
  }, [
    onSelect,
    onViewChange,
    onReady,
    onGestureStart,
    onUserMove,
    bottomInset,
    leftInset,
    onContextMenu,
    draw,
    onPointsChange,
    onPointPick,
    pickedPoints,
  ]);

  // What the style is made from, read as it's made.
  const quietTransit = projects.length > 0;
  const transitQuiet = useRef(quietTransit);
  const styleInputs = useRef({
    layer,
    tone: baseTone,
    transit: transitOn,
    network: transitNetwork,
    speeds: transitSpeeds,
    selecting: false,
    osmSelecting: false,
  });
  /** The whole style: the base map, the transit layer, the candidates, the projects. */
  const compose = (): maplibregl.StyleSpecification => {
    const { layer, tone, transit, network, speeds, selecting, osmSelecting } = styleInputs.current;
    const base = baseJson.current;
    let style = base ? localize(base, layer === "standard", tone) : blankStyle;
    const kit = kitRef.current;
    if (transit && kit) {
      style = kit.withTransit(style, tone, network, transitQuiet.current, speeds);
      style = kit.withBusRoute(style, mapRef.current);
    }
    // What the map placed itself (the road signs, the marks keeping labels
    // clear of the projects) carries over as it is.
    const live = mapRef.current;
    const sources = { ...style.sources };
    for (const id of [roadSignSource, projectMarks]) {
      const source = live?.style ? live.getSource<maplibregl.GeoJSONSource>(id) : undefined;
      if (source && sources[id]) sources[id] = source.serialize();
    }
    const halo = haloOf(tone);
    const accent =
      (container.current && getComputedStyle(container.current).getPropertyValue("--color-accent").trim()) ||
      "#1f5a43";
    return {
      ...style,
      state: {
        ...style.state,
        [selectingState]: { default: selecting },
        [osmSelectingState]: { default: osmSelecting },
      },
      sources: {
        ...sources,
        [osmSource]: { type: "geojson", data: osmData.current, promoteId: "id" },
        ...projectSources(projectData.current.shapes, projectData.current.dots),
      },
      layers: [...style.layers, ...osmLayers(halo), ...projectLayers({ halo, accent })],
    };
  };

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    // The region around it carries the map's name; the canvas says what its keys do.
    const label = "Flytt kartet med piltastene, zoom med + og −";
    const map = new maplibregl.Map({
      container: element,
      style: compose(),
      center: [cities.Oslo.center[1], cities.Oslo.center[0]],
      zoom: glZoom(13),
      minZoom: glZoom(draw ? 4 : 3),
      maxZoom: glZoom(19),
      // Explorer: half steps, so all of Norway fits snugly above the mobile
      // drawer as well as beside the desktop list.
      zoomSnap: draw ? 1 : 0.5,
      doubleClickZoom: !draw,
      // A map of places: north stays up, and it lies flat.
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      maxPitch: 0,
      // The container is watched instead (below), which also sees panels.
      trackResize: false,
      attributionControl: false,
      // Labels fade in, MapLibre's way, rather than showing at once: with no
      // fade, MapLibre places every label afresh on every frame of a pan
      // or zoom, most of a frame's work. Faded, it places them every 300 ms.
      fadeDuration: 300,
      // A 3x phone's canvas at full density is 5 MP to fill each frame; at
      // 2x the map looks the same and costs less than half.
      pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
      locale: { "Map.Title": label },
    });
    // Finn's wheel: a notch zooms half a level, and the map rests on its
    // zoom steps (zoomSnap). A trackpad zooms freely, as a pinch does, and
    // settles on the nearest step after (below).
    map.scrollZoom.setWheelZoomRate(1 / 100);
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();
    const canvas = map.getCanvas();
    // The region is the container's; the canvas is what keys move.
    canvas.removeAttribute("role");
    canvas.setAttribute("role", "application");
    canvas.setAttribute("aria-roledescription", "kart");
    canvas.setAttribute("aria-label", label);
    mapRef.current = map;
    watchRemoval(map);
    // Before the style is in, MapLibre throws: set once it loads.
    restyle.current = () => {
      if (!map.style) return;
      map.setStyle(compose(), { diff: true });
    };
    // Its sources are there once the style is read, before anything has
    // drawn: the projects go in then, so the first frame draws them.
    map.once("style.load", () => setStyled(true));
    map.on("styleimagemissing", ({ id }: { id: string }) => {
      if (id === projectMarks) addMarkImage(map);
      else if (!kitRef.current?.addTransitImage(map, id)) addRoadSign(map, id);
    });
    // A style built afresh (rather than changed in place) starts with
    // nothing added and no feature state. MapLibre says "style.load" after
    // every change in place too; only a new style object is a new build.
    let built: unknown = null;
    map.on("style.load", () => {
      if (map.style === built) return;
      built = map.style;
      setStyleCount((count) => count + 1);
      restateRef.current();
    });

    // What's under the pointer, read once a frame, by what answers it,
    // topmost first. The pointer takes no part while the map is dragged:
    // the shape it was over stays lit, as if still under it, until the
    // pointer moves after the drag; its tooltip goes away for the pan.
    let dragging = false;
    let pointer: { point: XY; target: EventTarget | null } | null = null;
    let hoverFrame = 0;
    const read = () => {
      hoverFrame = 0;
      const at = pointer;
      const onMap = Boolean(at && at.target === canvas);
      const point = onMap && at ? at.point : null;
      const projects = projectPointer.current;
      const candidates = osmPointer.current;
      const hit = point && projects ? projects.at(point) : null;
      const line = point && !hit && candidates ? candidates.at(point) : null;
      projects?.hover(hit, point);
      candidates?.hover(line, point);
      transitPointer.current?.hover(point && !hit && !line ? point : null);
      element.classList.toggle("is-over-project", Boolean(hit || line));
    };
    const move = (event: maplibregl.MapMouseEvent) => {
      if (dragging) return;
      pointer = { point: [event.point.x, event.point.y], target: event.originalEvent.target };
      hoverFrame ||= requestAnimationFrame(read);
    };
    const out = () => {
      pointer = null;
      cancelAnimationFrame(hoverFrame);
      hoverFrame = 0;
      read();
    };
    // Touch has no hover, and a touch keeps the target it started on.
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
    map.on("mousemove", (event) => {
      if (fine.matches) move(event);
    });
    map.on("mouseout", out);
    map.on("dragstart", () => {
      setCreditsOpen(false);
      handlers.current.onUserMove?.();
      handlers.current.onGestureStart?.();
      dragging = true;
      cancelAnimationFrame(hoverFrame);
      hoverFrame = 0;
      projectPointer.current?.hover(null, null);
      osmPointer.current?.hover(null, null);
      transitPointer.current?.hover(null);
    });
    map.on("dragend", () => {
      dragging = false;
    });
    // A press: on a project, it takes focus at once, as a focusable shape
    // would, so focus comes back to it once the project closes.
    map.on("mousedown", (event) => {
      if (event.originalEvent.target !== canvas || event.originalEvent.button !== 0) return;
      const hit = projectPointer.current?.at([event.point.x, event.point.y]);
      if (!hit) return;
      const entry = hit.drawn as Entry;
      const button = hit.part === "dot" ? entry.dotButton : entry.shapeButton;
      // After the press's own focus, which goes to the map; unless the
      // click has opened the project and its panel has taken focus since.
      setTimeout(() => {
        if (document.activeElement === canvas || document.activeElement === document.body)
          quietFocus(button);
      });
    });
    map.on("click", (event) => {
      // Groups, a vehicle's card and the drawing's handles take their own.
      if (event.originalEvent.target !== canvas) return;
      // Drawing, a press draws, or takes the line from OpenStreetMap under it.
      if (handlers.current.draw) return drawClick.current?.(event);
      const point: XY = [event.point.x, event.point.y];
      const hit = projectPointer.current?.at(point);
      if (hit) {
        projectPointer.current?.press(hit);
        transitPointer.current?.pressedOther();
        return;
      }
      const line = osmPointer.current?.at(point);
      if (line) {
        osmPointer.current?.press(line);
        transitPointer.current?.pressedOther();
        return;
      }
      if (!handlers.current.draw) {
        handlers.current.onSelect(null);
        osmSelect.current?.(null);
      }
      transitPointer.current?.press(event);
    });

    // The container grows and shrinks as panels beside it open, close and
    // resize. The geography on screen stays where it is: the edge that moves
    // uncovers or covers map, it doesn't drag it along. Run before paint, so
    // there's no frame where the map has jumped or stands blank.
    let edge = element.getBoundingClientRect();
    const fit = () => {
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dx = rect.left - edge.left;
      const dy = rect.top - edge.top;
      const resized = rect.width !== edge.width || rect.height !== edge.height;
      const before = edge;
      edge = rect;
      if (!resized && !dx && !dy) return;
      // Mid-flight, the flight goes on to where it was going, in the new size.
      if (map.isEasing()) {
        map.resize();
        map.redraw();
        return;
      }
      syncing.current = true;
      // The geography at the new top-left corner, where the old view had it.
      const zoom = zoomOf(map);
      const scale = 2 ** zoom;
      const center = map.getCenter();
      const [cx, cy] = worldOf([center.lat, center.lng]);
      const corner: XY = [cx - before.width / 2 / scale + dx / scale, cy - before.height / 2 / scale + dy / scale];
      map.resize();
      const next = pointOf([corner[0] + rect.width / 2 / scale, corner[1] + rect.height / 2 / scale]);
      map.jumpTo({ center: [next[1], next[0]] });
      // Drawn now, not on the next frame: resizing the canvas cleared it.
      map.redraw();
      syncing.current = false;
      reportRef.current();
    };
    // While the panel beside is dragged, the container reaches under it to
    // the window's left edge, so it keeps its size and place: the map isn't
    // resized or redrawn on every frame, the panel only covers more or less
    // of it. Left again once the drag ends.
    const reach = () => {
      const left = element.parentElement!.getBoundingClientRect().left;
      element.style.left = `${-left}px`;
      element.style.width = `calc(100% + ${left}px)`;
    };
    syncRef.current = () => {
      if (resizing.current) reach();
      else fit();
    };
    // Views are reported once the drag ends.
    holdRef.current = (on) => {
      resizing.current = true;
      if (on) reach();
      else {
        element.style.left = "";
        element.style.width = "";
      }
      fit();
      resizing.current = on;
    };
    const sync = () => syncRef.current();
    const resize = new ResizeObserver(sync);
    resize.observe(element);
    // The container can also move without resizing.
    window.addEventListener("resize", sync);
    // Browsers with swipe navigation anywhere on the page (Arc Search) take
    // a sideways drag as back or forward unless the page cancels its first
    // move, so every move on the map is cancelled. Touchstart isn't, so
    // taps still click.
    const claimTouch = (event: TouchEvent) => {
      if (event.cancelable && map.dragPan.isEnabled()) event.preventDefault();
    };
    element.addEventListener("touchmove", claimTouch, { passive: false });
    // Focus brought to something past the map's edge scrolls nothing.
    const unscroll = () => {
      element.scrollTop = 0;
      element.scrollLeft = 0;
    };
    element.addEventListener("scroll", unscroll);
    // Moves by hand other than a drag; the map's own framing moves it too,
    // so its events can't tell them apart.
    const userMove = () => {
      setCreditsOpen(false);
      handlers.current.onUserMove?.();
    };
    const gesture = () => {
      userMove();
      handlers.current.onGestureStart?.();
    };
    // Where the last pinch or trackpad zoom was, for it to settle around.
    let around: XY | null = null;
    const pinch = (event: TouchEvent) => {
      if (event.touches.length > 1) gesture();
    };
    const pinchMove = (event: TouchEvent) => {
      if (event.touches.length < 2) return;
      const box = element.getBoundingClientRect();
      const [a, b] = [event.touches[0], event.touches[1]];
      around = [(a.clientX + b.clientX) / 2 - box.left, (a.clientY + b.clientY) / 2 - box.top];
    };
    const wheel = (event: WheelEvent) => {
      userMove();
      const box = element.getBoundingClientRect();
      around = [event.clientX - box.left, event.clientY - box.top];
    };
    const keyMove = (event: KeyboardEvent) => {
      if (/^(Arrow\w+|\+|-|=)$/.test(event.key)) userMove();
    };
    element.addEventListener("wheel", wheel, { passive: true });
    element.addEventListener("touchstart", pinch, { passive: true });
    element.addEventListener("touchmove", pinchMove, { passive: true });
    element.addEventListener("dblclick", gesture);
    element.addEventListener("keydown", keyMove);
    // A pinch or a trackpad's zoom ends wherever it lets go; the map then
    // settles on the nearest zoom step, around where it was, as views at
    // rest always lie on them.
    map.on("moveend", (event: { originalEvent?: Event; settling?: boolean }) => {
      const step = map.getZoomSnap();
      if (!step || !event.originalEvent) return;
      const zoom = map.getZoom();
      const snapped = Math.round(zoom / step) * step;
      if (Math.abs(zoom - snapped) < 1e-6) return;
      // Not where the map comes to rest: the view is reported once it has.
      event.settling = true;
      const at = around ?? [element.clientWidth / 2, element.clientHeight / 2];
      map.easeTo({
        zoom: snapped,
        around: map.unproject(at),
        duration: reducedMotion() ? 0 : 200,
        easing: easeOut,
      });
    });
    // The scale bar follows the view; previews are too small for one.
    const measure = () => {
      if (!preview) setScale(scaleOf(map, 80));
    };
    map.on("moveend", measure);
    measure();
    setReady(true);
    return () => {
      cancelAnimationFrame(hoverFrame);
      resize.disconnect();
      window.removeEventListener("resize", sync);
      element.removeEventListener("touchmove", claimTouch);
      element.removeEventListener("scroll", unscroll);
      element.removeEventListener("wheel", wheel);
      element.removeEventListener("touchstart", pinch);
      element.removeEventListener("touchmove", pinchMove);
      element.removeEventListener("dblclick", gesture);
      element.removeEventListener("keydown", keyMove);
      syncRef.current = () => {};
      holdRef.current = () => {};
      restyle.current = () => {};
      mapRef.current = null;
      setReady(false);
      setStyled(false);
      map.remove();
    };
  }, [draw, preview]);

  // The base map: read and set as the map comes up, without holding up the
  // projects, which draw first; set afresh for another layer.
  useEffect(() => {
    const map = mapRef.current;
    if (!styled || !map) return;
    const root = map.getContainer().parentElement;
    // Whether the base map has drawn everything for the view; for tests.
    const idle = (value: boolean) => root?.setAttribute("data-basemap", value ? "idle" : "loading");
    styleInputs.current.layer = layer;
    if (!basemapEnabled()) {
      idle(true);
      return;
    }
    idle(false);
    let removed = false;
    let failures = 0;
    // Idle only counts once this base map's style is in.
    let received = false;
    void Promise.all([readBaseStyle(layer), afterPaint()]).then(
      ([style]) => {
        if (removed) return;
        baseJson.current = style;
        received = true;
        restyle.current();
      },
      () => {
        if (!removed) setMapMessage("Kartet kunne ikke lastes. Prøv et annet kartlag.");
      },
    );
    const busy = () => idle(false);
    const rest = () => {
      if (received) idle(true);
    };
    const error = () => {
      if (++failures > 4) setMapMessage("Kartet kunne ikke lastes. Prøv et annet kartlag.");
    };
    // Only after failures, so loading tiles doesn't touch React state.
    const data = () => {
      if (!failures) return;
      failures = 0;
      setMapMessage("");
    };
    map.on("dataloading", busy);
    map.on("movestart", busy);
    map.on("idle", rest);
    map.on("error", error);
    map.on("data", data);
    return () => {
      removed = true;
      map.off("dataloading", busy);
      map.off("movestart", busy);
      map.off("idle", rest);
      map.off("error", error);
      map.off("data", data);
    };
  }, [styled, layer]);
  // The overview's road signs, and the marks keeping its labels clear of
  // the projects, follow each style.
  useEffect(() => {
    const map = mapRef.current;
    if (!styled || !map) return;
    const root = map.getContainer().parentElement;
    const stopSigns = placeRoadSigns(map);
    // A style set afresh starts without marks.
    let marksPushed: ProjectMarks | null = null;
    const push = () => {
      const source = map.getSource<maplibregl.GeoJSONSource>(projectMarks);
      if (!source || marksPushed === marksRef.current) return;
      marksPushed = marksRef.current;
      const { cities = [], ...marks } = marksPushed;
      source.setData(marks);
      // Refiltering lays the labels' tiles out again: only when it changes.
      // The overview's labels only: it's the map the groups are named on.
      const names = [...cities].sort();
      const overview = styleInputs.current.layer === "standard" ? baseJson.current : null;
      for (const [id, filter] of cityLabelFilters(overview)) {
        if (!map.getLayer(id)) continue;
        const next: maplibregl.FilterSpecification = names.length
          ? ["all", filter as maplibregl.ExpressionSpecification, ["!", ["in", norwegianName, ["literal", names]]]]
          : filter;
        if (JSON.stringify(map.getFilter(id)) !== JSON.stringify(next)) map.setFilter(id, next);
      }
    };
    pushMarks.current = push;
    const restyled = () => {
      marksPushed = null;
      push();
    };
    // Whether the transit layer's network is in; for tests.
    const sourced = (event: maplibregl.MapSourceDataEvent) => {
      if (event.sourceId === "transit" && event.isSourceLoaded)
        root?.setAttribute("data-transit-network", "loaded");
    };
    map.on("styledata", restyled);
    map.on("sourcedata", sourced);
    push();
    return () => {
      stopSigns();
      pushMarks.current = () => {};
      map.off("styledata", restyled);
      map.off("sourcedata", sourced);
    };
  }, [styled]);
  // The tone, the transit layer and what it shows set the style afresh in
  // place: the overview's two tones share their tiles, so switching between
  // them only repaints.
  const composed = useRef("");
  useEffect(() => {
    // The layer's style comes with its code.
    const withTransit = transitOn && Boolean(kit);
    Object.assign(styleInputs.current, {
      tone: baseTone,
      transit: withTransit,
      network: transitNetwork,
      speeds: transitSpeeds,
    });
    const map = mapRef.current;
    if (!styled || !map) return;
    if (!transitOn) map.getContainer().parentElement?.removeAttribute("data-transit-network");
    // The theme sets the focus ring's colour.
    const signature = [baseTone, theme, withTransit, transitNetwork, transitSpeeds].join();
    const first = !composed.current;
    if (signature === composed.current) return;
    composed.current = signature;
    if (!first) restyle.current();
  }, [styled, baseTone, theme, transitOn, transitNetwork, transitSpeeds, kit]);
  // In the speed view, vehicles ride its one line a corridor rather than
  // their strands, and the railways being built are read, to name their
  // projects.
  useEffect(() => {
    if (!kit) return;
    kit.collapseVehicleStrands(transitOn && transitSpeeds);
    if (transitOn && transitSpeeds)
      kit.loadConstruction().catch(() => {
        /* Unnamed: they still draw. */
      });
  }, [kit, transitOn, transitSpeeds]);
  useEffect(() => {
    transitQuiet.current = quietTransit;
    const map = mapRef.current;
    if (styled && map && transitOn && kit) kit.setTransitQuiet(map, quietTransit);
  }, [styled, transitOn, styleCount, kit, quietTransit]);
  // Marks on the map (the picked station, lines brought out), as feature
  // state: it repaints without re-reading the network. A network read
  // afresh, as the base map's style is rebuilt, starts unmarked.
  const vehicles = useRef<ReturnType<TransitKit["showVehicles"]> | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!styled || !map || !transitOn || !kit) return;
    let marker: ReturnType<TransitKit["transitMarker"]> | null = null;
    let cancelled = false;
    const remark = () => {
      const marks = transitMarks();
      marker?.apply(marks);
      vehicles.current?.fade(marks.highlight);
    };
    transitRemark.current = remark;
    kit
      .loadNetworkIndex()
      .then((index) => {
        if (cancelled) return;
        marker = kit.transitMarker(map, index);
        remark();
        // Read ahead, so a press on a line opens its stretch at once.
        kit.loadSections().catch(() => {
          /* Read again at the press. */
        });
      })
      .catch(() => {
        /* Unmarked: the layer still draws. */
      });
    const fresh = (event: maplibregl.MapSourceDataEvent) => {
      if (!kit.transitSources.includes(event.sourceId) || event.sourceDataType !== "metadata") return;
      marker?.reset();
      remark();
    };
    // A style rebuilt in place (the page's tone) keeps the network and its
    // marks, but not the paint that fades it.
    const restyled = () => {
      marker?.restyle();
      kit.setTransitQuiet(map, transitQuiet.current);
    };
    map.on("sourcedata", fresh);
    map.on("styledata", restyled);
    return () => {
      cancelled = true;
      map.off("sourcedata", fresh);
      map.off("styledata", restyled);
      transitRemark.current = () => {};
    };
  }, [styled, transitOn, styleCount, kit]);
  // The transit layer under the pointer: a station hovered is marked, and
  // a press picks it; hovering a line names its lines, and a press picks
  // its stretch between the stations either side; the pointer shows what
  // can be pressed. It's all drawn by the base map, so it's found there.
  // Vehicles, drawn over it, come first.
  useEffect(() => {
    transitSelect.current = transit?.onSelect;
    transitCover.current = transit?.cover;
    transitLinesRef.current = transit?.lines ?? null;
    transitNetworkRef.current = transit?.network ?? true;
    transitProjectsRef.current = transit?.projects ?? null;
    transitOnProject.current = transit?.onProject;
  });
  useEffect(() => {
    const map = mapRef.current;
    if (!styled || !map || !transitOn || !kit) return;
    const {
      constructionTooltip,
      linesTooltip,
      speedTooltip,
      stationTooltip,
      transitLabelLayer,
      transitStationLayer,
    } = kit;
    // The project each railway being built is, matched once per list of projects.
    let matched: { projects: ListProject[]; lines: Map<number, string> } | null = null;
    const projectOf = (line: number | null) => {
      const projects = transitProjectsRef.current;
      const construction = kit.constructionRead();
      if (line == null || !projects || !construction) return null;
      if (matched?.projects !== projects)
        matched = { projects, lines: kit.matchConstruction(construction.features, projects) };
      const id = matched.lines.get(line);
      return (id && projects.find((project) => project.id === id)) || null;
    };
    const element = map.getContainer();
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    const corridorLayers = [...kit.transitSpeedLayers(), ...kit.transitCorridorLayers()];
    const box = ([x, y]: XY, reach: number): [[number, number], [number, number]] => [
      [x - reach, y - reach],
      [x + reach, y + reach],
    ];
    const pick = (at: XY): TransitStation | null => {
      // Hidden lines take their stations with them, drawn yet or not.
      if (!transitNetworkRef.current || !map.getLayer(transitStationLayer)) return null;
      const found = map.queryRenderedFeatures(box(at, coarse ? 18 : 10), {
        layers: [transitStationLayer, transitLabelLayer],
      });
      let best: (typeof found)[number] | null = null;
      let nearest = Infinity;
      for (const feature of found) {
        if (feature.geometry.type !== "Point") continue;
        const [lng, lat] = feature.geometry.coordinates;
        const spot = map.project([lng, lat]);
        const away = Math.hypot(spot.x - at[0], spot.y - at[1]);
        if (away < nearest) {
          nearest = away;
          best = feature;
        }
      }
      if (!best || best.geometry.type !== "Point") return null;
      const [lng, lat] = best.geometry.coordinates;
      const properties = best.properties as { p: string; name: string; m: TransitMode };
      return { kind: "station", id: properties.p, name: properties.name, mode: properties.m, point: [lat, lng] };
    };
    // The corridor under the pointer and every line on it, strand by
    // strand: a bundle is named whole, whichever of its strands the
    // pointer is on.
    const corridorAt = (at: XY) => {
      if (!transitNetworkRef.current) return null;
      const layers = corridorLayers.filter((id) => map.getLayer(id));
      if (!layers.length) return null;
      for (const feature of map.queryRenderedFeatures(box(at, coarse ? 10 : 4), { layers })) {
        const properties = feature.properties ?? {};
        // The speed view's line: its limit, the corridor's lines unnamed;
        // or a railway being built, and the project it is.
        if (typeof properties.v === "number")
          return {
            lines: [],
            speed: properties.v,
            h: typeof properties.h === "number" ? properties.h : null,
            mode: properties.m as TransitMode,
            building:
              typeof properties.c === "number"
                ? { name: typeof properties.n === "string" ? properties.n : undefined, project: projectOf(properties.c) }
                : null,
          };
        const ids = Array.from({ length: Number(properties.n) || 0 }, (_, slot) =>
          String(properties[`l${slot}`] ?? "").split("|").filter(Boolean),
        ).flat();
        if (ids.length)
          return {
            lines: [...new Set(ids)],
            speed: null,
            building: null,
            h: typeof properties.h === "number" ? properties.h : null,
            mode: properties.m as TransitMode,
          };
      }
      return null;
    };
    // Whether the map shows the station's name near it.
    const named = (station: TransitStation) => {
      if (!map.getLayer(transitLabelLayer)) return false;
      const at = map.project([station.point[1], station.point[0]]);
      return map
        .queryRenderedFeatures(
          [
            [at.x - 160, at.y - 60],
            [at.x + 160, at.y + 60],
          ],
          { layers: [transitLabelLayer] },
        )
        .some((feature) => feature.properties?.p === station.id);
    };
    const pointAt = (at: XY): Point => {
      const lngLat = map.unproject(at);
      return [lngLat.lat, lngLat.lng];
    };
    // What a tooltip names: the lines of a corridor, or a station the map
    // leaves unnamed. None shows while the map moves.
    type Named = {
      key: string;
      at: Point;
      content: (() => HTMLElement) | null;
      lines: string[] | null;
      station?: string;
      /** Shown as a project's name is (a speed limit), rather than as lines are. */
      plain?: boolean;
    };
    const linesAt = (ids: string[], at: Point): Named => ({
      key: `lines:${ids.join()}`,
      at,
      content: () => linesTooltip(ids, transitLinesRef.current),
      lines: ids,
    });
    let hovered: Named | null = null;
    let moving = false;
    const linesTip = mapTooltip(map, { className: "transit-tip", offset: -12 });
    const plainTip = mapTooltip(map, { className: "project-tooltip", offset: -10 });
    let tip: MapTooltip = linesTip;
    const settle = () => {
      const shown = moving ? null : hovered;
      if (shown?.content) {
        const next = shown.plain ? plainTip : linesTip;
        if (next !== tip) {
          tip.hide();
          tip = next;
        }
        tip.show(shown.key, shown.content, shown.at);
      } else tip.hide();
      const station = hovered?.station ?? null;
      if (station !== transitHovered.current) {
        transitHovered.current = station;
        transitRemark.current();
      }
    };
    const hoverOn = (next: Named | null) => {
      if (next?.key === hovered?.key && next && hovered) {
        // The same lines: the tooltip follows the pointer along them.
        hovered = next;
        if (!moving) tip.move(next.at);
        return;
      }
      hovered = next;
      settle();
    };
    // Presses, counted: a stretch picked once its sections are in is
    // dropped if another press came first.
    let presses = 0;
    const press = (event: maplibregl.MapMouseEvent) => {
      const at: XY = [event.point.x, event.point.y];
      const pressed = ++presses;
      // Vehicles, drawn over the lines and stations, come first.
      if (vehicles.current?.press(at)) return;
      const station = pick(at);
      transitPicked.current = station?.point ?? null;
      if (station) {
        transitSelect.current?.(station);
        return;
      }
      const corridor = corridorAt(at);
      // A railway being built opens its project.
      const project = corridor?.building?.project;
      if (project && transitOnProject.current) {
        transitOnProject.current(project.id);
        return;
      }
      if (corridor?.h != null) {
        const { h, mode } = corridor;
        const point: Point = [event.lngLat.lat, event.lngLat.lng];
        void kit
          .loadSections()
          .then((sections) => {
            if (pressed !== presses) return;
            const section = kit.sectionAt(sections, h, mode, point);
            if (!section) return;
            transitPicked.current = section.point;
            transitSelect.current?.(section);
          })
          .catch(() => {
            /* The line just isn't picked. */
          });
        return;
      }
      if (transitSelected.current) transitSelect.current?.(null);
    };
    const hover = (point: XY | null) => {
      if (!point || moving || coarse) {
        vehicles.current?.hover(null);
        element.classList.remove("is-over-transit", "is-over-vehicle");
        return hoverOn(null);
      }
      // A vehicle under the pointer takes it: the lines beneath go quiet.
      const onVehicle = Boolean(vehicles.current?.hover(point));
      element.classList.toggle("is-over-vehicle", onVehicle);
      if (onVehicle) {
        element.classList.remove("is-over-transit");
        return hoverOn(null);
      }
      const here = pointAt(point);
      const station = pick(point);
      // In the speed view, a station's limit too: on its line under the
      // pointer, or where the station sits on it.
      const corridor = station
        ? (corridorAt(point) ??
          corridorAt((() => {
            const spot = map.project([station.point[1], station.point[0]]);
            return [spot.x, spot.y] as XY;
          })()))
        : corridorAt(point);
      element.classList.toggle(
        "is-over-transit",
        Boolean(station || corridor?.h != null || corridor?.building?.project),
      );
      const tone = styleInputs.current.tone;
      if (station && corridor?.speed != null) {
        const { speed } = corridor;
        const unnamed = !named(station);
        return hoverOn({
          key: `station:${station.id}:${speed}:${unnamed}`,
          // At the pointer, as along the line, not snapped to the station.
          at: here,
          // A station the map leaves unnamed is named over its limit.
          content: () => {
            if (!unnamed) return speedTooltip(speed, tone);
            const tooltip = stationTooltip(station);
            const limit = speedTooltip(speed, tone);
            limit.classList.add("mt-1.5");
            tooltip.append(limit);
            return tooltip;
          },
          lines: null,
          station: station.id,
          plain: true,
        });
      }
      if (station) {
        return hoverOn({
          key: `station:${station.id}`,
          at: station.point,
          // A station the map leaves unnamed is named in a tooltip.
          content: named(station) ? null : () => stationTooltip(station),
          lines: null,
          station: station.id,
        });
      }
      if (corridor?.building) {
        const { speed, building } = corridor;
        return hoverOn({
          key: `building:${speed}:${building.project?.id ?? building.name ?? ""}`,
          at: here,
          content: () => constructionTooltip(speed ?? 0, building.name, building.project, tone),
          lines: null,
          plain: true,
        });
      }
      if (corridor?.speed != null) {
        const { speed } = corridor;
        return hoverOn({
          key: `speed:${speed}`,
          at: here,
          content: () => speedTooltip(speed, tone),
          lines: null,
          plain: true,
        });
      }
      hoverOn(corridor ? linesAt(corridor.lines, here) : null);
    };
    transitPointer.current = {
      hover,
      press,
      // A press on a project or candidate closes an open vehicle's card.
      pressedOther: () => vehicles.current?.close(),
    };
    // Tooltips go while the map pans or zooms.
    const moveStart = () => {
      moving = true;
      hovered = null;
      vehicles.current?.hover(null);
      settle();
    };
    const moveEnd = () => {
      moving = false;
      settle();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !vehicleOpen.current) return;
      vehicles.current?.close();
    };
    map.on("movestart", moveStart);
    map.on("moveend", moveEnd);
    window.addEventListener("keydown", escape);
    return () => {
      transitPointer.current = null;
      transitHovered.current = null;
      linesTip.remove();
      plainTip.remove();
      element.classList.remove("is-over-transit", "is-over-vehicle");
      map.off("movestart", moveStart);
      map.off("moveend", moveEnd);
      window.removeEventListener("keydown", escape);
    };
  }, [styled, transitOn, kit]);
  // The picked station's halo, or the picked stretch's ends', outside React.
  const transitSelectedId = transit?.selectedId ?? null;
  const pickedKey = transit?.picked?.join() ?? "";
  useEffect(() => {
    transitStations.current = pickedKey ? pickedKey.split(",") : [];
    transitRemark.current();
  }, [pickedKey]);
  useEffect(() => {
    transitSelected.current = transitSelectedId;
    // A station or stretch picked under what shows it (a sheet, a panel
    // over the map's edge) moves out beside it, or above it where there's
    // no room beside (phones). Where it comes to rest is known at once, so it moves
    // as the panel comes in.
    const map = mapRef.current;
    const point = transitPicked.current;
    transitPicked.current = null;
    if (!map || !point || !transitSelectedId) return;
    const frame = requestAnimationFrame(() => {
      const box = transitCover.current?.();
      if (!box) return;
      const view = map.getContainer().getBoundingClientRect();
      const spot = map.project([point[1], point[0]]);
      const at = { x: spot.x + view.left, y: spot.y + view.top };
      const margin = 32;
      if (
        at.x < box.left - margin ||
        at.x > box.right + margin ||
        at.y < box.top - margin ||
        at.y > box.bottom + margin
      )
        return;
      // Out past the side of it with the more room.
      const beside = box.right - box.left < view.width * 0.6;
      const x = box.left - view.left > view.right - box.right ? box.left - margin : box.right + margin;
      const y = box.top - view.top > view.bottom - box.bottom ? box.top - margin : box.bottom + margin;
      map.panBy(beside ? [at.x - x, 0] : [0, at.y - y], {
        duration: reducedMotion() ? 0 : 350,
        easing: easeOut,
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [transitSelectedId]);
  // A line hovered or kept in the panel stands out, outside React, and a
  // picked stretch's lines while none is.
  const keptKey = transit?.kept?.join() ?? "";
  useEffect(() => {
    transitKept.current = keptKey ? keptKey.split(",") : null;
    transitRemark.current();
  }, [keptKey]);
  const highlightKey = transit?.highlight?.join() ?? "";
  useEffect(() => {
    transitHighlight.current = highlightKey ? highlightKey.split(",") : null;
    transitRemark.current();
  }, [highlightKey]);
  // Live vehicles, once the lines that colour them are in, unless hidden.
  const transitLines = transit?.lines ?? null;
  useEffect(() => {
    const map = mapRef.current;
    if (!styled || !map || !transitOn || !transitVehicles || !transitLines || !kit) return;
    const shown = kit.showVehicles(map, transitLines, {
      // An open vehicle brings its line out, if the layer draws it: a
      // bus's has nothing to show.
      onPick: (vehicle) => {
        vehicleOpen.current = Boolean(vehicle);
        transitVehicle.current = vehicle && transitLines.has(vehicle.line) ? vehicle.line : null;
        transitRemark.current();
      },
      onLoading: setVehiclesLoading,
      // Under the candidates and projects.
      before: "osm-casing",
    });
    vehicles.current = shown;
    transitRemark.current();
    return () => {
      shown.stop();
      setVehiclesLoading(false);
      vehicles.current = null;
      vehicleOpen.current = false;
      transitVehicle.current = null;
      transitRemark.current();
    };
  }, [styled, transitOn, transitVehicles, transitLines, kit]);
  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);
  // Right clicks, only while someone asks for them: listening keeps the
  // browser's own menu off the map.
  const contextMenu = onContextMenu !== undefined;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !contextMenu) return;
    const open = ({ lngLat, originalEvent }: maplibregl.MapMouseEvent) =>
      handlers.current.onContextMenu?.({
        point: [lngLat.lat, lngLat.lng],
        zoom: zoomOf(map),
        x: originalEvent.clientX,
        y: originalEvent.clientY,
      });
    // The menu opens as the right button goes down, like the dropdowns.
    // The context menu that follows, at once or only on release depending on
    // the system, is spent wherever it lands: on the menu's backdrop it would
    // close what just opened. The next press stops waiting for it.
    let spend: (() => void) | null = null;
    const press = (event: maplibregl.MapMouseEvent) => {
      if (event.originalEvent.button !== 2) return;
      spend?.();
      const swallow = (menu: MouseEvent) => {
        menu.preventDefault();
        menu.stopPropagation();
        spend?.();
      };
      const next = () => spend?.();
      window.addEventListener("contextmenu", swallow, true);
      // Registered after this press has passed the window.
      const wait = setTimeout(() => window.addEventListener("mousedown", next, true));
      spend = () => {
        clearTimeout(wait);
        window.removeEventListener("contextmenu", swallow, true);
        window.removeEventListener("mousedown", next, true);
        spend = null;
      };
      open(event);
    };
    // A context menu with no right press first, from the keyboard or a long
    // touch, still opens it.
    const menu = (event: maplibregl.MapMouseEvent) => {
      event.originalEvent.preventDefault();
      open(event);
    };
    map.on("mousedown", press);
    map.on("contextmenu", menu);
    return () => {
      spend?.();
      map.off("mousedown", press);
      map.off("contextmenu", menu);
    };
  }, [ready, contextMenu]);
  // Drawing maps frame the shape being edited, or the place's preset view.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const jump = (center: Point, zoom: number) =>
      map.jumpTo({ center: [center[1], center[0]], zoom: glZoom(zoom) });
    const frameOn = (points: Point[], padding: number, maxZoom?: number) => {
      const view = framing(
        viewOf(map),
        boxOf(points),
        { topLeft: [padding, padding], bottomRight: [padding, padding], maxZoom },
        limitsOf(map),
      );
      jump(view.center, view.zoom);
    };
    // Previews frame their projects; the explorer's view is left alone.
    if (frame) {
      const shown = framed.current ?? projectsRef.current.flatMap((project) => project.geometry);
      if (shown.length) frameOn(shown, 32, 15);
      return;
    }
    if (!draw) return;
    // A place named after drawing has begun, say from the shape itself,
    // keeps the map on the shape.
    if (framedOnce.current && drawnPoints.current.length) return;
    framedOnce.current = true;
    const place = city ? cities[city] : undefined;
    // Opened on a spot, it starts there once; a new place moves on.
    const start = startView.current;
    startView.current = null;
    if (start && !initialPoints.current.length) jump(start.center, start.zoom);
    else if (initialPoints.current.length) frameOn(initialPoints.current, 40, 17);
    else if (place) jump(place.center, place.zoom);
    else {
      // Other places frame their extent.
      const extent = city ? placeExtent(city) : undefined;
      frameOn(extent ? extentPoints(extent) : norwayBounds, 0);
    }
  }, [city, ready, draw, frame]);
  // The explorer reports every view, which filters the list and fills the URL.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || draw) return;
    const ownMap = map;
    const inset = () => handlers.current.bottomInset?.() ?? 0;
    const leftInset = () => handlers.current.leftInset?.() ?? 0;
    const jump = (center: Point, zoom: number) =>
      map.jumpTo({ center: [center[1], center[0]], zoom: glZoom(zoom) });
    const showNorway = (animate: boolean) => {
      const view = framing(
        viewOf(map),
        boxOf(norwayBounds),
        { topLeft: [16 + leftInset(), 16], bottomRight: [16, 16 + inset()] },
        limitsOf(map),
      );
      if (animate)
        map.easeTo({ center: [view.center[1], view.center[0]], zoom: glZoom(view.zoom), duration: 250, easing: easeOut });
      else jump(view.center, view.zoom);
    };
    // Previews keep their framing (above).
    const start = preview ? null : (startView.current ?? storedMapView());
    if (start) jump(start.center, start.zoom);
    else if (!preview) showNorway(false);
    const boundsAbove = (bottom: number, left = 0): ViewBounds => {
      // In development, Fast Refresh remakes the map, and the explorer asks
      // the controller it had of the first view before onReady (below)
      // hands over this one: that one measures the map there is now.
      const map = mapRef.current ?? ownMap;
      const view = viewOf(map);
      const from = left ? Math.max(0, left - map.getContainer().getBoundingClientRect().left) : 0;
      const a = pointOf(worldAt(view, [Math.min(from, view.width - 1), 0]));
      const b = pointOf(worldAt(view, [view.width, Math.max(1, view.height - bottom)]));
      return {
        south: Math.min(a[0], b[0]),
        west: Math.min(a[1], b[1]),
        north: Math.max(a[0], b[0]),
        east: Math.max(a[1], b[1]),
        zoom: view.zoom,
      };
    };
    // Only once the map settles: nothing outside it follows a pan or zoom
    // frame by frame.
    const report = (event?: { settling?: boolean }) => {
      if (resizing.current || syncing.current || event?.settling) return;
      const center = map.getCenter();
      const view: MapView = { center: [center.lat, center.lng], zoom: zoomOf(map) };
      // A preview (an embed, the front page's) isn't where one left the map.
      if (!preview) storeMapView(view);
      // What lies over the left edge (the desktop sidebar) is out of sight
      // too: the first view is reported before the explorer can measure it.
      const left = leftInset();
      handlers.current.onViewChange?.({
        ...view,
        bounds: boundsAbove(inset(), left && left + map.getContainer().getBoundingClientRect().left),
      });
    };
    reportRef.current = report;
    report();
    map.on("moveend", report);
    const syncSize = () => syncRef.current();
    // Opening and closing a project fly this long, so the zoom feels snappy.
    const flight = 500;
    const fly = (center: Point, zoom: number) =>
      map.flyTo({ center: [center[1], center[0]], zoom: glZoom(zoom), duration: flight, curve: 1.42, easing: easeOut });
    // A change of zoom flies; at the same zoom it pans in step with a
    // drawer sliding.
    const moveTo = (target: Point, zoom: number) => {
      if (reducedMotion()) jump(target, zoom);
      else if (zoom !== zoomOf(map)) fly(target, zoom);
      else map.easeTo({ center: [target[1], target[0]], duration: 450, easing: panEase });
    };
    let wantedHighlight = highlightedRef.current;
    let highlightFrame = 0;
    let highlightTimer = 0;
    // When a highlight was last drawn: each is a whole frame of the map.
    let highlighted = -Infinity;
    const applyHighlight = () => {
      highlightFrame = 0;
      highlightTimer = 0;
      highlighted = performance.now();
      const previous = highlightedRef.current;
      highlightedRef.current = wantedHighlight;
      if (previous !== wantedHighlight) styleRef.current(previous, wantedHighlight);
    };
    handlers.current.onReady?.({
      fit(points, { bottom = inset(), left = leftInset(), top = 0, maxZoom = 15 } = {}) {
        if (!points.length) return;
        // A phone's map is small, and a sheet may cover half of it: the
        // margins only clear the search above and the controls beside.
        const narrow = window.matchMedia(mobileQuery).matches;
        const view = framing(
          viewOf(map),
          boxOf(points),
          {
            topLeft: [(narrow ? 24 : 64) + left, (narrow ? 72 : 64) + top],
            bottomRight: [narrow ? 60 : 80, (narrow ? 24 : 64) + bottom],
            maxZoom,
          },
          limitsOf(map),
        );
        if (reducedMotion()) jump(view.center, view.zoom);
        else fly(view.center, view.zoom);
      },
      center(points, { bottom = inset(), maxZoom = 14 } = {}) {
        if (!points.length) return;
        const left = leftInset();
        const box = boxOf(points);
        const framingZoom = Math.min(
          boundsZoom(viewOf(map), box, [128 + left, 128 + bottom], limitsOf(map)),
          maxZoom,
        );
        const current = zoomOf(map);
        // Far enough out that the project is a speck: frame it instead.
        const zoom = current < framingZoom - 4 ? framingZoom : current;
        const scale = 2 ** zoom;
        const target = pointOf([
          (box[0] + box[2]) / 2 - left / 2 / scale,
          (box[1] + box[3]) / 2 + bottom / 2 / scale,
        ]);
        moveTo(target, zoom);
      },
      show(view, area, bottom = inset()) {
        // At the zoom it had, the middle of that area centered in the part
        // of the map the sheet now leaves open.
        let center = view.center;
        if (area) {
          const scale = 2 ** view.zoom;
          const a = worldOf([area.south, area.west]);
          const b = worldOf([area.north, area.east]);
          center = pointOf([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + bottom / 2 / scale]);
        }
        moveTo(center, view.zoom);
      },
      showNorway: () => showNorway(!reducedMotion()),
      boundsAbove,
      beginResize() {
        holdRef.current(true);
      },
      syncSize,
      endResize() {
        holdRef.current(false);
        report();
      },
      // Sweeping down the list leaves one card and enters the next many
      // times a frame: only the last change in a frame is drawn, still
      // before that frame is painted. Cards passing under a still pointer
      // as the list scrolls change it every few frames, and each draws the
      // whole map again: changes that soon after one drawn wait until they
      // stop coming.
      highlight(id) {
        wantedHighlight = id;
        if (highlightTimer || performance.now() - highlighted < 100) {
          cancelAnimationFrame(highlightFrame);
          highlightFrame = 0;
          window.clearTimeout(highlightTimer);
          highlightTimer = window.setTimeout(applyHighlight, 100);
        } else highlightFrame ||= requestAnimationFrame(applyHighlight);
      },
    });
    return () => {
      cancelAnimationFrame(highlightFrame);
      window.clearTimeout(highlightTimer);
      reportRef.current = () => {};
      map.off("moveend", report);
    };
  }, [ready, draw, preview]);

  useEffect(() => {
    const map = mapRef.current;
    if (!styled || !map) return;
    const element = map.getContainer();
    const drawn = drawnRef.current;
    // Focusable stand-ins for the shapes and dots the map draws, which a
    // canvas can't offer: placed over each as the map settles, invisible,
    // taking no pointer (the map finds what's under it), but focus, the
    // keyboard and assistive technology.
    const standIns = document.createElement("div");
    standIns.className = "map-stand-ins";
    standIns.setAttribute("data-map-stand-ins", "");
    element.append(standIns);
    // Lines and districts take the pointer within this of their line: a
    // finger lands within 24px of the line either side.
    const reach = window.matchMedia("(pointer: coarse)").matches ? 24 : 9;
    const hoverTip = mapTooltip(map, { className: "project-tooltip", opacity: 0.9 });
    // A hovered card's project, or one focused from the keyboard.
    const hintTip = mapTooltip(map, { className: "project-tooltip", opacity: 0.9 });
    const groupTip = mapTooltip(map, { className: "project-tooltip", opacity: 0.9 });
    let focusedId: string | null = null;
    let order = 0;

    const sameShape = (a: ShapeState, b: ShapeState) =>
      a.tier === b.tier &&
      a.selected === b.selected &&
      a.lit === b.lit &&
      a.emphasized === b.emphasized &&
      a.hovered === b.hovered &&
      a.focused === b.focused;
    const sameDot = (a: DotState, b: DotState) =>
      a.tier === b.tier && a.selected === b.selected && a.lit === b.lit && a.grown === b.grown && a.focused === b.focused;
    const setShape = (entry: Entry, next: ShapeState, force = false) => {
      if ((!force && sameShape(entry.shape, next)) || !mapAlive(map)) return;
      entry.shape = next;
      if (entry.kind) map.setFeatureState({ source: shapeSource, id: entry.project.id }, featureState(next));
    };
    // Dots fade in as they appear, as shapes collapse into them on zooming
    // out: each a little later in its fade, frame by frame.
    const appearing = new Map<string, number>();
    let appearFrame = 0;
    const fadeIn = () => {
      appearFrame = 0;
      if (!mapAlive(map)) return;
      const now = performance.now();
      for (const [id, start] of appearing) {
        const t = Math.min(1, (now - start) / 160);
        if (t >= 1) appearing.delete(id);
        map.setFeatureState({ source: dotSource, id }, appearState(1 - (1 - t) ** 2));
      }
      if (appearing.size) appearFrame = requestAnimationFrame(fadeIn);
    };
    const setDot = (entry: Entry, next: DotState, force = false) => {
      if ((!force && sameDot(entry.dotState, next)) || !mapAlive(map)) return;
      const appears = entry.dotState.tier === Tier.Hidden && next.tier !== Tier.Hidden;
      entry.dotState = next;
      const state = featureState(next);
      if (appears && !force && !reducedMotion()) {
        appearing.set(entry.project.id, performance.now());
        Object.assign(state, appearState(0));
        appearFrame ||= requestAnimationFrame(fadeIn);
      }
      map.setFeatureState({ source: dotSource, id: entry.project.id }, state);
    };
    // After a style that came back new, every feature's state again.
    restateRef.current = () => {
      for (const entry of drawn.values()) {
        setShape(entry, entry.shape, true);
        setDot(entry, entry.dotState, true);
      }
      osmRestate.current();
    };

    const isSelected = (id: string) => id === selectedRef.current || groupRef.current.has(id);
    // An alignment or dot under the pointer comes out as its card's hover
    // brings it out, the rest left as they are.
    const point = (id: string) => {
      if (pointedRef.current === id) return;
      const previous = pointedRef.current;
      pointedRef.current = id;
      styleRef.current(previous, id);
    };
    const unpoint = (id: string) => {
      if (pointedRef.current !== id) return;
      pointedRef.current = null;
      styleRef.current(id);
    };
    const select = (entry: Entry, part: Hit["part"]) => {
      // Focus comes back here when the project closes; a pointer shows no ring.
      const button = part === "dot" ? entry.dotButton : entry.shapeButton;
      quietFocus(button);
      handlers.current.onSelect(entry.project.id);
    };
    const label = (project: ListProject) => `${project.title}, ${statuses[project.status].label}`;
    const standIn = (entry: Entry, part: "dot" | "shape") => {
      const button = document.createElement("button");
      button.type = "button";
      button.hidden = part === "shape";
      button.setAttribute("aria-label", label(entry.project));
      button.setAttribute(part === "dot" ? "data-project-dot" : "data-project-id", entry.project.id);
      if (entry.project.status === "proposed") button.classList.add("is-proposed");
      // Pressed as a button, it takes focus as the shape would, so focus
      // comes back to it once the project closes.
      button.addEventListener("click", () => {
        quietFocus(button);
        handlers.current.onSelect(entry.project.id);
      });
      // The keyboard's focus rings the shape or dot and names it, as a
      // pointer over it would; a press's focus shows neither.
      button.addEventListener("focus", ringFocus);
      button.addEventListener("blur", ringFocus);
      standIns.append(button);
      return button;
    };
    // Whether the focused stand-in is the keyboard's, ringed and named;
    // read again as focus moves and as the keyboard comes into use.
    const ringFocus = () => {
      const active = document.activeElement;
      const owner =
        active instanceof HTMLButtonElement && active.parentElement === standIns
          ? (active.getAttribute("data-project-id") ?? active.getAttribute("data-project-dot"))
          : null;
      const next =
        owner && !document.documentElement.hasAttribute("data-pointer") && active!.matches(":focus-visible")
          ? owner
          : null;
      if (next === focusedId) return;
      const previous = focusedId;
      focusedId = next;
      style(previous);
      style(next);
      placeHint();
    };
    const modality = new MutationObserver(() => requestAnimationFrame(ringFocus));
    modality.observe(document.documentElement, { attributes: true, attributeFilter: ["data-pointer"] });
    const add = (project: ListProject): Entry => {
      const entry: Entry = {
        ...drawnOf(project),
        order: order++,
        shapeButton: null,
        dotButton: null,
        shape: { tier: Tier.Hidden, selected: false, lit: false, emphasized: false, hovered: false, focused: false },
        dotState: { tier: Tier.Hidden, selected: false, lit: false, grown: false, focused: false },
      };
      if (entry.kind) entry.shapeButton = standIn(entry, "shape");
      return entry;
    };
    const remove = (entry: Entry) => {
      if (pointedRef.current === entry.project.id) pointedRef.current = null;
      if (hovered?.drawn === entry) hovered = null;
      entry.shapeButton?.remove();
      entry.dotButton?.remove();
      appearing.delete(entry.project.id);
      if (entry.kind) map.removeFeatureState({ source: shapeSource, id: entry.project.id });
      map.removeFeatureState({ source: dotSource, id: entry.project.id });
    };

    /** Where each shown shape and dot lies, for its stand-in. */
    const layout = () => {
      const view = viewOf(map);
      for (const entry of drawn.values()) {
        if (entry.shapeButton && !entry.shapeButton.hidden && entry.box) {
          const [x0, y0] = screenOf(view, [entry.box[0], entry.box[1]]);
          const [x1, y1] = screenOf(view, [entry.box[2], entry.box[3]]);
          place(entry.shapeButton, x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
        }
        if (entry.dotButton) {
          const [x, y] = screenOf(view, entry.anchor);
          const r = dotRadius(entry.dotState.grown);
          place(entry.dotButton, x - r, y - r, r * 2, r * 2);
        }
      }
    };
    const place = (button: HTMLElement, x: number, y: number, width: number, height: number) => {
      const style = `translate(${x}px, ${y}px)`;
      if (button.style.transform !== style) button.style.transform = style;
      const w = `${width}px`;
      const h = `${height}px`;
      if (button.style.width !== w) button.style.width = w;
      if (button.style.height !== h) button.style.height = h;
    };

    // What's under the pointer: a project's dot, its shape, or a district's
    // inside, among those shown.
    const candidates = function* () {
      for (const entry of drawn.values())
        yield { drawn: entry, shape: entry.shape.tier, dot: entry.dotState.tier, grown: entry.dotState.grown, order: entry.order };
    };
    let hovered: Hit | null = null;
    // A project opened under the pointer, whose tooltip waits for the
    // pointer to leave it and come back.
    let dismissed: Drawn | null = null;
    const hoverOn = (hit: Hit | null, at: XY | null) => {
      const previous = hovered;
      const same = previous && hit && previous.drawn === hit.drawn && previous.part === hit.part;
      hovered = hit;
      if (hit?.drawn !== dismissed) dismissed = null;
      if (previous && !same) {
        const entry = previous.drawn as Entry;
        setShape(entry, { ...entry.shape, hovered: false });
        if (previous.part === "dot" || entry.kind === "line") unpoint(entry.project.id);
      }
      if (!hit || !at) {
        hoverTip.hide();
        return;
      }
      const entry = hit.drawn as Entry;
      if (!same) {
        if (hit.part !== "dot") setShape(entry, { ...entry.shape, hovered: true });
        // An alignment comes out as when open, the rest left as they are.
        if (hit.part === "dot" || entry.kind === "line") point(entry.project.id);
      }
      // Sticky: it follows the pointer, rather than pinning to the middle.
      if (entry === dismissed) hoverTip.hide();
      else {
        const lngLat = map.unproject(at);
        hoverTip.show(entry.project.id, () => projectTooltip(entry.project), [lngLat.lat, lngLat.lng]);
      }
    };
    projectPointer.current = {
      at: (at) => hitAt(worldAt(viewOf(map), at), zoomOf(map), candidates(), reach),
      hover: hoverOn,
      press: (hit) => {
        const entry = hit.drawn as Entry;
        if (hit.part === "dot") handlers.current.onSelect(entry.project.id);
        else select(entry, hit.part);
      },
    };

    // Group markers by their members; an unchanged group keeps its marker.
    const groupMarkers = new Map<string, maplibregl.Marker>();
    const groupOf = groupOfRef.current;
    // The zoom step last grouped at.
    let groupedAt: number | null = null;
    const step = () => map.getZoomSnap() || 1;
    const cluster = () => {
      groupOf.clear();
      // Grouped on the zoom step at or below where the map is: a group
      // splits once the map is in far enough for its parts to stand apart.
      const zoom = Math.floor(zoomOf(map) / step() + 1e-6) * step();
      groupedAt = zoom;
      const grouped = new Set<string>();
      const kept = new Set<string>();
      // The open project's shape stays clear: a group that would sit on it
      // shows its projects one by one instead.
      const open = selectedRef.current ? drawn.get(selectedRef.current) : undefined;
      const keepClear = open && open.project.geometry.length > 1 ? padBox(boxOf(open.project.geometry), 0.15) : null;
      // The projects of a group that had focus and went (split, or drawn
      // afresh), for focus to stay with them.
      let lostFocus: string[] | null = null;
      const groups: Group[] =
        zoom < clusterZoom
          ? groupsAt(zoom, {
              drawn: drawn.values(),
              apart: (entry) => isSelected(entry.project.id),
              step: step(),
              keepClear,
            })
          : [];
      for (const { members, at, city, hides } of groups) {
        const list = members.map((entry) => entry.project);
        const key = list
          .map((project) => project.id)
          .sort()
          .join(" ");
        kept.add(key);
        for (const project of list) grouped.add(project.id);
        let marker = groupMarkers.get(key);
        // A group gaining or losing its city's name is drawn afresh.
        if (marker && (marker.getElement().getAttribute("data-city") ?? undefined) !== city) {
          if (marker.getElement().contains(document.activeElement)) lostFocus = list.map((project) => project.id);
          marker.remove();
          marker = undefined;
        }
        const where = pointOf(at);
        if (!marker) {
          marker = groupMarker(list, city, key);
          groupMarkers.set(key, marker);
        }
        for (const project of list) groupOf.set(project.id, marker);
        const now = marker.getLngLat();
        if (now.lat !== where[0] || now.lng !== where[1]) marker.setLngLat([where[1], where[0]]);
        marker.getElement().setAttribute("data-hides", (hides ?? []).join("|"));
        marker
          .getElement()
          .classList.toggle(
            "is-highlighted",
            list.some((project) => project.id === highlightedRef.current),
          );
      }
      for (const [key, marker] of groupMarkers)
        if (!kept.has(key)) {
          if (groupTip.key === key) groupTip.hide();
          if (marker.getElement().contains(document.activeElement)) lostFocus = key.split(" ");
          marker.remove();
          groupMarkers.delete(key);
        }
      for (const entry of drawn.values()) {
        const ungrouped = !grouped.has(entry.project.id);
        const small = zoom < entry.dotZoom;
        // A project shows as its shape or its dot, never both.
        const shapeShown = ungrouped && !small && entry.kind !== null;
        const dotShown = ungrouped && small;
        if (entry.shapeButton) entry.shapeButton.hidden = !shapeShown;
        if (dotShown && !entry.dotButton) entry.dotButton = standIn(entry, "dot");
        else if (!dotShown && entry.dotButton) {
          entry.dotButton.remove();
          entry.dotButton = null;
        }
        if (!shapeShown && hovered?.drawn === entry && hovered.part !== "dot") hoverOn(null, null);
        if (!dotShown && hovered?.drawn === entry && hovered.part === "dot") hoverOn(null, null);
        drawAs(entry, shapeShown, dotShown);
      }
      // Focus on a group that went moves to the first of its projects (its
      // own group now, its dot or its shape), rather than out of the map.
      if (lostFocus) {
        const shown = (button: HTMLButtonElement | null | undefined) => (button && !button.hidden ? button : null);
        const next =
          lostFocus
            .map((id) => groupOf.get(id)?.getElement() ?? shown(drawn.get(id)?.dotButton) ?? shown(drawn.get(id)?.shapeButton))
            .find(Boolean) ?? map.getCanvas();
        next.focus({ preventScroll: true });
      }
      const mark = ([lat, lng]: Point, size: number): ProjectMarks["features"][number] => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [lng, lat] },
        properties: { size },
      });
      // A pill, wider than tall, is marked by a row of squares its height.
      const pillMarks = (marker: maplibregl.Marker) => {
        const box = marker.getElement().firstElementChild?.getBoundingClientRect();
        if (!box?.height) return [];
        const lngLat = marker.getLngLat();
        const at = map.project(lngLat);
        const steps = Math.max(1, Math.ceil(box.width / box.height));
        const span = box.width - box.height;
        return Array.from({ length: steps }, (_, index) => {
          const spot = map.unproject([at.x + (steps > 1 ? -span / 2 + (span * index) / (steps - 1) : 0), at.y]);
          return mark([spot.lat, spot.lng], box.height);
        });
      };
      const cities: string[] = [];
      marksRef.current = {
        type: "FeatureCollection",
        cities,
        features: [
          ...[...groupMarkers.values()].flatMap((marker) => {
            const element = marker.getElement();
            const city = element.getAttribute("data-city");
            const hides = element.getAttribute("data-hides");
            if (!city) {
              const lngLat = marker.getLngLat();
              return [mark([lngLat.lat, lngLat.lng], Number(element.getAttribute("data-size")))];
            }
            if (hides) cities.push(...hides.split("|"));
            return pillMarks(marker);
          }),
          ...[...drawn.values()]
            .filter((entry) => entry.dotState.tier !== Tier.Hidden)
            .map((entry) => mark(entry.dot, dotRadius(entry.dotState.grown) * 2 + 2)),
        ],
      };
      pushMarks.current();
      layout();
    };
    /** A group's marker: a count in a circle, or a place's name and count in a pill. */
    const groupMarker = (list: ListProject[], city: string | undefined, key: string) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = city ? "project-cluster is-named" : "project-cluster";
      const inner = document.createElement("span");
      if (city) {
        const name = document.createElement("b");
        name.textContent = city;
        const badge = document.createElement("i");
        badge.textContent = String(list.length);
        inner.append(name, badge);
      } else {
        const size = circleSize(list.length);
        button.style.width = button.style.height = `${size}px`;
        button.setAttribute("data-size", String(size));
        inner.textContent = String(list.length);
      }
      button.append(inner);
      button.setAttribute("aria-label", clusterLabel(list.length, city));
      button.setAttribute("data-cluster", key);
      if (city) button.setAttribute("data-city", city);
      const marker = new maplibregl.Marker({ element: button, anchor: "center" });
      // Over the groups north of it, as markers stack.
      const lat = list.reduce((sum, project) => sum + project.center[0], 0) / list.length;
      button.style.zIndex = String(Math.round((90 - lat) * 100));
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        zoomToGroup(list, city);
      });
      // A pill is centred on its point; the tooltip clears its top.
      const showTip = () =>
        groupTip.show(key, () => clusterTooltip(list.length, city), [marker.getLngLat().lat, marker.getLngLat().lng], {
          offset: city ? -18 : -4,
        });
      const hideTip = () => {
        if (groupTip.key === key) groupTip.hide();
      };
      button.addEventListener("mouseenter", showTip);
      button.addEventListener("mouseleave", hideTip);
      button.addEventListener("focus", () => {
        if (button.matches(":focus-visible")) showTip();
      });
      button.addEventListener("blur", hideTip);
      // Placed before it's added, so it never shows at the corner.
      const where = list.length ? list[0].center : ([0, 0] as Point);
      marker.setLngLat([where[1], where[0]]).addTo(map);
      return marker;
    };
    /** Whether a project is drawn over the rest: open, or hovered unless a proposal. */
    const isUp = (id: string, project: ListProject) =>
      isSelected(id) ||
      (project.status !== "proposed" && (id === highlightedRef.current || id === pointedRef.current));
    /** Sets a project's feature state for whether it shows, and how. */
    const drawAs = (entry: Entry, shapeShown = entry.shape.tier !== Tier.Hidden, dotShown = entry.dotState.tier !== Tier.Hidden) => {
      const id = entry.project.id;
      const selected = isSelected(id);
      const emphasized = selected || id === highlightedRef.current || id === pointedRef.current;
      const up = isUp(id, entry.project);
      const focused = id === focusedId;
      // Hovered, an alignment or dot brightens too; open, it keeps its colour.
      const lit = emphasized && !selected;
      setShape(entry, {
        tier: !shapeShown ? Tier.Hidden : up ? Tier.Top : emphasized ? Tier.Raised : Tier.Base,
        selected,
        lit,
        emphasized,
        hovered: entry.shape.hovered,
        focused,
      });
      // A dot under the pointer keeps its size; open or its card hovered, it grows.
      const grown = selected || id === highlightedRef.current;
      setDot(entry, {
        tier: !dotShown ? Tier.Hidden : up ? Tier.Top : Tier.Base,
        selected,
        lit,
        grown,
        focused,
      });
      for (const button of [entry.shapeButton, entry.dotButton]) {
        if (!button) continue;
        button.classList.toggle("is-selected", selected);
        // For tests: what the map draws can't be asked.
        button.toggleAttribute("data-emphasized", emphasized);
        button.toggleAttribute("data-focus-ring", focused);
      }
    };
    // Zooms in far enough to frame the group, at least one step, in the
    // part of the map no sheet covers.
    const zoomToGroup = (list: ListProject[], city?: string) => {
      const points = list.flatMap(projectPoints);
      // A city's pill opens on the city, with its projects in view.
      const extent = city ? mapGroupExtent(city) : undefined;
      if (extent) points.push(...extentPoints(extent));
      const box = boxOf(points);
      const topLeft: XY = [48 + (handlers.current.leftInset?.() ?? 0), 48];
      const bottomRight: XY = [48, 48 + (handlers.current.bottomInset?.() ?? 0)];
      const limits = limitsOf(map);
      const zoom = Math.min(
        Math.max(boundsZoom(viewOf(map), box, [topLeft[0] + bottomRight[0], topLeft[1] + bottomRight[1]], limits), zoomOf(map) + 1),
        limits.max,
      );
      const scale = 2 ** zoom;
      const center = pointOf([
        (box[0] + box[2]) / 2 + (bottomRight[0] - topLeft[0]) / 2 / scale,
        (box[1] + box[3]) / 2 + (bottomRight[1] - topLeft[1]) / 2 / scale,
      ]);
      if (reducedMotion()) map.jumpTo({ center: [center[1], center[0]], zoom: glZoom(zoom) });
      else
        map.flyTo({ center: [center[1], center[0]], zoom: glZoom(zoom), duration: 600, curve: 1.42, easing: groupEase });
    };
    const style = (id: string | null) => {
      const entry = id ? drawn.get(id) : undefined;
      if (!id || !entry) return;
      drawAs(entry);
      // Opened, the panel names it: its tooltip goes until the pointer
      // comes back to it.
      if (isSelected(id) && hovered?.drawn === entry) {
        dismissed = entry;
        hoverTip.hide();
      }
      const group = groupOf.get(id);
      // Inside a group, the group lights up in its place.
      group
        ?.getElement()
        .classList.toggle("is-highlighted", groupOf.get(highlightedRef.current ?? "") === group);
      if (!group && entry.dotButton) layout();
    };
    // A hovered card's project shows its tooltip centred over it: over the
    // group it sits in, its dot, the midpoint of its line or the top of its
    // area, kept on the map for an area larger than the view. Only while
    // most of it is in sight, not off the map or under a panel over it. A
    // project focused from the keyboard is named the same way.
    // The focused stand-in is described by the tooltip naming its project,
    // as a screen reader reads it out.
    const describe = (button: HTMLButtonElement | null) => {
      for (const other of standIns.querySelectorAll("[aria-describedby]"))
        if (other !== button) other.removeAttribute("aria-describedby");
      button?.setAttribute("aria-describedby", hintTip.element.id);
    };
    const placeHint = () => {
      const id = highlightedRef.current ?? focusedId;
      const entry = id ? drawn.get(id) : undefined;
      if (!id || !entry || (id === selectedRef.current && id !== focusedId)) {
        hintTip.hide();
        describe(null);
        return;
      }
      const { project } = entry;
      const group = groupOf.get(id);
      const line = entry.kind === "line";
      const dot = entry.dotState.tier !== Tier.Hidden;
      const point = Boolean(group) || dot;
      const area = !point && !line;
      const view = viewOf(map);
      const inSight: Box = [
        Math.min(handlers.current.leftInset?.() ?? 0, view.width),
        0,
        view.width,
        Math.max(0, view.height - (handlers.current.bottomInset?.() ?? 0)),
      ];
      const pixels = point ? [] : projectPoints(project).map((at) => screenOf(view, worldOf(at)));
      const groupAt = group && group.getLngLat();
      const marker: XY | null = groupAt ? screenOf(view, worldOf([groupAt.lat, groupAt.lng])) : null;
      const shown = point
        ? (() => {
            const [x, y] = marker ?? screenOf(view, entry.anchor);
            return x >= inSight[0] && x <= inSight[2] && y >= inSight[1] && y <= inSight[3];
          })()
        : line
          ? lineInSight(pixels, inSight) > 0.5
          : areaInSight(pixels, inSight) > 0.5;
      if (!shown) {
        hintTip.hide();
        describe(null);
        return;
      }
      let at: Point;
      if (groupAt) at = [groupAt.lat, groupAt.lng];
      else if (area) {
        // An area's top, within the part of it in sight.
        const clamped = pixels.map(([x, y]): XY => [
          Math.min(Math.max(x, inSight[0]), inSight[2]),
          Math.min(Math.max(y, inSight[1]), inSight[3]),
        ]);
        const xs = clamped.map(([x]) => x);
        const top = Math.min(...clamped.map(([, y]) => y));
        at = pointOf(worldAt(view, [(Math.min(...xs) + Math.max(...xs)) / 2, top]));
      } else at = entry.dot;
      // Clear of the marker or line the tooltip points at.
      const lift = group
        ? Number(group.getElement().getAttribute("data-size") || pillHeight) / 2
        : dot
          ? dotRadius(true) + 1
          : line
            ? bandWeight(project, true) / 2
            : 2;
      hintTip.show(id, () => projectTooltip(project), at, { offset: -(lift + 4) });
      describe(id === focusedId ? (dot ? entry.dotButton : entry.shapeButton) : null);
    };
    // Projects that stay keep their stand-ins; changed ones are drawn afresh.
    const drawProjects = (projects: ListProject[]) => {
      const wanted = new Map(projects.map((project) => [project.id, project]));
      let changed = false;
      for (const [id, entry] of drawn)
        if (wanted.get(id) !== entry.project) {
          remove(entry);
          drawn.delete(id);
          changed = true;
        }
      const kept = drawn.size;
      const list = [...wanted.values()].map((project) => drawn.get(project.id) ?? add(project));
      changed ||= list.length > kept;
      // Grouping follows the order the projects come in; stacking goes by
      // kind and status (in the layers).
      const before = [...drawn.keys()].join();
      drawn.clear();
      list.forEach((entry, index) => {
        entry.order = index;
        drawn.set(entry.project.id, entry);
      });
      if (!changed && before === [...drawn.keys()].join()) return;
      // Drawn in the order they stack within their tiers.
      const stacked = [...list].sort(
        (a, b) => statusStack[a.project.status] - statusStack[b.project.status] || a.order - b.order,
      );
      projectData.current = {
        shapes: {
          type: "FeatureCollection",
          features: stacked.flatMap((entry) => shapeFeature(entry) ?? []),
        },
        dots: { type: "FeatureCollection", features: stacked.map(dotFeature) },
      };
      map.getSource<maplibregl.GeoJSONSource>(shapeSource)?.setData(projectData.current.shapes);
      map.getSource<maplibregl.GeoJSONSource>(dotSource)?.setData(projectData.current.dots);
      cluster();
      placeHint();
    };
    styleRef.current = (...ids) => {
      for (const id of ids) style(id);
      placeHint();
    };
    clusterRef.current = () => {
      cluster();
      placeHint();
    };
    drawProjectsRef.current = drawProjects;
    const zoomed = () => {
      const zoom = Math.floor(zoomOf(map) / step() + 1e-6) * step();
      if (zoom !== groupedAt) clusterRef.current();
      else layout();
      placeHint();
    };
    map.on("moveend", zoomed);
    return () => {
      cancelAnimationFrame(appearFrame);
      modality.disconnect();
      map.off("moveend", zoomed);
      projectPointer.current = null;
      restateRef.current = () => {};
      hoverTip.remove();
      hintTip.remove();
      groupTip.remove();
      clusterRef.current = () => {};
      styleRef.current = () => {};
      drawProjectsRef.current = () => {};
      groupOf.clear();
      for (const marker of groupMarkers.values()) marker.remove();
      standIns.remove();
      projectData.current = { shapes: emptyCollection(), dots: emptyCollection() };
      if (mapAlive(map)) {
        for (const entry of drawn.values()) remove(entry);
        map.getSource<maplibregl.GeoJSONSource>(shapeSource)?.setData(projectData.current.shapes);
        map.getSource<maplibregl.GeoJSONSource>(dotSource)?.setData(projectData.current.dots);
      }
      drawn.clear();
    };
  }, [styled, draw]);
  useEffect(() => {
    drawProjectsRef.current(projects);
  }, [projects, styled, draw]);
  // Whether a project is open: the others step back. Global state, so
  // nothing is read again.
  const selecting = !draw && Boolean(selectedId || selectedGroup.length);
  useEffect(() => {
    styleInputs.current.selecting = selecting;
    const map = mapRef.current;
    if (!styled || !map) return;
    try {
      if (map.getGlobalState()[selectingState] !== selecting) map.setGlobalStateProperty(selectingState, selecting);
    } catch {
      /* A style still being read (built afresh) throws; it takes the inputs' value as it's made. */
    }
  }, [styled, selecting, styleCount]);
  // Only the projects whose state changed are touched.
  useEffect(() => {
    const previous = selectedRef.current;
    selectedRef.current = selectedId;
    if (previous === selectedId) return;
    // The open project leaves its group, and a closed one may rejoin it.
    clusterRef.current();
    styleRef.current(previous, selectedId);
  }, [selectedId]);
  const groupKey = selectedGroup.join(" ");
  useEffect(() => {
    const previous = groupRef.current;
    const next = new Set(groupKey ? groupKey.split(" ") : []);
    groupRef.current = next;
    if (!previous.size && !next.size) return;
    clusterRef.current();
    styleRef.current(...previous, ...next);
  }, [groupKey]);
  useEffect(() => {
    osmSelect.current = osm?.onSelect;
  });
  const osmLines = osm?.lines;
  useEffect(() => {
    const map = mapRef.current;
    if (!styled || !map) return;
    const element = map.getContainer();
    const lines = osmLines ?? [];
    osmData.current = osmFeatures(lines);
    map.getSource<maplibregl.GeoJSONSource>(osmSource)?.setData(osmData.current);
    if (!lines.length) return;
    const reach = window.matchMedia("(pointer: coarse)").matches ? 13 : 8;
    const tip = mapTooltip(map, { className: "project-tooltip", opacity: 0.9 });
    const drawn = new Map<string, { item: OsmLine; world: XY[][]; box: Box; standIn: HTMLButtonElement }>();
    const standIns = document.createElement("div");
    standIns.className = "map-stand-ins";
    element.append(standIns);
    for (const item of lines) {
      const world = item.candidate.lines.map((line) => line.map(worldOf));
      const box = boxOf(item.candidate.lines.flat());
      const standIn = document.createElement("button");
      standIn.type = "button";
      standIn.setAttribute("aria-label", item.title);
      standIn.setAttribute("data-osm-id", item.candidate.id);
      standIn.setAttribute("data-osm-hit", item.candidate.id);
      standIn.setAttribute("data-osm-state", item.state);
      standIn.addEventListener("click", () => press(item.candidate.id));
      standIns.append(standIn);
      drawn.set(item.candidate.id, { item, world, box, standIn });
    }
    const layout = () => {
      const view = viewOf(map);
      for (const { box, standIn } of drawn.values()) {
        const [x0, y0] = screenOf(view, [box[0], box[1]]);
        const [x1, y1] = screenOf(view, [box[2], box[3]]);
        standIn.style.transform = `translate(${x0}px, ${y0}px)`;
        standIn.style.width = `${Math.max(1, x1 - x0)}px`;
        standIn.style.height = `${Math.max(1, y1 - y0)}px`;
      }
    };
    layout();
    let hovered: string | null = null;
    const state = (id: string) => ({ s: id === osmSelected.current, h: id === hovered });
    const setState = (id: string | null) => {
      if (id && drawn.has(id)) map.setFeatureState({ source: osmSource, id }, state(id));
    };
    osmRestate.current = () => {
      for (const id of drawn.keys()) setState(id);
    };
    const press = (id: string) => {
      tip.hide();
      // Drawing, a press makes the line the drawing.
      osmSelect.current?.(id);
    };
    osmPointer.current = {
      at: (point) => {
        // While points are picked, clicks draw on over the lines rather
        // than take one as the drawing.
        if (draw && handlers.current.picked.length) return null;
        const view = viewOf(map);
        const at = worldAt(view, point);
        const near = reach / view.scale;
        for (const [id, { world, box }] of drawn)
          if (
            at[0] >= box[0] - near &&
            at[0] <= box[2] + near &&
            at[1] >= box[1] - near &&
            at[1] <= box[3] + near &&
            world.some((line) => distanceToPath(at, line, false) <= near)
          )
            return id;
        return null;
      },
      hover: (id, point) => {
        if (id !== hovered) {
          const previous = hovered;
          hovered = id;
          setState(previous);
          setState(id);
        }
        const entry = id ? drawn.get(id) : undefined;
        if (!entry || !point || id === osmSelected.current) tip.hide();
        else {
          const lngLat = map.unproject(point);
          tip.show(id!, () => osmTooltip(entry.item, draw), [lngLat.lat, lngLat.lng]);
        }
      },
      press,
    };
    osmStyle.current = (previous, next) => {
      setState(previous);
      setState(next);
      if (next) tip.hide();
    };
    osmRestate.current();
    map.on("moveend", layout);
    return () => {
      map.off("moveend", layout);
      osmPointer.current = null;
      osmStyle.current = () => {};
      osmRestate.current = () => {};
      tip.remove();
      standIns.remove();
    };
  }, [styled, draw, osmLines]);
  const osmSelectedId = osm?.selectedId ?? null;
  const osmSelecting = !draw && Boolean(osmSelectedId);
  useEffect(() => {
    const previous = osmSelected.current;
    osmSelected.current = osmSelectedId;
    styleInputs.current.osmSelecting = osmSelecting;
    const map = mapRef.current;
    if (map && ready) {
      try {
        if (map.getGlobalState()[osmSelectingState] !== osmSelecting)
          map.setGlobalStateProperty(osmSelectingState, osmSelecting);
      } catch {
        /* A style still being read (built afresh) throws; it takes the inputs' value as it's made. */
      }
    }
    if (previous === osmSelectedId) return;
    osmStyle.current(previous, osmSelectedId);
  }, [osmSelectedId, osmSelecting, ready]);


  // Snapping loads its lines for the view as the map moves.
  const snapStatus = useRef(onSnapStatus);
  useEffect(() => {
    snapStatus.current = onSnapStatus;
  }, [onSnapStatus]);
  const [snapKit, setSnapKit] = useState(snapLoaded);
  useEffect(() => {
    if (!draw || !snap || snapKit) return;
    let gone = false;
    // Until it's in, the drawing goes unsnapped, as while lines load.
    snapStatus.current?.("loading");
    loadSnapKit().then(
      (kit) => {
        if (!gone) setSnapKit(kit);
      },
      () => {
        snapCode = null;
        if (!gone) snapStatus.current?.("error");
      },
    );
    return () => {
      gone = true;
    };
  }, [draw, snap, snapKit]);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !draw || !snap || !snapKit) return;
    const source = snapKit.snapSource();
    const outlines = geometryType === "area";
    const report = () => snapStatus.current?.(source.status(worldView(map), zoomOf(map), outlines));
    const load = () => {
      source.load(worldView(map, 0.1), zoomOf(map), outlines);
      report();
    };
    load();
    map.on("moveend", load);
    const unsubscribe = source.subscribe(report);
    return () => {
      map.off("moveend", load);
      unsubscribe();
    };
  }, [ready, draw, snap, snapKit, geometryType]);
  // The drawing's handles, as last drawn, for marking the picked ones.
  const vertexMarkers = useRef<maplibregl.Marker[]>([]);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !draw) return;
    const element = map.getContainer();
    const canvas = map.getCanvas();
    const area = geometryType === "area";
    const commit = (next: Point[], picked?: number[]) => handlers.current.commit(next, picked);
    const lngLatOf = ([lat, lng]: Point): [number, number] => [lng, lat];
    const pointOfLngLat = ({ lat, lng }: maplibregl.LngLat): Point => [lat, lng];
    const screen = (point: Point): XY => {
      const at = map.project(lngLatOf(point));
      return [at.x, at.y];
    };
    // Clicks on the map draw on from a point while one is set to.
    const from = extendFrom !== null && extendFrom < points.length ? extendFrom : null;
    const drawing = from !== null || !points.length;
    // A route's first point grows it backwards.
    const backwards = !area && points.length > 1 && from === 0;
    const end = from ?? points.length - 1;
    // New points in order away from the point they go on from, and the
    // last of them, to draw on from next.
    const extended = (added: Point[]) =>
      backwards
        ? { next: [...added.toReversed(), ...points], last: 0 }
        : {
            next: [...points.slice(0, end + 1), ...added, ...points.slice(end + 1)],
            last: end + added.length,
          };

    // The outline, and where the next point would land, drawn over the map
    // and under the handles, following it frame by frame.
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "draw-overlay");
    svg.setAttribute("aria-hidden", "true");
    const outline = document.createElementNS(ns, "path");
    outline.setAttribute("class", "draw-shape");
    const preview = document.createElementNS(ns, "path");
    preview.setAttribute("class", "draw-preview");
    svg.append(outline, preview);
    canvas.after(svg);
    let shape = points;
    let previewed: Point[] = [];
    const paint = () => {
      const closed = area && shape.length > 2;
      outline.setAttribute("d", pathThrough(shape.map(screen), closed));
      outline.classList.toggle("is-area", closed);
      preview.setAttribute("d", pathThrough(previewed.map(screen), false));
    };
    // While a handle moves, the outline follows it without a re-render.
    const reshape = (list: Point[]) => {
      shape = list;
      paint();
    };
    const showPreview = (list: Point[]) => {
      previewed = list;
      paint();
    };
    paint();
    map.on("move", paint);
    map.on("resize", paint);
    const hover = window.matchMedia("(hover: hover)").matches;

    // Snapping to OpenStreetMap: off while Alt is held, for a free point.
    let free = false;
    const families = area ? allFamilies : lineFamilies;
    // Snapping's code, if it's in. If not, it's awaited below and the drawing
    // goes unsnapped until it lands, without being drawn again then: a
    // handle held as it lands would otherwise be dropped.
    let kit = snap ? snapLoaded : null;
    const network = (): SnapNetwork | null =>
      snap && !free && kit ? kit.snapSource().network(zoomOf(map)) : null;
    const unit = () => pixel(zoomOf(map));

    /** A handle on the map: a dot inside a larger reach, so points are easy to grab on touch. */
    const handles: maplibregl.Marker[] = [];
    const handle = (className: string, at: Point, draggable: boolean) => {
      const node = document.createElement("div");
      node.className = className;
      // Out of assistive technology's way, as the drawing's handles were.
      node.setAttribute("role", "presentation");
      node.setAttribute("aria-label", "");
      node.setAttribute("aria-hidden", "true");
      const marker = new maplibregl.Marker({ element: node, anchor: "center", draggable }).setLngLat(lngLatOf(at));
      handles.push(marker);
      return marker;
    };
    // Where the next point snaps to: a ring on a line, a square on a corner.
    const ring = handle("draw-snap", [0, 0], false);
    let ringShown = false;
    const showSnap = (spot: Spot | null) => {
      if (!spot) {
        if (ringShown) ring.remove();
        ringShown = false;
        return;
      }
      ring.getElement().classList.toggle("draw-snap-corner", spot.node !== undefined);
      ring.setLngLat(lngLatOf(toLatLng(spot.at)));
      if (!ringShown) ring.addTo(map);
      ringShown = true;
    };
    const snapTo = (net: SnapNetwork, at: Point, prefer?: Spot | null) =>
      net.nearest(toWorld(at), (hover ? snapReach.fine : snapReach.coarse) * unit(), { families, prefer });
    // Where the drawing goes on from, when that lies on a line.
    const anchor = points[end];
    const anchorSpot = (net: SnapNetwork) =>
      anchor ? net.nearest(toWorld(anchor), 2 * unit(), { families, cornerRadius: 2 * unit() }) : null;
    /**
     * The points a click at `at` adds, away from the end: the snapped spot,
     * and before it the way along the line from the end, when both lie on
     * one and it doesn't go a long way round.
     */
    const placed = (at: Point): { added: Point[]; spot: Spot | null } => {
      const net = network();
      if (!net) return { added: [at], spot: null };
      const from = anchorSpot(net);
      const spot = snapTo(net, at, from);
      if (!spot) return { added: [at], spot: null };
      if (from) {
        const straight = lengthOf([from.at, spot.at]);
        const path = straight > 4 * unit() ? net.route(from, spot, straight * 1.7 + 30 * unit()) : null;
        if (path)
          return {
            added: simplifyWorld([from.at, ...path], unit() / 2)
              .slice(1)
              .map(toLatLng),
            spot,
          };
      }
      return { added: [toLatLng(spot.at)], spot };
    };
    // A handle being dragged lands on the line under it.
    const snapHandle = (marker: maplibregl.Marker) => {
      const net = network();
      const spot = net && snapTo(net, pointOfLngLat(marker.getLngLat()));
      if (spot) marker.setLngLat(lngLatOf(toLatLng(spot.at)));
      showSnap(spot);
    };
    const snappedPoint = (at: Point) => {
      const net = network();
      const spot = net && snapTo(net, at);
      return spot ? toLatLng(spot.at) : at;
    };

    // Set while a handle is dragged, so the preview stays out of the way.
    let editing = false;
    // A handle let go after a drag isn't pressed as well.
    let dragged = false;
    const startEditing = (dragging?: maplibregl.Marker) => {
      editing = true;
      dragged = true;
      element.classList.add("is-handle-dragging");
      showPreview([]);
      // The sides' handles go, but for the one dragged: a marker taken off
      // the map mid-drag stops hearing the drag, and never lets go.
      for (const midpoint of midpoints) if (midpoint !== dragging) midpoint.remove();
    };
    const stopEditing = () => element.classList.remove("is-handle-dragging");
    // Dragged near the map's edge, a handle pans the map along with it.
    let panFrame = 0;
    let panning: { marker: maplibregl.Marker; at: XY; moved: () => void } | null = null;
    const autoPan = () => {
      panFrame = 0;
      if (!panning) return;
      const { marker, at, moved } = panning;
      const edge = 50;
      const speed = 10;
      const width = element.clientWidth;
      const height = element.clientHeight;
      const dx = at[0] < edge ? -speed : at[0] > width - edge ? speed : 0;
      const dy = at[1] < edge ? -speed : at[1] > height - edge ? speed : 0;
      if (!dx && !dy) return;
      map.panBy([dx, dy], { duration: 0 });
      marker.setLngLat(map.unproject(at));
      moved();
      panFrame = requestAnimationFrame(autoPan);
    };
    const follow = (marker: maplibregl.Marker, moved: () => void) => {
      const at = map.project(marker.getLngLat());
      panning = { marker, at: [at.x, at.y], moved };
      panFrame ||= requestAnimationFrame(autoPan);
    };
    const letGo = () => {
      panning = null;
      cancelAnimationFrame(panFrame);
      panFrame = 0;
      stopEditing();
    };
    // A press on a handle after a drag, a click, is the drag's. A touch
    // dragged clicks nothing after, so a new press starts afresh.
    const pressed = (node: HTMLElement, act: (event: MouseEvent) => void) => {
      node.addEventListener("pointerdown", () => {
        dragged = false;
      });
      node.addEventListener("click", (event) => {
        event.stopPropagation();
        if (dragged) {
          dragged = false;
          return;
        }
        act(event);
      });
    };

    const vertices = points.map((point, index) => {
      const vertex = handle("draw-vertex", point, true).addTo(map);
      const moved = () => {
        const next = [...points];
        next[index] = pointOfLngLat(vertex.getLngLat());
        return next;
      };
      const drag = () => {
        snapHandle(vertex);
        reshape(moved());
      };
      vertex.on("dragstart", () => {
        startEditing(vertex);
        hideGhost();
      });
      vertex.on("drag", () => {
        drag();
        follow(vertex, drag);
      });
      // What's picked stays picked, so drawing goes on.
      vertex.on("dragend", () => {
        letGo();
        commit(moved(), [...handlers.current.picked]);
      });
      pressed(vertex.getElement(), ({ shiftKey, ctrlKey, metaKey }) =>
        handlers.current.pick?.(index, shiftKey ? "range" : ctrlKey || metaKey ? "toggle" : "one"),
      );
      return vertex;
    });
    vertexMarkers.current = vertices;
    const sides = points.length > 1 ? (area && points.length > 2 ? points.length : points.length - 1) : 0;
    const inserted = (side: number, point: Point) => [
      ...points.slice(0, side + 1),
      point,
      ...points.slice(side + 1),
    ];
    // The closest spot on a side within reach of the pointer, away from corners.
    const reach = hover ? 10 : 18;
    const near = (cursor: XY) => {
      let best: { side: number; spot: XY; distance: number } | null = null;
      for (let side = 0; side < sides; side++) {
        const a = screen(points[side]);
        const b = screen(points[(side + 1) % points.length]);
        const spot = closestOnSegment(cursor, a, b);
        const distance = Math.hypot(cursor[0] - spot[0], cursor[1] - spot[1]);
        if (
          distance <= reach &&
          Math.hypot(spot[0] - a[0], spot[1] - a[1]) > 12 &&
          Math.hypot(spot[0] - b[0], spot[1] - b[1]) > 12 &&
          (!best || distance < best.distance)
        )
          best = { side, spot, distance };
      }
      return best && { side: best.side, point: pointOfLngLat(map.unproject(best.spot)) };
    };
    // Fine pointers get a handle that slides along the outline under the
    // cursor: click to add a point there, or drag it into place.
    let ghostSide = 0;
    let ghostShown = false;
    const ghost = handle("draw-midpoint", [0, 0], true);
    const hideGhost = () => {
      if (ghostShown) ghost.remove();
      ghostShown = false;
    };
    const ghostInserted = () => inserted(ghostSide, pointOfLngLat(ghost.getLngLat()));
    const ghostDrag = () => {
      snapHandle(ghost);
      reshape(ghostInserted());
    };
    ghost.on("dragstart", () => startEditing(ghost));
    ghost.on("drag", () => {
      ghostDrag();
      follow(ghost, ghostDrag);
    });
    ghost.on("dragend", () => {
      letGo();
      commit(ghostInserted());
    });
    pressed(ghost.getElement(), () => commit(inserted(ghostSide, snappedPoint(pointOfLngLat(ghost.getLngLat())))));
    // Touch has no hover, so each side gets a fixed handle at its middle.
    const midpoints: maplibregl.Marker[] = [];
    if (!hover)
      for (let side = 0; side < sides; side++) {
        const a = points[side];
        const b = points[(side + 1) % points.length];
        const midpoint = handle("draw-midpoint", [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], true).addTo(map);
        midpoints.push(midpoint);
        const placedHandle = () => inserted(side, pointOfLngLat(midpoint.getLngLat()));
        const drag = () => {
          snapHandle(midpoint);
          reshape(placedHandle());
        };
        midpoint.on("dragstart", () => startEditing(midpoint));
        midpoint.on("drag", () => {
          drag();
          follow(midpoint, drag);
        });
        midpoint.on("dragend", () => {
          letGo();
          commit(placedHandle());
        });
        pressed(midpoint.getElement(), () => commit(placedHandle()));
      }
    // A railway or road from OpenStreetMap under a point. None while points
    // are picked, which draws (see the candidates' pointer).
    const osmUnder = (at: XY) => osmPointer.current?.at(at) ?? null;
    // A tap on a side adds a point there; on a line from OpenStreetMap, makes
    // it the drawing; anywhere else draws on, or lets what's picked go.
    drawClick.current = (event) => {
      free = event.originalEvent.altKey;
      const at: XY = [event.point.x, event.point.y];
      const spot = near(at);
      const line = spot ? null : osmUnder(at);
      if (spot) commit(inserted(spot.side, snappedPoint(spot.point)));
      else if (line) osmSelect.current?.(line);
      else if (drawing) {
        const { next, last } = extended(placed(pointOfLngLat(event.lngLat)).added);
        commit(next, [last]);
      } else if (handlers.current.picked.length) handlers.current.pick?.(null, "one");
    };
    let pointer: MouseEvent | null = null;
    const track = (event: MouseEvent) => {
      pointer = event;
      free = event.altKey;
      if (editing) return;
      const box = element.getBoundingClientRect();
      const cursor: XY = [event.clientX - box.left, event.clientY - box.top];
      const onVertex = event.target instanceof Element && event.target.closest(".draw-vertex");
      const onMap = event.target === canvas || event.target === svg || svg.contains(event.target as Node);
      const spot = hover && !onVertex ? near(cursor) : null;
      if (spot) {
        ghostSide = spot.side;
        ghost.setLngLat(lngLatOf(spot.point));
        if (!ghostShown) ghost.addTo(map);
        ghostShown = true;
      } else if (!(event.target instanceof Element && event.target.closest(".draw-midpoint"))) hideGhost();
      if (onVertex || spot || !drawing || !onMap || osmUnder(cursor)) {
        showPreview([]);
        showSnap(null);
        return;
      }
      const next = placed(pointOfLngLat(map.unproject(cursor)));
      showSnap(next.spot);
      const last = points[end];
      showPreview(
        !last
          ? []
          : area && points.length > 1
            ? [last, ...next.added, points[(end + 1) % points.length]]
            : [last, ...next.added],
      );
    };
    const leave = () => {
      pointer = null;
      if (editing) return;
      showPreview([]);
      hideGhost();
      showSnap(null);
    };
    // Pressing or letting go of Alt shows at once where a click lands.
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Alt") return;
      free = event.type === "keydown";
      if (!pointer) return;
      // Alone, Alt would move focus to the browser's menu.
      event.preventDefault();
      track(pointer);
    };
    element.addEventListener("mousemove", track);
    element.addEventListener("mouseleave", leave);
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    // New lines in view while the pointer rests: show what it snaps to.
    let unsubscribe = () => {};
    let disposed = false;
    const listen = (loaded: SnapKit) => {
      kit = loaded;
      unsubscribe = loaded.snapSource().subscribe(() => {
        if (pointer && !editing) track(pointer);
      });
    };
    if (kit) listen(kit);
    else if (snap)
      // The effect above reports a failure.
      loadSnapKit().then(
        (loaded) => {
          if (disposed) return;
          listen(loaded);
          if (pointer && !editing) track(pointer);
        },
        () => {},
      );
    return () => {
      disposed = true;
      drawClick.current = null;
      cancelAnimationFrame(panFrame);
      stopEditing();
      map.off("move", paint);
      map.off("resize", paint);
      element.removeEventListener("mousemove", track);
      element.removeEventListener("mouseleave", leave);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
      unsubscribe();
      vertexMarkers.current = [];
      for (const marker of handles) marker.remove();
      svg.remove();
    };
  }, [points, ready, draw, geometryType, extendFrom, snap]);
  // Picked points stand out; their markers stay as they are.
  useEffect(() => {
    if (!ready || !draw) return;
    const picked = new Set(pickedPoints);
    vertexMarkers.current.forEach((marker, index) =>
      marker.getElement().classList.toggle("draw-vertex-picked", picked.has(index)),
    );
  }, [pickedPoints, points, ready, draw, geometryType, extendFrom, snap]);
  const layerActions: SheetAction[] = [
    ...layerOptions.map(({ value, label, swatch }) => ({
      id: value,
      label,
      icon: <span className={cx(layerThumb, "bg-surface", swatch)} />,
      selected: layer === value,
      onSelect: () => setLayer(value),
      // The sheet stays open, so layers can be compared and overlays set.
      keepsOpen: true,
    })),
    ...overlays.map((overlay, index) => ({
      id: `overlay-${index}`,
      label: overlay.label,
      icon: (
        <span className={overlay.nested ? nestedThumb : cx(layerThumb, "bg-surface-muted")}>
          {overlay.icon}
        </span>
      ),
      checked: overlay.on,
      onSelect: overlay.onToggle,
      keepsOpen: true,
      divided: index === 0,
    })),
  ];
  const modeActions: SheetAction[] = modes.map((mode, index) => ({
    id: `mode-${index}`,
    label: mode.label,
    icon: <span className={cx(layerThumb, "bg-surface-muted")}>{mode.icon}</span>,
    checked: mode.on,
    onSelect: mode.onToggle,
  }));
  /** A menu's switch, as Kartlag's overlays and Visninger's modes list them. */
  const switchRow = (overlay: MapOverlay) => (
    <button
      type="button"
      key={overlay.label}
      role="switch"
      aria-checked={overlay.on}
      className={layerOptionButton}
      onClick={overlay.onToggle}
    >
      <span
        className={overlay.nested ? nestedThumb : cx(layerThumb, "bg-surface-muted")}
        aria-hidden="true"
      >
        {overlay.icon}
      </span>
      {overlay.label}
      <span className="mr-1 ml-auto">
        <SwitchTrack on={overlay.on} />
      </span>
    </button>
  );
  const controls = (
    <div
      data-map-controls=""
      // On a drawer, a press here is not a swipe of it.
      data-base-ui-swipe-ignore=""
      className={cx(
        "absolute z-600 flex flex-col items-end gap-2 max-sm:gap-1.5",
        compact || draw
          ? "right-2 bottom-6 max-lg:right-2 max-sm:right-2 max-sm:bottom-6"
          : "right-4.5 bottom-10 max-lg:right-3.75 max-sm:right-3 max-sm:bottom-8",
      )}
    >
      {layersOpen && !compact && !mobile && layerShield}
      {layersOpen && !compact && !mobile && (
        <div
          // In the top layer, over the shield; placed by its button. No
          // motion: it's there as the mouse goes down. It stays open as
          // layers are chosen, so they can be compared.
          popover="manual"
          className="fixed inset-auto m-0 flex w-60 flex-col gap-0.5 overflow-visible rounded-xl border border-border bg-surface p-1.5 text-ui text-ink shadow-popover"
          ref={layerMenu}
          id="map-layer-options"
          role="group"
          aria-label={openMenu === "modes" ? "Visninger" : "Kartlag"}
          onBlur={(event) => {
            // Safari moves focus nowhere on a press, not to the pressed
            // option; presses outside land on the shield.
            if (
              event.relatedTarget &&
              !event.currentTarget.contains(event.relatedTarget) &&
              event.relatedTarget !== layerButton.current &&
              event.relatedTarget !== modeButton.current
            )
              setLayersOpen(false);
          }}
        >
          <span
            aria-hidden="true"
            className="px-2.5 pt-1.5 pb-1 text-body leading-5 font-semibold text-ink"
          >
            {openMenu === "modes" ? "Visninger" : "Kartlag"}
          </span>
          {openMenu === "modes" && modes.map(switchRow)}
          {openMenu === "layers" && layerOptions.map(({ value, label, swatch }) => (
            <button
              type="button"
              key={value}
              className={layerOptionButton}
              aria-pressed={layer === value}
              // The menu stays open, so layers can be compared.
              onClick={() => setLayer(value)}
            >
              <span className={cx(layerThumb, "bg-surface", swatch)} aria-hidden="true" />
              {label}
              <Radio chosen={layer === value} className="mr-1 ml-auto" />
            </button>
          ))}
          {openMenu === "layers" && overlays.length > 0 && (
            <>
              <hr className="-mx-1.5 my-1.5 border-border" />
              {overlays.map(switchRow)}
            </>
          )}
        </div>
      )}
      {layersOpen && !compact && mobile && (
        <ActionSheet
          label={openMenu === "modes" ? "Visninger" : "Kartlag"}
          title={openMenu === "modes" ? "Visninger" : "Kartlag"}
          actions={openMenu === "modes" ? modeActions : layerActions}
          onClose={() => setLayersOpen(false)}
        />
      )}
      <div className={mapControls} data-map-control-box="">
        {modes.length > 0 && !compact && (
          <>
            <button
              ref={modeButton}
              type="button"
              // As Kartlag: the menu opening is the response; the reach
              // takes in the hairline below.
              className={cx(
                mapControlButton,
                "after:-bottom-[7px]",
                !mobile && "aria-expanded:bg-surface-muted",
              )}
              aria-label="Visninger"
              aria-haspopup={mobile ? "dialog" : undefined}
              aria-expanded={openMenu === "modes"}
              aria-controls={openMenu === "modes" && !mobile ? "map-layer-options" : undefined}
              data-tooltip="Visninger"
              data-press=""
              onClick={() => setOpenMenu(openMenu === "modes" ? null : "modes")}
            >
              <Telescope size={20} aria-hidden="true" />
              {modes.some((mode) => mode.on) && (
                <span
                  className="absolute top-1 right-1 size-2.5 rounded-full border-2 border-surface bg-accent"
                  data-mode-on=""
                  aria-hidden="true"
                />
              )}
            </button>
            <hr className={mapControlDivider} />
          </>
        )}
        <button
          ref={layerButton}
          type="button"
          hidden={compact}
          // No press effect: the menu opening is the response. The reach
          // takes in the hairline below.
          className={cx(
            mapControlButton,
            "after:-bottom-[7px]",
            // Phones show no open state, the sheet covering the button.
            !mobile && "aria-expanded:bg-surface-muted",
          )}
          aria-label="Kartlag"
          aria-haspopup={mobile ? "dialog" : undefined}
          aria-expanded={openMenu === "layers"}
          aria-controls={openMenu === "layers" && !mobile ? "map-layer-options" : undefined}
          data-tooltip="Kartlag"
          // Opens and closes as the mouse goes down, as the other dropdowns.
          data-press=""
          onClick={() => setOpenMenu(openMenu === "layers" ? null : "layers")}
        >
          <Layers size={20} aria-hidden="true" />
          {overlays.some((overlay) => overlay.on && !overlay.quiet) && (
            <span
              className="absolute top-1 right-1 size-2.5 rounded-full border-2 border-surface bg-accent"
              data-overlay-on=""
              aria-hidden="true"
            />
          )}
        </button>
        {/* Touch zooms with two fingers: there, only Kartlag shows. */}
        {!compact && <hr className={cx(mapControlDivider, "pointer-coarse:hidden")} />}
        <button
          type="button"
          // Under the hairline, its reach takes in the gap above.
          className={cx(mapControlButton, !compact && "after:-top-1.5 pointer-coarse:hidden")}
          aria-label="Zoom inn"
          data-tooltip="Zoom inn"
          onClick={() => {
            handlers.current.onUserMove?.();
            mapRef.current?.zoomIn({ duration: 250 });
          }}
        >
          <Plus size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={cx(mapControlButton, !compact && "pointer-coarse:hidden")}
          aria-label="Zoom ut"
          data-tooltip="Zoom ut"
          onClick={() => {
            handlers.current.onUserMove?.();
            mapRef.current?.zoomOut({ duration: 250 });
          }}
        >
          <Minus size={20} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
  const attribution = (layer === "osm" ? osmAttribution : mapAttribution) + (transitOn ? ` · ${enturCredit}` : "");
  // Opposite the controls, just above the drawer: in line with them at the
  // side, 8px clear of the drawer.
  const credits = (
    <div
      className="absolute bottom-0 left-1 z-600"
      data-map-credits=""
      // On a drawer, a press here is not a swipe of it.
      data-base-ui-swipe-ignore=""
    >
      {/* Its 40px reaches 44px. */}
      <button
        type="button"
        className="relative grid size-10 place-items-center text-muted after:absolute after:-inset-0.5 hover:text-ink"
        aria-label="Kartkilder"
        data-tooltip="Kartkilder"
        aria-expanded={creditsOpen}
        aria-controls={creditsOpen ? "map-credits" : undefined}
        onClick={() => setCreditsOpen(!creditsOpen)}
      >
        <span className="grid size-6 place-items-center rounded-full bg-surface/80">
          <Info size={16} aria-hidden="true" />
        </span>
      </button>
      {creditsOpen && (
        <p
          id="map-credits"
          // Short of the controls; narrow phones wrap it.
          className="absolute top-1/2 left-full -translate-y-1/2 rounded-sm bg-surface/80 px-1.5 py-0.5 text-[9px] leading-tight w-max max-w-[calc(100vw-7.5rem)] text-muted [&_a]:text-muted"
          dangerouslySetInnerHTML={{ __html: attribution }}
        />
      )}
    </div>
  );
  return (
    <div
      // The map's own layers stay inside, below the page's own layers.
      className="relative isolate h-full w-full overflow-clip bg-surface-muted"
      data-project-map=""
      data-selection={selecting ? "" : undefined}
      data-osm-selection={osmSelecting ? "" : undefined}
      data-transit={transitOn ? "" : undefined}
      data-draw-picked-points={draw && pickedPoints.length ? "" : undefined}
      data-drawing={draw ? "true" : undefined}
      data-map-style={layer}
      data-credits={docked ? "docked" : undefined}
      data-base-tone={darkBase ? "dark" : "light"}
    >
      <div
        ref={container}
        className={cx("absolute inset-0 h-full w-full font-sans", draw && "is-drawing")}
        role="region"
        aria-label={draw ? "Tegn prosjektområdet på kartet" : "Prosjektkart"}
        // Once the map is up and takes input; for tests.
        data-map-view={styled ? "" : undefined}
      />
      {!docked && (
        <p className="map-attribution" data-map-attribution="" dangerouslySetInnerHTML={{ __html: attribution }} />
      )}
      {scale && !frame && (
        <div className="map-scale" data-map-scale="" style={{ width: scale.width }} aria-hidden="true">
          {scale.label}
        </div>
      )}
      {legend && !compact && !draw && (
        <MapLegend offset={legendOffset} uncertain={legendUncertain} speeds={legendSpeeds} tone={baseTone} />
      )}
      {controlsContainer === undefined
        ? !hideControls && controls
        : controlsContainer &&
          createPortal(
            <>
              {controls}
              {credits}
            </>,
            controlsContainer,
          )}
      {mapMessage && (
        <div
          className="absolute top-18.75 left-1/2 z-650 flex w-max max-w-[85%] -translate-x-1/2 items-center gap-2.5 rounded-md border border-border bg-surface px-3.5 py-3 text-xs shadow-popover max-sm:top-16 max-sm:max-w-[calc(100%-28px)]"
          role="status"
        >
          {mapMessage}
          <button
            type="button"
            className={cx(iconButton, "-my-2 -mr-2")}
            aria-label="Lukk kartmelding"
            data-tooltip="Lukk kartmelding"
            onClick={() => setMapMessage("")}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      {vehiclesLoading && !mapMessage && (
        <div
          className="pointer-events-none absolute top-18.75 left-1/2 z-650 flex -translate-x-1/2 animate-backdrop-in items-center gap-2 rounded-full border border-border bg-surface py-1.5 pr-3 pl-2.5 text-xs text-muted shadow-popover max-sm:top-16"
          role="status"
          data-vehicles-loading=""
        >
          <LoaderCircle className="animate-spin" size={14} aria-hidden="true" />
          Henter kjøretøy …
        </div>
      )}
      {!styled && (
        <div
          // The map moves under it already: a drag isn't lost on it.
          className="pointer-events-none absolute inset-0 z-700 flex flex-col items-center justify-center gap-3.75 bg-surface-muted text-xs text-ink"
          role="status"
          aria-live="polite"
        >
          <Building2
            className="animate-pulse motion-reduce:animate-none"
            size={24}
            aria-hidden="true"
          />
          <span>Laster kartet …</span>
        </div>
      )}
    </div>
  );
}
