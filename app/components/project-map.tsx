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
  cities,
  type ListProject,
  norwayBounds,
  type Point,
  type ViewBounds,
} from "../lib/data";
import { type MapView, storedMapView, storeMapView } from "../lib/explore-state";
import type { SnapStatus } from "../lib/osm-snap-source";
import { cx } from "../lib/cn";
import { extentPoints, placeExtent } from "../lib/places";
import { mobileQuery, reducedMotion, useMediaQuery } from "../lib/media";
import ActionSheet, { SwitchTrack, type SheetAction } from "./action-sheet";
import { Radio } from "./choice-mark";
import { useDropdownShield } from "./dropdown-shield";
import { iconButton, mapControlButton, mapControlDivider, mapControls } from "../lib/ui";
import { addRoadSign, placeRoadSigns, roadSignSource } from "./road-style";
import { warmMapPrograms } from "./map-warmup";
import { reportError } from "../lib/page-errors";
import {
  addBaseImage,
  type BaseTone,
  basemapEnabled,
  baseStyleNow,
  cityLabelFilters,
  enturCredit,
  localize,
  mapAttribution,
  type MapLayer,
  osmAttribution,
  projectMarks,
  type ProjectMarks,
  readBaseStyle,
  transformBasemapRequest,
  withoutCities,
} from "./map-style";
import MapLegend from "./map-legend";
import {
  emptyCollection,
  projectLayers,
  projectSources,
  selectingState,
} from "./map-projects";
import {
  boundsZoom,
  boxOf,
  framing,
  glZoom,
  limitsOf,
  mapMaxZoom,
  pointOf,
  viewOf,
  watchRemoval,
  worldAt,
  worldOf,
  type XY,
  zoomOf,
} from "./map-view";
import { type OsmCandidates, osmCandidates, osmFeatures, osmLayers, type OsmLine, osmSelectingState, osmSource } from "./map-osm";
import { createProjectLayer, emptyProjectData, type ProjectLayer, quietFocus } from "./map-project-layer";
import { type DrawingEditor, drawingEditor, followSnapLines, loadedSnapKit, loadSnapKit, type PointPick } from "./map-editor";
import {
  type TransitKit,
  type TransitLayer,
  type TransitPointer,
  useTransitKit,
  useTransitLayer,
} from "./map-transit";


export type { OsmLine } from "./map-osm";
/**
 * OpenStreetMap candidates, for moderators: drawn beneath the projects, so
 * a project over one still takes the click.
 */
