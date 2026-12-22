"use client";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import maplibregl from "maplibre-gl";
import "./map-groups.css";
import "./project-map.css";
import { useTheme } from "./theme-toggle";
import { Building2, LoaderCircle, X } from "lucide-react";
import MapBlocked from "./map-blocked";
import {
  cities,
  type ListProject,
  norwayBounds,
  type Point,
  type ViewBounds,
} from "../lib/data";
import { type MapView, storedMapView, storeMapView } from "../lib/explore-state";
import { cx } from "../lib/cn";
import { flightEnded, flightStarted } from "../lib/map-flight";
import { extentPoints, placeExtent } from "../lib/places";
import { mobileQuery, reducedMotion } from "../lib/media";
import { endStill, stillGroupsLive, stillOn, stillView } from "../lib/map-still";
import { iconButton } from "../lib/ui";
import { MapControls, MapCredits } from "./map-controls";
import { rootState } from "./root-state";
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
  emptyProjectData,
  maplibreProjectSink,
  projectLayers,
  projectSources,
  selectingState,
} from "./map-projects";
import { maplibreSurface } from "./maplibre-surface";
import {
  boundsZoom,
  boxOf,
  framing,
  scaleBar,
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
import type { DrawingProps, MapContextMenuAt, MapEngine, MapOverlay, MapViewChange, OsmLayer } from "./map-api";
import { type OsmCandidates, osmCandidates, osmFeatures, osmLayers, osmSelectingState, osmSource } from "./map-osm";
import { createProjectLayer, type ProjectLayer, quietFocus } from "./map-project-layer";
import { type DrawingEditor, drawingEditor, followSnapLines, loadedSnapKit, loadSnapKit, type PointPick } from "./map-editor";
import {
  type TransitKit,
  type TransitLayer,
  type TransitPointer,
  useTransitKit,
  useTransitLayer,
} from "./map-transit";

export type { OsmLine } from "./map-osm";
export type { MapApi, MapContextMenuAt, MapEngine, MapOverlay, MapViewChange, OsmLayer } from "./map-api";
export type { TransitCover, TransitLayer, TransitPick, TransitSection, TransitStation } from "./map-transit";
export type { PointPick } from "./map-editor";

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
/** What the map frames as it opens on Norway, in world pixels at zoom 0. */
const norwayBox = boxOf(norwayBounds);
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

type Props = DrawingProps & {
  projects?: ListProject[];
  /**
   * Explorer: where to open; otherwise the last view here, or all of Norway.
   * Drawing maps: where to open in place of the place's preset view.
   */
  initialView?: MapView | null;
  onViewChange?: (view: MapViewChange) => void;
  onReady?: (api: MapEngine) => void;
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
  /** Small inline map: no layer menu. */
  compact?: boolean;
  /** A preview framed on its projects; the explorer's view is left alone. */
  frame?: boolean;
  /** A preview framed on these points (a place, say) instead of its projects. */
  framePoints?: Point[];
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
  /** The transit layer is on: the legend gives its lines' look, by what runs on them or by their speed limits. */
  legendTransit?: "lines" | "speeds";
  /**
   * The base map, where the explorer's map shell chooses it from controls of
   * its own (map-shell.tsx); else the map's own Kartlag does.
   */
  layer?: MapLayer;
  /** The base map has drawn all the view needs and the map is still. */
  onIdle?: () => void;
  /** The map can't be made here: the browser has no WebGL to give. */
  onBlocked?: () => void;
  /**
   * Where it opens, asked as it's made: the view of the map it takes over
   * from (map-shell.tsx); null for `initialView`.
   */
  openAt?: () => MapView | null;
  /**
   * In the map shell (map-shell.tsx), which shows the
   * controls, the docked credits and the legend over either engine: none of
   * them here.
   */
  bare?: boolean;
  /**
   * Coming up under the map's own renderer, to take over from it: its root
   * isn't yet the explorer's map (`data-project-map`) for what finds it.
   */
  standby?: boolean;
};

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
  legendTransit,
  onContextMenu,
  layer: layerProp,
  onIdle,
  onBlocked,
  openAt,
  bare = false,
  standby = false,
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
    onReady?: (api: MapEngine) => void;
    onGestureStart?: () => void;
    onUserMove?: () => void;
    bottomInset?: () => number;
    leftInset?: () => number;
    onContextMenu?: (at: MapContextMenuAt) => void;
    onIdle?: () => void;
    onBlocked?: () => void;
    openAt?: () => MapView | null;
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
  // What the root says of the map, only while it's the map in use.
  const states = useRef(rootState());
  useLayoutEffect(() => {
    states.current.standby(standby);
  }, [standby]);
  // What draws the projects, holding their sources' data for a style set afresh.
  const projectSink = useRef<ReturnType<typeof maplibreProjectSink> | null>(null);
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
  // WebGL won't start here at all: said, with the list still at hand.
  const [blocked, setBlocked] = useState(false);
  // Counts styles set afresh, so what's added to the map follows each.
  const [styleCount, setStyleCount] = useState(0);
  const [ownLayer, setLayer] = useState<MapLayer>(draw ? "osm" : "standard");
  // The layer the explorer's shell chose, where it chooses (map-shell.tsx).
  const layer = layerProp ?? ownLayer;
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
      onIdle,
      onBlocked,
      openAt,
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
    onIdle,
    onBlocked,
    openAt,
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
    speeds: transitSpeeds,
    selecting: false,
    osmSelecting: false,
  });
  /** The whole style: the base map, the transit layer, the candidates, the projects. */
  const compose = (): maplibregl.StyleSpecification => {
    const { layer, tone, transit, speeds, selecting, osmSelecting } = styleInputs.current;
    const base = baseJson.current;
    let style = !base ? blankStyle : layer === "standard" ? localize(base, tone, namedCities(marksRef.current)) : base;
    const kit = kitRef.current;
    if (transit && kit) {
      style = kit.withTransit(style, tone, transitQuiet.current, speeds);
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
          const { shapes, dots } = projectSink.current?.data ?? emptyProjectData();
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
      const start = handlers.current.openAt?.() ?? startView.current ?? storedMapView();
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
    if (!map) {
      endStill(false, true);
      setBlocked(true);
      handlers.current.onBlocked?.();
      return;
    }
    maplibreSurface(map, () => ({ left: handlers.current.leftInset?.() ?? 0, bottom: handlers.current.bottomInset?.() ?? 0 }));
    // Finn's wheel: a notch zooms half a level, and the map rests on its
    // zoom steps (zoomSnap). A trackpad zooms freely, as a pinch does, and
    // settles on the nearest step after (below).
    map.scrollZoom.setWheelZoomRate(1 / 100);
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();
    const canvas = map.getCanvas();
    // What the map's still waits on (map-still.css).
    canvas.setAttribute("data-map-canvas", "");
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
    // The still under the map (lib/map-still.ts) shows the view the map
    // opens on until the map has drawn it (below): a map that opens on
    // another, or moves off it, ends it at once.
    let stillMoved: (() => void) | null = null;
    if (stillOn()) {
      const offset = element.getBoundingClientRect();
      const [lat, lng] = pointOf([(norwayBox[0] + norwayBox[2]) / 2, (norwayBox[1] + norwayBox[3]) / 2]);
      const onStill = () => {
        const still = stillView();
        if (!still || Math.abs(zoomOf(map) - still.zoom) > 1e-6) return false;
        const at = map.project([lng, lat]);
        return Math.hypot(at.x + offset.left - still.x, at.y + offset.top - still.y) < 0.5;
      };
      if (draw || preview || !onStill()) endStill(false, true);
      else {
        stillMoved = () => {
          if (onStill()) return;
          endStill(false, true);
          if (stillMoved) map.off("move", stillMoved);
          stillMoved = null;
        };
        map.on("move", stillMoved);
      }
    }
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
      if (handlers.current.draw) return editor.current?.click([event.point.x, event.point.y], event.originalEvent.altKey);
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
      const next = scaleBar(viewOf(map), 80);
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
      if (stillMoved) map.off("move", stillMoved);
      endStill(false, true);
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
    states.current.attach(root);
    const idle = (value: boolean) => states.current.set("data-basemap", value ? "idle" : "loading");
    styleInputs.current.layer = layer;
    if (!basemapEnabled()) {
      idle(true);
      endStill(false, true);
      // Drawn whenever the map is still: there's nothing else to wait for.
      const still = () => handlers.current.onIdle?.();
      map.on("idle", still);
      if (map.loaded() && !map.isMoving()) queueMicrotask(still);
      return () => {
        map.off("idle", still);
      };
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
      if (!received) return;
      idle(true);
      // The view drawn in full: the map fades in over its still.
      endStill(true, reducedMotion());
      handlers.current.onIdle?.();
    };
    const error = () => {
      if (++failures <= 4) return;
      setMapMessage("Kartet kunne ikke lastes. Prøv et annet kartlag.");
      endStill(false, true);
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
        states.current.attach(root);
        states.current.set("data-transit-network", "loaded");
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
      speeds: transitSpeeds,
    });
    const map = mapRef.current;
    if (!styled || !map) return;
    if (!transitOn) states.current.set("data-transit-network", null);
    // The theme sets the focus ring's colour.
    const signature = [baseTone, theme, withTransit, transitSpeeds].join();
    const first = !composed.current;
    if (signature === composed.current) return;
    composed.current = signature;
    if (!first) restyle.current();
  }, [styled, baseTone, theme, transitOn, transitSpeeds, kit]);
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
    const start = preview ? null : (handlers.current.openAt?.() ?? startView.current ?? storedMapView());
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
    const fly = (center: Point, zoom: number) => {
      map.flyTo({ center: [center[1], center[0]], zoom: glZoom(zoom), duration: flight, curve: 1.42, easing: easeOut });
      flightStarted(flight);
    };
    // A change of zoom flies; at the same zoom it pans in step with a
    // drawer sliding.
    const moveTo = (target: Point, zoom: number) => {
      if (reducedMotion()) jump(target, zoom);
      else if (zoom !== zoomOf(map)) fly(target, zoom);
      else {
        map.easeTo({ center: [target[1], target[0]], duration: 450, easing: panEase });
        flightStarted(450);
      }
    };
    map.on("moveend", flightEnded);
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
      zoomIn: () => map.zoomIn({ duration: 250 }),
      zoomOut: () => map.zoomOut({ duration: 250 }),
      view() {
        const center = map.getCenter();
        return { center: [center.lat, center.lng], zoom: zoomOf(map) };
      },
      moving: () => map.isMoving(),
      jumpTo: (view) => jump(view.center, view.zoom),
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
      map.off("moveend", flightEnded);
    };
  }, [ready, draw, preview]);

  // The projects, drawn once the style is in; under the map's own
  // renderer, once this map takes over from it, so their groups and
  // stand-ins are never on the page twice.
  useEffect(() => {
    const map = mapRef.current;
    if (!styled || !map || standby) return;
    const sink = maplibreProjectSink(map);
    const made = createProjectLayer(maplibreSurface(map), sink, {
      selected: selectedRef.current,
      group: groupRef.current,
      highlighted: highlightedRef.current,
      onSelect: (id) => handlers.current.onSelect(id),
      onMarks: (marks) => {
        marksRef.current = marks;
        labelMarks.current?.();
        // Its groups are up: the still's give way.
        stillGroupsLive();
      },
    });
    projectLayer.current = made;
    projectSink.current = sink;
    made.setProjects(projectsRef.current);
    return () => {
      projectLayer.current = null;
      made.destroy();
      projectSink.current = null;
    };
  }, [styled, draw, standby]);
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
    // Their stand-ins and pointer only on the map in use (map-shell.tsx).
    if (!lines.length || standby) return;
    const made = osmCandidates(maplibreSurface(map), lines, {
      state: (id, state) => map.setFeatureState({ source: osmSource, id }, state),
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
  }, [styled, draw, osmLines, standby]);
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
    if (!ready || !map || !draw || standby || !snap || !snapKit) return;
    return followSnapLines(maplibreSurface(map), snapKit, geometryType === "area", (status) => snapStatus.current?.(status));
  }, [ready, draw, standby, snap, snapKit, geometryType]);
  // The drawing's editor, made afresh for every change to the drawing; only
  // on the map in use (map-shell.tsx).
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !draw || standby) return;
    const made = drawingEditor(maplibreSurface(map), {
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
  }, [points, ready, draw, standby, geometryType, extendFrom, snap]);
  // Picked points stand out; their handles stay as they are.
  useEffect(() => {
    if (ready && draw) editor.current?.pick(pickedPoints);
  }, [pickedPoints, points, ready, draw, standby, geometryType, extendFrom, snap]);
  const controls = (
    <MapControls
      layer={layer}
      onLayer={setLayer}
      overlays={overlays}
      modes={modes}
      compact={compact}
      draw={draw}
      onZoomIn={() => {
        handlers.current.onUserMove?.();
        mapRef.current?.zoomIn({ duration: 250 });
      }}
      onZoomOut={() => {
        handlers.current.onUserMove?.();
        mapRef.current?.zoomOut({ duration: 250 });
      }}
    />
  );
  const attribution = (layer === "osm" ? osmAttribution : mapAttribution) + (transitOn ? ` · ${enturCredit}` : "");
  const credits = <MapCredits attribution={attribution} open={creditsOpen} onOpen={setCreditsOpen} />;
  return (
    <div
      // The map's own layers stay inside, below the page's own layers.
      className="relative isolate h-full w-full overflow-clip bg-surface-muted"
      data-project-map={standby ? undefined : ""}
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
        data-map-view={styled && !standby ? "" : undefined}
      />
      {!docked && (
        <p className="map-attribution" data-map-attribution={standby ? undefined : ""} dangerouslySetInnerHTML={{ __html: attribution }} />
      )}
      {scale && !frame && (
        <div className="map-scale" data-map-scale={standby ? undefined : ""} style={{ width: scale.width }} aria-hidden="true">
          {scale.label}
        </div>
      )}
      {legend && !compact && !draw && !bare && (
        <MapLegend offset={legendOffset} uncertain={legendUncertain} transit={legendTransit} tone={baseTone} />
      )}
      {bare
        ? null
        : controlsContainer === undefined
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
      {blocked && (
        <MapBlocked docked={controlsContainer !== undefined} />
      )}
      {!styled && !blocked && (
        <div
          // The map moves under it already: a drag isn't lost on it.
          className="pointer-events-none absolute inset-0 z-700 flex flex-col items-center justify-center gap-3.75 bg-surface-muted text-xs text-ink"
          role="status"
          aria-live="polite"
          // Not over the map's still (map-still.css).
          data-map-loading=""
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