export type OsmLayer = {
  lines: OsmLine[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
};
export type { TransitCover, TransitLayer, TransitPick, TransitSection, TransitStation } from "./map-transit";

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
/** A right click on the map: the point under it at the map's zoom, and where on screen. */
export type { PointPick } from "./map-editor";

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

/** The cities named on groups, in order, whose own labels the overview leaves out. */
const namedCities = (marks: ProjectMarks) => [...(marks.cities ?? [])].sort();

/** The halo round shapes and dots, in the base map's tone (see project-map.css). */
const haloOf = (tone: BaseTone) => (tone === "dark" ? "rgb(12,12,12)" : "#ffffff");

// ---------------------------------------------------------------------------
// The style the map is drawn with.

// MapLibre's workers start as its code comes in, while the page renders,
// rather than once the map is made, which holds up the projects' first draw.
if (typeof window !== "undefined") maplibregl.prewarm();

/**
 * The map, or null where WebGL won't start (MapLibre throws): a phone short
 * of GPU memory, or one whose GPU process just restarted. Thrown from the
 * effect that makes it, it took the whole page with it; without the map,
 * the list and the rest still work.
 */
function startMap(make: () => maplibregl.Map) {
  try {
    return make();
  } catch (error) {
    console.error(error);
    reportError("map", error);
    return null;
  }
}

/** No base map (Playwright runs, see basemapEnabled): the page shows through. */
const blankStyle: maplibregl.StyleSpecification = { version: 8, sources: {}, layers: [] };

/** Leaves at full speed and settles gently, sharper than MapLibre's own curve. */
/**
 * The room over Norway as the map frames it: on phones, clear of the
 * search's bar over the map's top (8px down, 44px tall), as `fit` keeps.
 */
const norwayTop = () => (window.matchMedia(mobileQuery).matches ? 64 : 16);
const easeOut = (t: number) => 1 - (1 - t) ** 4;
/** A pan in step with a drawer sliding (450ms, easing out). */
const panEase = (t: number) => 1 - (1 - t) ** 5;
/** Resolves once the next frame has been painted. */
const afterPaint = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve)));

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
  /** How far the legend steps in, past what lies over the map's corner. */
  legendOffset?: { top?: number | string; left?: number | string };
  /** Tidsreise is on: the legend explains faint, uncertain projects. */
  legendUncertain?: boolean;
  /** The transit layer's speed view is on: the legend gives its colours. */
  legendSpeeds?: boolean;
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
  legend = false,
  legendOffset,
  legendUncertain = false,
  legendSpeeds = false,
  onContextMenu,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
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
  // What's drawn on the map once its style is in, each made by one effect
  // and null while it isn't there. Topmost first, they answer the pointer:
  // the projects, then the OSM candidates; what lies under neither is the
  // transit layer's. A drawing map's editor takes its presses.
  const projectLayer = useRef<ProjectLayer | null>(null);
  const osmLayer = useRef<OsmCandidates | null>(null);
  const editor = useRef<DrawingEditor | null>(null);
  const transitPointer = useRef<TransitPointer | null>(null);
  // The projects' dots and groups as last placed, for the base map's labels
  // to keep clear of (see projectMarks), and what sets them on the map.
  const marksRef = useRef<ProjectMarks>({ type: "FeatureCollection", features: [], cities: [] });
  const labelMarks = useRef<(() => void) | null>(null);
  // The candidates' data, as last given to the map: the style carries it,
  // as it does the projects', so a style set afresh draws them still.
  const osmData = useRef(emptyCollection());
  // Sets the style afresh from what's on now; set once the map is made.
  const restyle = useRef(() => {});
  // The base style as last read, before it's made ours, and its layer;
  // null without one.
  const baseJson = useRef<maplibregl.StyleSpecification | null>(null);
  const baseLayer = useRef<MapLayer | null>(null);
  // Drawing maps and previews have no transit layer.
  const transitOn = Boolean(transit) && !draw && !compact && !frame;
  const transitNetwork = transit?.network ?? true;
  const transitSpeeds = transit?.speeds ?? false;
  // Its code, once it's first turned on.
  const kitRef = useRef<TransitKit | null>(null);
  const kit = useTransitKit(transitOn, kitRef);
  const osmSelect = useRef(osm?.onSelect);
  const osmSelected = useRef(osm?.selectedId ?? null);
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
    let style = base ? localize(base, layer === "standard", tone, namedCities(marksRef.current)) : blankStyle;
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
    // The candidates' source and layers only while there are any (their mode).
    const candidates = osmData.current.features.length > 0;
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
        ...(candidates && { [osmSource]: { type: "geojson", data: osmData.current, promoteId: "id" } }),
        ...(() => {
          const { shapes, dots } = projectLayer.current?.data ?? emptyProjectData();
          return projectSources(shapes, dots);
        })(),
      },
      layers: [...style.layers, ...(candidates ? osmLayers(halo) : []), ...projectLayers({ halo, accent })],
    };
  };

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    // The region around it carries the map's name; the canvas says what its keys do.
    const label = "Flytt kartet med piltastene, zoom med + og −";
    // Where it opens, as the effects below frame it once it's made: the
    // explorer's last view or all of Norway, or a preview's projects.
    // Drawing maps frame theirs below.
    const opening = ((): MapView | null => {
      const size = { width: element.clientWidth, height: element.clientHeight };
      if (draw || !size.width || !size.height) return null;
      const limits = { min: 3, max: 19, snap: 0.5 };
      if (preview) {
        const shown = framed.current ?? projectsRef.current.flatMap((project) => project.geometry);
        return shown.length
          ? framing(size, boxOf(shown), { topLeft: [32, 32], bottomRight: [32, 32], maxZoom: 15 }, limits)
          : null;
      }
      const start = startView.current ?? storedMapView();
      if (start) return start;
      const left = handlers.current.leftInset?.() ?? 0;
      const bottom = handlers.current.bottomInset?.() ?? 0;
      return framing(size, boxOf(norwayBounds), { topLeft: [16 + left, norwayTop()], bottomRight: [16, 16 + bottom] }, limits);
    })();
    // Made there with its base map when its style is at hand, as the
    // overview's always is: its tiles are asked for at once, and the style
    // isn't set a second time as the map comes up. Elsewhere, the base map
    // comes once the map has moved to where it opens.
    const startLayer = styleInputs.current.layer;
    const startBase = opening && basemapEnabled() ? baseStyleNow(startLayer) : null;
    baseJson.current = startBase;
    baseLayer.current = startBase && startLayer;
    const startCenter = opening?.center ?? cities.Oslo.center;
    const map = startMap(() => new maplibregl.Map({
      container: element,
      style: compose(),
      // The style is ours, made by code: checked while developing, not on
      // every visit, where checking all of it held up the map's first frame.
      validateStyle: import.meta.env.DEV,
      // The tiles of Norway's whole views come from this site (map-style.ts).
      transformRequest: transformBasemapRequest,
      center: [startCenter[1], startCenter[0]],
      zoom: glZoom(opening?.zoom ?? 13),
      minZoom: glZoom(draw ? 4 : 3),
      maxZoom: glZoom(mapMaxZoom),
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
    }));
    if (!map) return;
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
    // The programs the map will draw with, compiled while the page is idle
    // rather than in the frame a zoom or a project first needs them.
    const stopWarming = preview ? undefined : warmMapPrograms(map);
    // Specs read what the map draws off the map itself (tests/support.ts),
    // only in a browser run by automation.
    if (navigator.webdriver) Object.assign(element, { mapForTests: map });
    // Before the style is in, MapLibre throws: set once it loads.
    restyle.current = () => {
      if (!map.style) return;
      map.setStyle(compose(), { diff: true, validate: import.meta.env.DEV });
    };
    // Its sources are there once the style is read, before anything has
    // drawn: the projects go in then, so the first frame draws them.
    map.once("style.load", () => setStyled(true));
    map.on("styleimagemissing", ({ id }: { id: string }) => {
      if (!addBaseImage(map, id) && !kitRef.current?.addTransitImage(map, id)) addRoadSign(map, id);
    });
    // A style built afresh (rather than changed in place) starts with
    // nothing added and no feature state. MapLibre says "style.load" after
    // every change in place too; only a new style object is a new build.
    let built: unknown = null;
    map.on("style.load", () => {
      if (map.style === built) return;
      built = map.style;
      setStyleCount((count) => count + 1);
      projectLayer.current?.restate();
      osmLayer.current?.restate();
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
      const projects = projectLayer.current?.pointer;
      const candidates = osmLayer.current?.pointer;
      const hit = point && projects ? projects.at(point) : null;
      const line = point && !hit && candidates ? candidates.at(point) : null;
      projects?.hover(hit, point);
      candidates?.hover(line, point);
      transitPointer.current?.hover(point && !hit && !line ? point : null);
      element.classList.toggle("is-over-project", Boolean(hit || line));
    };
    const move = (event: maplibregl.MapMouseEvent) => {
      // A move with no button held is after the drag, even when MapLibre
      // ends the drag on a frame still to come (a busy page's): taken.
      if (dragging && event.originalEvent.buttons) return;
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
      projectLayer.current?.pointer.hover(null, null);
      osmLayer.current?.pointer.hover(null, null);
      transitPointer.current?.hover(null);
    });
    map.on("dragend", () => {
      dragging = false;
    });
    // A press: on a project, it takes focus at once, as a focusable shape
    // would, so focus comes back to it once the project closes.
    map.on("mousedown", (event) => {
      if (event.originalEvent.target !== canvas || event.originalEvent.button !== 0) return;
      const layer = projectLayer.current;
      const hit = layer?.pointer.at([event.point.x, event.point.y]);
      if (!layer || !hit) return;
      const button = layer.standInOf(hit);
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
      if (handlers.current.draw) return editor.current?.click(event);
      const point: XY = [event.point.x, event.point.y];
      const projects = projectLayer.current?.pointer;
      const hit = projects?.at(point);
      if (hit) {
        projects?.press(hit);
        transitPointer.current?.pressedOther();
        return;
      }
      const candidates = osmLayer.current?.pointer;
      const line = candidates?.at(point);
      if (line) {
        candidates?.press(line);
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
      if (preview) return;
      const next = scaleOf(map, 80);
      // Unchanged after a pan, as it mostly is: nothing to draw again.
      setScale((now) => (now?.width === next.width && now.label === next.label ? now : next));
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
      stopWarming?.();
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
    // Idle only counts once this base map's style is in: at once if the
    // map was made with it.
    let received = baseLayer.current === layer && Boolean(baseJson.current);
    if (!received)
      void Promise.all([readBaseStyle(layer), afterPaint()]).then(
        ([style]) => {
          if (removed) return;
          baseJson.current = style;
          baseLayer.current = layer;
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
    // The marks as last given to their source, and that source: one set
    // afresh (a style built anew, the overview chosen again) starts with
    // the marks the style carried, or none.
    let marksPushed: ProjectMarks | null = null;
    let pushedTo: maplibregl.Source | undefined;
    const push = () => {
      const source = map.getSource<maplibregl.GeoJSONSource>(projectMarks);
      if (!source) return;
      if (source !== pushedTo) {
        pushedTo = source;
        marksPushed = null;
      }
      const next = marksRef.current;
      if (marksPushed !== next) {
        // A source as it starts, with nothing to mark yet, is left so.
        if (marksPushed || next.features.length)
          source.setData({ type: "FeatureCollection", features: next.features });
        marksPushed = next;
      }
      // Refiltering lays the labels' tiles out again: only when it changes.
      // The overview's labels only: it's the map the groups are named on.
      // The style is made with them as they stand (compose), so this is
      // only for groups placed since.
      const names = namedCities(next);
      const overview = styleInputs.current.layer === "standard" ? baseJson.current : null;
      for (const [id, filter] of cityLabelFilters(overview)) {
        if (!map.getLayer(id)) continue;
        const wanted = withoutCities(filter, names);
        if (JSON.stringify(map.getFilter(id)) !== JSON.stringify(wanted))
          map.setFilter(id, wanted, { validate: import.meta.env.DEV });
      }
    };
    labelMarks.current = push;
    const restyled = push;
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
      labelMarks.current = null;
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
  useEffect(() => {
    transitQuiet.current = quietTransit;
    const map = mapRef.current;
    if (styled && map && transitOn && kit) kit.setTransitQuiet(map, quietTransit);
  }, [styled, transitOn, styleCount, kit, quietTransit]);
  const vehiclesLoading = useTransitLayer(mapRef, transitPointer, {
    styled,
    styleCount,
    kit,
    on: transitOn,
    transit,
    tone: () => styleInputs.current.tone,
    quiet: () => transitQuiet.current,
  });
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
        { topLeft: [16 + leftInset(), norwayTop()], bottomRight: [16, 16 + inset()] },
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
      // A preview (an embed) isn't where one left the map.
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
    // Where the reader is, once "Nær meg" has found it.
    let position: maplibregl.Marker | null = null;
    let highlightFrame = 0;
    let highlightTimer = 0;
    // When a highlight was last drawn: each is a whole frame of the map.
    let highlighted = -Infinity;
    const applyHighlight = () => {
      highlightFrame = 0;
      highlightTimer = 0;
      highlighted = performance.now();
      highlightedRef.current = wantedHighlight;
      projectLayer.current?.highlight(wantedHighlight);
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
      markPosition(point) {
        position?.remove();
        position = null;
        if (!point) return;
        const dot = document.createElement("div");
        dot.className =
          "pointer-events-none size-3.5 rounded-full border-2 border-surface bg-ink shadow-[0_0_0_7px_color-mix(in_srgb,var(--color-ink)_14%,transparent)]";
        dot.setAttribute("role", "img");
        dot.setAttribute("aria-label", "Din posisjon");
        dot.dataset.position = "";
        position = new maplibregl.Marker({ element: dot, anchor: "center" })
          .setLngLat([point[1], point[0]])
          .addTo(map);
      },
    });
    return () => {
      position?.remove();
      cancelAnimationFrame(highlightFrame);
      window.clearTimeout(highlightTimer);
      reportRef.current = () => {};
      map.off("moveend", report);
    };
  }, [ready, draw, preview]);

  // The projects, drawn once the style is in.
  useEffect(() => {
    const map = mapRef.current;
    if (!styled || !map) return;
    const made = createProjectLayer(map, {
      selected: selectedRef.current,
      group: groupRef.current,
      highlighted: highlightedRef.current,
      onSelect: (id) => handlers.current.onSelect(id),
      leftInset: () => handlers.current.leftInset?.() ?? 0,
      bottomInset: () => handlers.current.bottomInset?.() ?? 0,
      onMarks: (marks) => {
        marksRef.current = marks;
        labelMarks.current?.();
      },
    });
    projectLayer.current = made;
    made.setProjects(projectsRef.current);
    return () => {
      projectLayer.current = null;
      made.destroy();
    };
  }, [styled, draw]);
  useEffect(() => {
    projectLayer.current?.setProjects(projects);
  }, [projects]);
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
    selectedRef.current = selectedId;
    projectLayer.current?.select(selectedId);
  }, [selectedId]);
  const groupKey = selectedGroup.join(" ");
  useEffect(() => {
    groupRef.current = new Set(groupKey ? groupKey.split(" ") : []);
    projectLayer.current?.selectGroup(groupRef.current);
  }, [groupKey]);
  useEffect(() => {
    osmSelect.current = osm?.onSelect;
  });
  const osmLines = osm?.lines;
  useEffect(() => {
    const map = mapRef.current;
    if (!styled || !map) return;
    const lines = osmLines ?? [];
    osmData.current = osmFeatures(lines);
    const source = map.getSource<maplibregl.GeoJSONSource>(osmSource);
    // The style has the candidates' layers only while there are any.
    if (Boolean(source) !== osmData.current.features.length > 0) restyle.current();
    else source?.setData(osmData.current);
    if (!lines.length) return;
    const made = osmCandidates(map, lines, {
      draw,
      picked: () => handlers.current.picked,
      selected: () => osmSelected.current,
      // Drawing, a press makes the line the drawing.
      onSelect: (id) => osmSelect.current?.(id),
    });
    osmLayer.current = made;
    return () => {
      osmLayer.current = null;
      made.destroy();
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
    osmLayer.current?.select(previous, osmSelectedId);
  }, [osmSelectedId, osmSelecting, ready]);


  // Snapping loads its lines for the view as the map moves.
  const snapStatus = useRef(onSnapStatus);
  useEffect(() => {
    snapStatus.current = onSnapStatus;
  }, [onSnapStatus]);
  const [snapKit, setSnapKit] = useState(loadedSnapKit);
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
    return followSnapLines(map, snapKit, geometryType === "area", (status) => snapStatus.current?.(status));
  }, [ready, draw, snap, snapKit, geometryType]);
  // The drawing's editor, made afresh for every change to the drawing.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !draw) return;
    const made = drawingEditor(map, {
      points,
      area: geometryType === "area",
      extendFrom,
      snap,
      commit: (next, picked) => handlers.current.commit(next, picked),
      pick: (index, how) => handlers.current.pick?.(index, how),
      picked: () => handlers.current.picked,
      osmAt: (at) => osmLayer.current?.pointer.at(at) ?? null,
      onOsmSelect: (id) => osmSelect.current?.(id),
    });
    editor.current = made;
    return () => {
      editor.current = null;
      made.destroy();
    };
  }, [points, ready, draw, geometryType, extendFrom, snap]);
  // Picked points stand out; their handles stay as they are.
  useEffect(() => {
    if (ready && draw) editor.current?.pick(pickedPoints);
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
        ? controls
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
