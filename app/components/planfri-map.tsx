"use client";
/**
 * The map drawn by the map's own renderer (gl-map/): the baked overview
 * (scripts/bake.ts) and the street map, and over them the projects as
 * ProjectMap draws them: the same project layer (map-project-layer.ts) with
 * its groups, stand-ins, tooltips, hover and focus, its shapes and dots
 * drawn by the renderer (gl-projects.ts); OpenStreetMap's candidates under
 * them for moderators (map-osm.ts, gl-candidates.ts). A drawing map
 * (`draw`) has the drawing's editor instead (map-editor.ts). The map shell
 * (map-shell.tsx) shows the controls over it and hands over to MapLibre
 * (project-map.tsx) for what it doesn't draw yet.
 */
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import "./map-groups.css";
import "./project-map.css";
import { useTheme } from "./theme-toggle";
import { cities, type ListProject, norwayBounds, type Point, type ViewBounds } from "../lib/data";
import { extentPoints, placeExtent } from "../lib/places";
import { cx } from "../lib/cn";
import { flightEnded, flightStarted } from "../lib/map-flight";
import { type MapView, parseView, storedMapView, storeMapView } from "../lib/explore-state";
import { mobileQuery, reducedMotion } from "../lib/media";
import { endStill, stillFraming, stillGroupsLive, stillOn, stillView } from "../lib/map-still";
import { bakedBase, basemapEnabled, enturCredit, mapAttribution, osmAttribution } from "../lib/basemap";
import { forgoWorker, glWorkerChosen, maplibreBuild } from "../lib/renderer-choice";
import { boundsZoom, boxOf, framing, pointOf, scaleBar, worldOf, type XY } from "./map-view";
import { GlMap } from "./gl-map/gl-map";
import { warm } from "./gl-map/engine";
import type { Mark } from "./gl-map/label-layer";
import { createProjectLayer, type ProjectLayer, quietFocus } from "./map-project-layer";
import { type GlProjectSink, glProjectSink } from "./gl-projects";
import type { GlCandidates } from "./gl-candidates";
import type { OsmCandidates } from "./map-osm";
import type { DrawingEditor, SnapKit } from "./map-editor";
import { candidatesPart, editorPart, transitPart } from "./map-parts";
import { useLazyPart } from "./lazy-part";
import { type Ink, rgbaOf } from "./project-paint";
import { rootState } from "./root-state";
import type { DrawingProps, MapContextMenuAt, MapEngine, MapViewChange, OsmLayer } from "./map-api";
import type { TransitLayer } from "./map-transit";
import type { GlTransitPointer } from "./gl-transit-layer";
import type { MapLayer, ProjectMarks } from "./base-style";

type Props = DrawingProps & {
  projects?: ListProject[];
  initialView?: MapView | null;
  onViewChange?: (view: MapViewChange) => void;
  onReady?: (api: MapEngine) => void;
  onGestureStart?: () => void;
  onUserMove?: () => void;
  bottomInset?: () => number;
  leftInset?: () => number;
  selectedId?: string | null;
  selectedGroup?: string[];
  onSelect?: (id: string | null) => void;
  onContextMenu?: (at: MapContextMenuAt) => void;
  /** The credits ride with the controls on a drawer (the shell shows them there), else they're in the corner here. */
  docked?: boolean;
  /** The base map: the overview (vector) or OpenStreetMap's own (raster). */
  layer?: MapLayer;
  /** The transit layer is on, as its root says. */
  transit?: boolean;
  /** The transit layer, where this map draws it (map-shell.tsx: as it comes to, where asked for). */
  transitLayer?: TransitLayer;
  /** OpenStreetMap's candidates, for moderators, drawn under the projects. */
  osm?: OsmLayer;
  /** The base map has drawn all the view needs and the map is still. */
  onIdle?: () => void;
  /** The map can't draw: no baked base map served here, or no WebGL2. */
  onFail?: () => void;
  /**
   * The deepest zoom it draws the overview at, once it knows (past the baked
   * overview only where it has the street map's style).
   */
  onReach?: (zoom: number) => void;
  /** Going, MapLibre's map having taken over under it: its root is no longer the explorer's map for what finds it. */
  standby?: boolean;
  /** Where it opens, asked as it's made: the view of the map it takes over from (map-shell.tsx); null for `initialView`. */
  openAt?: () => MapView | null;
  /** A preview (an embed's, a suggestion's): framed on its projects, or `framePoints`, as it opens; its view isn't kept. */
  frame?: boolean;
  framePoints?: Point[];
};

/** The transit layer, where this map draws it (as it comes to: map-shell.tsx). */
const GlTransit = transitPart.component((part) => part.GlTransit);

const limits = { min: 3, max: 19, snap: 0.5 };
/** A drawing map's: whole steps, and not out past most of Norway. */
const drawLimits = { min: 4, max: 19, snap: 1 };
const norwayTop = () => (window.matchMedia(mobileQuery).matches ? 64 : 16);
const norwayBox = boxOf(norwayBounds);
const easeOut = (t: number) => 1 - (1 - t) ** 4;
/** A pan at the same zoom, in step with a drawer sliding. */
const panEase = (t: number) => 1 - (1 - t) ** 5;
const noProjects: ListProject[] = [];
const noIds: string[] = [];
const noSelect = () => {};
const noPoints: Point[] = [];
const noIndices: readonly number[] = [];

/**
 * Where a drawing map opens: framed on the drawing, or where it was asked
 * to (a spot right-clicked) while there's none; else on its place, by the
 * place's preset view or its extent; else on Norway.
 */
function drawingView(size: { width: number; height: number }, points: Point[], start: MapView | null, city: string | undefined): MapView {
  const frameOn = (shown: Point[], padding: number, maxZoom?: number) =>
    framing(size, boxOf(shown), { topLeft: [padding, padding], bottomRight: [padding, padding], maxZoom }, drawLimits);
  if (start && !points.length) return start;
  if (points.length) return frameOn(points, 40, 17);
  const place = city ? cities[city] : undefined;
  if (place) return { center: place.center, zoom: place.zoom };
  const extent = city ? placeExtent(city) : undefined;
  return frameOn(extent ? extentPoints(extent) : norwayBounds, 0);
}

/** OpenStreetMap's own map's tiles (map-style.ts's `osmStyle`). */
const osmTiles = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

/** Where the baked overview is served; the specs' builds draw no base map. */
const baseOf = () => (basemapEnabled() ? bakedBase : null);

/** The halo round shapes and dots in the base map's tone, and the keyboard's ring (see project-map.css). */
function inkOf(tone: "light" | "dark", element: Element | null): Ink {
  const accent = (element && getComputedStyle(element).getPropertyValue("--color-accent").trim()) || "#1f5a43";
  return { halo: tone === "dark" ? [12 / 255, 12 / 255, 12 / 255, 1] : [1, 1, 1, 1], accent: rgbaOf(accent) };
}

/**
 * The view the map will most likely open on: the address's (`?kart=`), the
 * last one left, or Norway framed as the still frames it (lib/map-still.ts).
 */
function likelyCamera() {
  const width = innerWidth;
  const height = innerHeight;
  const view = parseView(new URLSearchParams(location.search).get("kart")) ?? storedMapView();
  if (view) {
    const [x, y] = worldOf(view.center);
    return { x, y, zoom: view.zoom, width, height };
  }
  const phone = matchMedia(mobileQuery).matches;
  const panel = Math.round(Math.min(Math.max(width * 0.32, 452), 480));
  const { zoom, x, y } = stillFraming(norwayBox, width, height, phone, panel);
  const scale = 2 ** zoom;
  return {
    x: (norwayBox[0] + norwayBox[2]) / 2 + (width / 2 - x) / scale,
    y: (norwayBox[1] + norwayBox[3]) / 2 + (height / 2 - y) / scale,
    zoom,
    width,
    height,
  };
}

// As this code loads, while the page hydrates: the drawing starts on the
// view the map will most likely open on, its tiles fetched and decoded, so
// the map has them when it's made (gl-map/engine.ts). Not in a build
// drawing with MapLibre alone, which never makes it.
if (typeof window !== "undefined" && !maplibreBuild) {
  const theme = document.documentElement.getAttribute("data-theme");
  const dark = theme ? theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  try {
    warm({ base: baseOf(), tone: dark ? "dark" : "light", camera: likelyCamera(), worker: glWorkerChosen() });
  } catch {
    // The map, made later, finds out for itself and hands over (map-shell.tsx).
  }
}

/** The scale bar, following the view as it zooms: drawn by itself, so the map's own component isn't each frame. */
function ScaleBar({ map, standby }: { map: GlMap; standby: boolean }) {
  const [scale, setScale] = useState(() => scaleBar(map.surface.view(), 80));
  useEffect(() => {
    const measure = () => {
      // Not shown on phones (project-map.css).
      if (window.matchMedia(mobileQuery).matches) return;
      const next = scaleBar(map.surface.view(), 80);
      setScale((now) => (now.width === next.width && now.label === next.label ? now : next));
    };
    map.on("zoom", measure);
    map.on("moveend", measure);
    return () => {
      map.off("zoom", measure);
      map.off("moveend", measure);
    };
  }, [map]);
  return (
    <div className="map-scale" data-map-scale={standby ? undefined : ""} style={{ width: scale.width }} aria-hidden="true">
      {scale.label}
    </div>
  );
}

export default function PlanfriMap({
  projects = noProjects,
  initialView = null,
  onViewChange,
  onReady,
  onGestureStart,
  onUserMove,
  bottomInset,
  leftInset,
  selectedId = null,
  selectedGroup = noIds,
  onSelect = noSelect,
  onContextMenu,
  docked = false,
  layer = "standard",
  transit = false,
  transitLayer,
  osm,
  onIdle,
  onFail,
  onReach,
  standby = false,
  frame = false,
  framePoints,
  openAt,
  draw = false,
  city,
  points = noPoints,
  geometryType = "area",
  onPointsChange,
  extendFrom = null,
  pickedPoints = noIndices,
  onPointPick,
  snap = false,
  onSnapStatus,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<GlMap | null>(null);
  const theme = useTheme();
  const tone: "light" | "dark" = theme === "dark" ? "dark" : "light";
  // OpenStreetMap's map is light in both tones, as its shapes' halos are.
  const baseTone: "light" | "dark" = layer === "standard" ? tone : "light";
  const handlers = useRef({ onViewChange, onReady, onGestureStart, onUserMove, bottomInset, leftInset, onSelect, onContextMenu, onIdle, onFail, onReach, openAt, onPointsChange, onPointPick, onSnapStatus, pickedPoints });
  useLayoutEffect(() => {
    handlers.current = { onViewChange, onReady, onGestureStart, onUserMove, bottomInset, leftInset, onSelect, onContextMenu, onIdle, onFail, onReach, openAt, onPointsChange, onPointPick, onSnapStatus, pickedPoints };
  });
  // A drawing map is one from the start.
  const [drawing] = useState(draw);
  // Editing a shape opens framed on it; once it has points, a place named
  // after doesn't move the map.
  const initialPoints = useRef(points);
  const drawnPoints = useRef(points);
  useLayoutEffect(() => {
    drawnPoints.current = points;
  });
  const openedCity = useRef(city);
  const toneRef = useRef(baseTone);
  const projectsRef = useRef(projects);
  const selectedRef = useRef(selectedId);
  const groupRef = useRef(new Set(selectedGroup));
  useLayoutEffect(() => {
    toneRef.current = baseTone;
    projectsRef.current = projects;
  });
  const startView = useRef(initialView);
  // A preview frames these once, as it opens.
  const framed = useRef(frame ? (framePoints ?? projects.flatMap((project) => project.geometry)) : null);
  const standbyRef = useRef(standby);
  useLayoutEffect(() => {
    standbyRef.current = standby;
  });
  // What the root says of the map, only while it's the map in use.
  const states = useRef(rootState());
  useLayoutEffect(() => {
    states.current.standby(standby);
  }, [standby]);
  // The projects' layer and what draws them, once the map is made; under
  // them, OpenStreetMap's candidates while there are any. Topmost first,
  // they answer the pointer.
  const layerRef = useRef<ProjectLayer | null>(null);
  const sinkRef = useRef<GlProjectSink | null>(null);
  const candidatesRef = useRef<{ layer: OsmCandidates; drawn: GlCandidates } | null>(null);
  // A drawing map's editor, which takes its presses.
  const editorRef = useRef<DrawingEditor | null>(null);
  const osmSelect = useRef(osm?.onSelect);
  const osmSelected = useRef(osm?.selectedId ?? null);
  useLayoutEffect(() => {
    osmSelect.current = osm?.onSelect;
  });
  // The project drawn as hovered (its card in the list), wanted and drawn.
  const highlightedRef = useRef<string | null>(null);
  // The map's own groups are up, so the still's may go; and what's to be
  // done then, if the map had drawn its view before they were.
  const groupsUp = useRef<{ up: boolean; then: (() => void) | null }>({ up: false, then: null });
  const selecting = Boolean(selectedId || selectedGroup.length);

  // Made again, at the view it had, where it can't go on: its worker can't
  // draw here, or the browser took its graphics context (a phone short of
  // memory, a driver reset). Twice at most for the latter: then MapLibre.
  const [making, setMaking] = useState(0);
  const remade = useRef<{ view: MapView | null; lost: number }>({ view: null, lost: 0 });
  // The map, made once, where the explorer's map opens.
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const size = { width: element.clientWidth, height: element.clientHeight };
    const inset = () => handlers.current.bottomInset?.() ?? 0;
    const leftOf = () => handlers.current.leftInset?.() ?? 0;
    const norway = (view: { width: number; height: number }) =>
      framing(view, norwayBox, { topLeft: [16 + leftOf(), norwayTop()], bottomRight: [16, 16 + inset()] }, limits);
    const bounds = drawing ? drawLimits : limits;
    const openingOn = (size: { width: number; height: number }) =>
      remade.current.view ??
      (drawing
        ? (handlers.current.openAt?.() ?? drawingView(size, initialPoints.current, startView.current, openedCity.current))
        : framed.current?.length
          ? framing(size, boxOf(framed.current), { topLeft: [32, 32], bottomRight: [32, 32], maxZoom: 15 }, limits)
          : (handlers.current.openAt?.() ?? startView.current ?? (framed.current ? null : storedMapView()) ?? norway(size)));
    const worker = glWorkerChosen();
    const opening = openingOn(size);
    const label = "Flytt kartet med piltastene, zoom med + og −";
    const map = new GlMap({
      container: element,
      center: opening.center,
      zoom: opening.zoom,
      minZoom: bounds.min,
      maxZoom: bounds.max,
      zoomSnap: bounds.snap,
      tone: toneRef.current,
      base: baseOf(),
      worker,
      // The container is followed below, keeping its corner in place.
      trackResize: false,
      // A drawing map's clicks are its points, however quick.
      doubleClickZoom: !drawing,
      cooperative: framed.current !== null && window.parent !== window,
      covered: () => ({ left: leftOf(), bottom: inset() }),
    });
    const canvas = map.canvas;
    // What each frame drew, for scripts/perf.ts; only in a browser run by automation.
    if (navigator.webdriver) Object.assign(element, { glMapForTests: map });
    canvas.setAttribute("role", "application");
    canvas.setAttribute("aria-roledescription", "kart");
    canvas.setAttribute("aria-label", label);
    const root = element.parentElement;

    // The still (lib/map-still.ts): the map draws over it once it has drawn
    // the same view; any other view, or a move off it, ends it at once, as
    // a drawing map does.
    const [anchorLat, anchorLng] = pointOf([(norwayBox[0] + norwayBox[2]) / 2, (norwayBox[1] + norwayBox[3]) / 2]);
    const onStill = () => {
      const still = stillView();
      if (!still || Math.abs(map.getZoom() - still.zoom) > 1e-6) return false;
      const at = map.project(anchorLat, anchorLng);
      const box = element.getBoundingClientRect();
      return Math.hypot(at.x + box.left - still.x, at.y + box.top - still.y) < 0.5;
    };
    const moved = () => {
      if (stillOn() && (drawing || !onStill())) endStill(false, true);
    };
    moved();
    map.on("move", moved);
    // Whether the base map has drawn everything for the view; for tests.
    states.current.attach(root);
    let stillWait = 0;
    const busy = () => states.current.set("data-basemap", "loading");
    const rest = () => {
      states.current.set("data-basemap", "idle");
      if (stillOn()) {
        const end = () => {
          window.clearTimeout(stillWait);
          groupsUp.current.then = null;
          endStill(true, reducedMotion());
        };
        if (groupsUp.current.up) end();
        else {
          // Painted first: the still's groups go with it.
          groupsUp.current.then = () => requestAnimationFrame(end);
          window.clearTimeout(stillWait);
          stillWait = window.setTimeout(end, 1000);
        }
      }
      handlers.current.onIdle?.();
    };
    busy();
    map.on("movestart", busy);
    map.on("idle", rest);
    let up = false;
    let again = false;
    map.on("load", () => (up = true));
    const makeAgain = () => {
      again = true;
      remade.current.view = { center: map.getCenter(), zoom: map.getZoom() };
      setMaking((times) => times + 1);
    };
    map.on("error", (error?: unknown) => {
      if (again) return;
      if (worker && !up) {
        forgoWorker(!remade.current.lost && String(error).includes("No WebGL2"));
        return makeAgain();
      }
      if (up && remade.current.lost < 2) {
        remade.current.lost++;
        // Out of sight, a context may not be had, nor needed.
        if (!document.hidden) return makeAgain();
        return document.addEventListener("visibilitychange", makeAgain, { once: true });
      }
      endStill(false, true);
      handlers.current.onFail?.();
    });
    // The baked overview's deepest tiles drawn up to twice their size; the
    // street map, made as it's needed, beyond. With no base map (the specs'
    // builds), there's only the projects to draw, at any zoom.
    map.on("load", () => handlers.current.onReach?.(map.streets || !baseOf() ? limits.max : 9));

    const boundsAbove = (bottom: number, left = 0): ViewBounds => {
      const view = map.getCamera();
      const from = left ? Math.max(0, left - element.getBoundingClientRect().left) : 0;
      const a = map.unproject(Math.min(from, view.width - 1), 0);
      const b = map.unproject(view.width, Math.max(1, view.height - bottom));
      return {
        south: Math.min(a[0], b[0]),
        west: Math.min(a[1], b[1]),
        north: Math.max(a[0], b[0]),
        east: Math.max(a[1], b[1]),
        zoom: map.getZoom(),
      };
    };
    // Views are reported once the map settles, not while the container is
    // resized by hand or the map catches up with its new size.
    let resizing = false;
    let syncing = false;
    const report = () => {
      if (resizing || syncing) return;
      const view: MapView = { center: map.getCenter(), zoom: map.getZoom() };
      // A preview or a drawing isn't where one left the map.
      if (!framed.current && !drawing) storeMapView(view);
      const left = leftOf();
      handlers.current.onViewChange?.({ ...view, bounds: boundsAbove(inset(), left && left + element.getBoundingClientRect().left) });
    };
    map.on("moveend", report);
    map.on("gesturestart", () => handlers.current.onGestureStart?.());
    map.on("usermove", () => handlers.current.onUserMove?.());
    report();

    // The container grows and shrinks as panels beside it open, close and
    // resize. The geography on screen stays where it is: the edge that moves
    // uncovers or covers map, it doesn't drag it along (as ProjectMap does).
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
      // Made with no size (an embed in a closed tab of the page around it):
      // now it can be framed.
      if (!before.width || !before.height) {
        map.resize();
        map.jumpTo(openingOn(rect));
        return;
      }
      // Mid-flight, the flight goes on to where it was going, in the new size.
      if (map.isAnimating()) {
        map.resize();
        return;
      }
      syncing = true;
      const camera = map.getCamera();
      const scale = 2 ** camera.zoom;
      const corner: XY = [camera.x - before.width / 2 / scale + dx / scale, camera.y - before.height / 2 / scale + dy / scale];
      map.resize();
      map.jumpTo({ center: pointOf([corner[0] + rect.width / 2 / scale, corner[1] + rect.height / 2 / scale]) });
      syncing = false;
      report();
    };
    // While the panel beside is dragged, the container reaches under it to
    // the window's left edge, so it keeps its size and place; left again
    // once the drag ends.
    const reach = () => {
      const left = element.parentElement!.getBoundingClientRect().left;
      element.style.left = `${-left}px`;
      element.style.width = `calc(100% + ${left}px)`;
    };
    const sync = () => {
      if (resizing) reach();
      else fit();
    };
    const hold = (on: boolean) => {
      resizing = true;
      if (on) reach();
      else {
        element.style.left = "";
        element.style.width = "";
      }
      fit();
      resizing = on;
    };
    const resize = new ResizeObserver(sync);
    resize.observe(element);
    window.addEventListener("resize", sync);
    // Browsers with swipe navigation anywhere on the page (Arc Search) take
    // a sideways drag as back or forward unless the page cancels its first
    // move, so every move on the map is (as ProjectMap does). Touchstart
    // isn't, so taps still click.
    const claimTouch = (event: TouchEvent) => {
      if (event.cancelable) event.preventDefault();
    };
    element.addEventListener("touchmove", claimTouch, { passive: false });
    // Focus brought to something past the map's edge scrolls nothing.
    const unscroll = () => {
      element.scrollTop = 0;
      element.scrollLeft = 0;
    };
    element.addEventListener("scroll", unscroll);
    // Opening and closing a project fly this long, so the zoom feels snappy.
    const fly = (center: Point, zoom: number) => {
      map.flyTo({ center, zoom, duration: 500, easing: easeOut });
      flightStarted(500);
    };
    // A change of zoom flies; at the same zoom it pans in step with a drawer sliding.
    const moveTo = (target: Point, zoom: number) => {
      if (reducedMotion()) map.jumpTo({ center: target, zoom });
      else if (zoom !== map.getZoom()) fly(target, zoom);
      else {
        map.easeTo({ center: target, duration: 450, easing: panEase });
        flightStarted(450);
      }
    };
    map.on("moveend", flightEnded);
    // Where the reader is, once "Nær meg" has found it.
    let position: ReturnType<GlMap["marker"]> | null = null;
    // Highlights as ProjectMap draws them: the last in a frame, and a burst
    // of them (cards passing under a still pointer) once it's over.
    let wantedHighlight = highlightedRef.current;
    let highlightFrame = 0;
    let highlightTimer = 0;
    let highlighted = -Infinity;
    const applyHighlight = () => {
      highlightFrame = 0;
      highlightTimer = 0;
      highlighted = performance.now();
      highlightedRef.current = wantedHighlight;
      layerRef.current?.highlight(wantedHighlight);
    };
    setMap(map);
    handlers.current.onReady?.({
      fit(points, { bottom = inset(), left = leftOf(), top = 0, maxZoom = 15 } = {}) {
        if (!points.length) return;
        // A phone's map is small, and a sheet may cover half of it: the
        // margins only clear the search above and the controls beside.
        const narrow = window.matchMedia(mobileQuery).matches;
        const view = framing(
          map.getCamera(),
          boxOf(points),
          {
            topLeft: [(narrow ? 24 : 64) + left, (narrow ? 72 : 64) + top],
            bottomRight: [narrow ? 60 : 80, (narrow ? 24 : 64) + bottom],
            maxZoom,
          },
          limits,
        );
        if (reducedMotion()) map.jumpTo(view);
        else fly(view.center, view.zoom);
      },
      center(points, { bottom = inset(), maxZoom = 14 } = {}) {
        if (!points.length) return;
        const left = leftOf();
        const box = boxOf(points);
        const framingZoom = Math.min(boundsZoom(map.getCamera(), box, [128 + left, 128 + bottom], limits), maxZoom);
        const current = map.getZoom();
        // Far enough out that the project is a speck: frame it instead.
        const zoom = current < framingZoom - 4 ? framingZoom : current;
        const scale = 2 ** zoom;
        moveTo(pointOf([(box[0] + box[2]) / 2 - left / 2 / scale, (box[1] + box[3]) / 2 + bottom / 2 / scale]), zoom);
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
      showNorway() {
        const view = norway(map.getCamera());
        if (reducedMotion()) map.jumpTo(view);
        else map.easeTo({ center: view.center, zoom: view.zoom, duration: 250, easing: easeOut });
      },
      boundsAbove,
      beginResize: () => hold(true),
      syncSize: sync,
      endResize() {
        hold(false);
        report();
      },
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
        position = map.marker(dot);
        position.setAt(point);
      },
      zoomIn: () => map.zoomIn(),
      zoomOut: () => map.zoomOut(),
      view: () => ({ center: map.getCenter(), zoom: map.getZoom() }),
      moving: () => map.isMoving(),
      jumpTo: (view) => map.jumpTo(view),
    });
    return () => {
      position?.remove();
      window.clearTimeout(stillWait);
      cancelAnimationFrame(highlightFrame);
      window.clearTimeout(highlightTimer);
      resize.disconnect();
      window.removeEventListener("resize", sync);
      element.removeEventListener("scroll", unscroll);
      element.removeEventListener("touchmove", claimTouch);
      document.removeEventListener("visibilitychange", makeAgain);
      if (!again) endStill(false, true);
      setMap(null);
      map.remove();
    };
  }, [drawing, making]);

  // The projects: the project layer ProjectMap has, drawn by the renderer;
  // none on a drawing map.
  // Going (`standby`), they stay drawn as they were while the map fades,
  // but their groups and stand-ins go at once, MapLibre's taking over.
  useEffect(() => {
    const element = container.current;
    if (!map || !element || standby || drawing) return;
    const sink = glProjectSink(map, inkOf(toneRef.current, element));
    const layer = createProjectLayer(map.surface, sink, {
      selected: selectedRef.current,
      group: groupRef.current,
      highlighted: highlightedRef.current,
      onSelect: (id) => handlers.current.onSelect(id),
      // The base map's labels keep clear of the dots and groups, and the
      // cities named on groups leave their own labels out.
      onMarks: (marks: ProjectMarks) => {
        map.setHidden(
          new Set(marks.cities ?? []),
          marks.features.map((feature): Mark => {
            const [lng, lat] = feature.geometry.coordinates;
            const [x, y] = worldOf([lat, lng]);
            const half = feature.properties.size / 2;
            return [x, y, -half, -half, half, half];
          }),
        );
        // Its groups are up: the still's give way.
        stillGroupsLive();
        groupsUp.current.up = true;
        groupsUp.current.then?.();
      },
    });
    layerRef.current = layer;
    sinkRef.current = sink;
    layer.setProjects(projectsRef.current);
    return () => {
      layerRef.current = null;
      sinkRef.current = null;
      if (standbyRef.current) sink.freeze();
      layer.destroy();
    };
  }, [map, standby, drawing]);

  // What's under the pointer, read once a frame, by what answers it,
  // topmost first: the projects, then the candidates. The pointer takes no
  // part while the map is dragged: the shape it was over stays lit until the
  // pointer moves after the drag; its tooltip goes away for the pan.
  useEffect(() => {
    const element = container.current;
    if (!map || !element) return;
    const canvas = map.canvas;
    let dragging = false;
    let pointer: XY | null = null;
    let hoverFrame = 0;
    const read = () => {
      hoverFrame = 0;
      const projects = layerRef.current?.pointer;
      const candidates = candidatesRef.current?.layer.pointer;
      const hit = pointer && projects ? projects.at(pointer) : null;
      const line = pointer && !hit && candidates ? candidates.at(pointer) : null;
      projects?.hover(hit, pointer);
      candidates?.hover(line, pointer);
      transitPointer.current?.hover(pointer && !hit && !line ? pointer : null);
      element.classList.toggle("is-over-project", Boolean(hit || line));
    };
    const local = (event: { clientX: number; clientY: number }): XY => {
      const box = canvas.getBoundingClientRect();
      return [event.clientX - box.left, event.clientY - box.top];
    };
    // Touch has no hover, and a touch keeps the target it started on.
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
    const move = (event: PointerEvent) => {
      if (!fine.matches || (dragging && event.buttons)) return;
      pointer = local(event);
      hoverFrame ||= requestAnimationFrame(read);
    };
    const out = () => {
      pointer = null;
      cancelAnimationFrame(hoverFrame);
      hoverFrame = 0;
      read();
    };
    const dragStart = () => {
      dragging = true;
      cancelAnimationFrame(hoverFrame);
      hoverFrame = 0;
      layerRef.current?.pointer.hover(null, null);
      candidatesRef.current?.layer.pointer.hover(null, null);
      transitPointer.current?.hover(null);
    };
    const dragEnd = () => {
      dragging = false;
    };
    // A press on a project takes focus at once, as a focusable shape would,
    // so focus comes back to it once the project closes.
    const down = (event: PointerEvent) => {
      const layer = layerRef.current;
      if (event.button !== 0 || !layer) return;
      const hit = layer.pointer.at(local(event));
      if (!hit) return;
      const button = layer.standInOf(hit);
      setTimeout(() => {
        if (document.activeElement === canvas || document.activeElement === document.body) quietFocus(button);
      });
    };
    const click = (event?: { x: number; y: number; original: Event }) => {
      // Groups take their own.
      if (!event || event.original.target !== canvas) return;
      const point: XY = [event.x, event.y];
      // Drawing, a press draws, or takes the line from OpenStreetMap under it.
      if (drawing) return editorRef.current?.click(point, (event.original as MouseEvent).altKey);
      const projects = layerRef.current?.pointer;
      const hit = projects?.at(point);
      if (hit) {
        projects?.press(hit);
        return transitPointer.current?.pressedOther();
      }
      const candidates = candidatesRef.current?.layer.pointer;
      const line = candidates?.at(point);
      if (line) {
        candidates?.press(line);
        return transitPointer.current?.pressedOther();
      }
      handlers.current.onSelect(null);
      osmSelect.current?.(null);
      transitPointer.current?.press(point);
    };
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerleave", out);
    canvas.addEventListener("pointerdown", down);
    map.on("dragstart", dragStart);
    map.on("dragend", dragEnd);
    map.on("click", click as never);
    // Specs read what the map draws off the map itself (tests/support.ts),
    // only in a browser run by automation.
    const toView = (points: [number, number][]) => {
      const view = map.surface.view();
      return points.map(([x, y]) => [x * view.scale - view.left, y * view.scale - view.top]);
    };
    if (navigator.webdriver)
      Object.assign(element, {
        ownMapForTests: {
          drawnLayers: (id: string) => sinkRef.current?.drawnLayers(id) ?? {},
          // Points on a project (or a candidate's line) in the container,
          // and what the map takes a press at one for.
          pointsOf: (id: string) => toView(sinkRef.current?.pointsOf(id) ?? []),
          projectAt: (x: number, y: number) => layerRef.current?.pointer.at([x, y])?.drawn.project.id ?? null,
          candidatePointsOf: (id: string) => toView(candidatesRef.current?.drawn.pointsOf(id) ?? []),
          candidateAt: (x: number, y: number) =>
            layerRef.current?.pointer.at([x, y]) ? null : (candidatesRef.current?.layer.pointer.at([x, y]) ?? null),
          moving: () => map.isMoving() || Boolean(layerRef.current?.settling()),
          canvas,
        },
      });
    return () => {
      cancelAnimationFrame(hoverFrame);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerleave", out);
      canvas.removeEventListener("pointerdown", down);
      map.off("dragstart", dragStart);
      map.off("dragend", dragEnd);
      map.off("click", click as never);
    };
  }, [map, drawing]);

  // OpenStreetMap's candidates, while there are any (their mode), under the
  // projects; drawn by the renderer, answering as on MapLibre's map.
  const osmLines = osm?.lines;
  const candidatesCode = useLazyPart(candidatesPart, Boolean(osmLines?.length));
  useEffect(() => {
    const element = container.current;
    if (!map || !element || standby || !osmLines?.length || !candidatesCode) return;
    const { glCandidates, osmCandidates } = candidatesCode;
    const drawn = glCandidates(map, osmLines, inkOf(toneRef.current, element).halo);
    const layer = osmCandidates(map.surface, osmLines, {
      state: drawn.state,
      // Drawing, a press makes the line the drawing.
      draw: drawing,
      picked: () => handlers.current.pickedPoints,
      selected: () => osmSelected.current,
      onSelect: (id) => osmSelect.current?.(id),
    });
    drawn.setSelecting(!drawing && Boolean(osmSelected.current));
    candidatesRef.current = { layer, drawn };
    return () => {
      candidatesRef.current = null;
      layer.destroy();
      drawn.remove();
    };
  }, [map, standby, osmLines, drawing, candidatesCode]);
  // One picked: the others step back.
  const osmSelectedId = osm?.selectedId ?? null;
  useEffect(() => {
    const previous = osmSelected.current;
    osmSelected.current = osmSelectedId;
    const candidates = candidatesRef.current;
    candidates?.drawn.setSelecting(!drawing && Boolean(osmSelectedId));
    if (previous !== osmSelectedId) candidates?.layer.select(previous, osmSelectedId);
  }, [map, osmSelectedId, drawing]);

  // A place named after a drawing map opened, with nothing drawn yet,
  // moves it there.
  useEffect(() => {
    if (!map || !drawing || city === openedCity.current) return;
    openedCity.current = city;
    if (!drawnPoints.current.length) map.jumpTo(drawingView(map.getCamera(), noPoints, null, city));
  }, [map, drawing, city]);

  // Snapping loads its lines for the view as the map moves; until its code
  // is in, the drawing goes unsnapped, as while lines load.
  const editorCode = useLazyPart(editorPart, drawing);
  const [snapKit, setSnapKit] = useState<SnapKit | null>(null);
  useEffect(() => {
    if (!editorCode || !snap || snapKit) return;
    let gone = false;
    handlers.current.onSnapStatus?.("loading");
    editorCode.loadSnapKit().then(
      (kit) => {
        if (!gone) setSnapKit(kit);
      },
      () => {
        if (!gone) handlers.current.onSnapStatus?.("error");
      },
    );
    return () => {
      gone = true;
    };
  }, [editorCode, snap, snapKit]);
  useEffect(() => {
    if (!map || standby || !editorCode || !snap || !snapKit) return;
    return editorCode.followSnapLines(map.surface, snapKit, geometryType === "area", (status) => handlers.current.onSnapStatus?.(status));
  }, [map, standby, editorCode, snap, snapKit, geometryType]);
  // The drawing's editor, made afresh for every change to the drawing;
  // none while MapLibre's map has taken over.
  useEffect(() => {
    if (!map || standby || !editorCode) return;
    const made = editorCode.drawingEditor(map.surface, {
      points,
      area: geometryType === "area",
      extendFrom,
      snap,
      commit: (next, picked) => handlers.current.onPointsChange?.(next, picked),
      pick: (index, how) => handlers.current.onPointPick?.(index, how),
      picked: () => handlers.current.pickedPoints,
      osmAt: (at) => candidatesRef.current?.layer.pointer.at(at) ?? null,
      onOsmSelect: (id) => osmSelect.current?.(id),
    });
    made.pick(handlers.current.pickedPoints);
    editorRef.current = made;
    return () => {
      editorRef.current = null;
      made.destroy();
    };
  }, [map, standby, editorCode, points, geometryType, extendFrom, snap]);
  // Picked points stand out; their handles stay as they are.
  useEffect(() => {
    editorRef.current?.pick(pickedPoints);
  }, [map, standby, pickedPoints]);
  useEffect(() => {
    layerRef.current?.setProjects(projects);
  }, [map, projects]);
  useEffect(() => {
    selectedRef.current = selectedId;
    layerRef.current?.select(selectedId);
  }, [map, selectedId]);
  const groupKey = selectedGroup.join(" ");
  useEffect(() => {
    groupRef.current = new Set(groupKey ? groupKey.split(" ") : []);
    layerRef.current?.selectGroup(groupRef.current);
  }, [map, groupKey]);
  // Whether a project is open: the others step back.
  useEffect(() => {
    sinkRef.current?.setSelecting(selecting);
  }, [map, selecting]);
  useEffect(() => {
    map?.setTone(baseTone);
    const ink = inkOf(baseTone, container.current);
    sinkRef.current?.setInk(ink);
    candidatesRef.current?.drawn.setHalo(ink.halo);
  }, [map, baseTone]);
  useEffect(() => {
    map?.setRaster(layer === "osm" && basemapEnabled() ? osmTiles : null);
  }, [map, layer]);

  // What answers the pointer over the transit layer, while it's on.
  const transitPointer = useRef<GlTransitPointer | null>(null);

  // Right clicks, only while someone asks for them: listening keeps the
  // browser's own menu off the map. The menu opens as the right button goes
  // down, like the dropdowns; the context menu that follows, at once or only
  // on release depending on the system, is spent wherever it lands.
  const contextMenu = onContextMenu !== undefined;
  useEffect(() => {
    if (!map || !contextMenu) return;
    const canvas = map.canvas;
    const open = (event: MouseEvent) => {
      const box = canvas.getBoundingClientRect();
      handlers.current.onContextMenu?.({
        point: map.unproject(event.clientX - box.left, event.clientY - box.top),
        zoom: map.getZoom(),
        x: event.clientX,
        y: event.clientY,
      });
    };
    let spend: (() => void) | null = null;
    const press = (event: MouseEvent) => {
      if (event.button !== 2) return;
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
    const menu = (event: MouseEvent) => {
      event.preventDefault();
      open(event);
    };
    canvas.addEventListener("mousedown", press);
    canvas.addEventListener("contextmenu", menu);
    return () => {
      spend?.();
      canvas.removeEventListener("mousedown", press);
      canvas.removeEventListener("contextmenu", menu);
    };
  }, [map, contextMenu]);

  return (
    <div
      className="relative isolate h-full w-full overflow-clip bg-surface-muted"
      data-project-map={standby ? undefined : ""}
      data-map-renderer="gl"
      data-map-style={layer}
      data-base-tone={baseTone}
      data-selection={selecting ? "" : undefined}
      data-transit={transit ? "" : undefined}
      data-draw-picked-points={drawing && pickedPoints.length ? "" : undefined}
      data-drawing={drawing ? "true" : undefined}
      data-credits={docked ? "docked" : undefined}
    >
      <div
        ref={container}
        className={cx("absolute inset-0 h-full w-full font-sans", drawing && "is-drawing")}
        role="region"
        aria-label={drawing ? "Tegn prosjektområdet på kartet" : "Prosjektkart"}
        // Once the map is up and takes input; for tests.
        data-map-view={map && !standby && (!drawing || editorCode) ? "" : undefined}
        style={{ contain: "strict" } as CSSProperties}
      />
      {!docked && (
        <p className="map-attribution" data-map-attribution={standby ? undefined : ""} dangerouslySetInnerHTML={{ __html: (layer === "osm" ? osmAttribution : mapAttribution) + (transit ? ` · ${enturCredit}` : "") }} />
      )}
      {transitLayer && !drawing && !frame && (
        <GlTransit
          map={map}
          pointerRef={transitPointer}
          transit={transitLayer}
          tone={baseTone}
          // While projects share the map, the network steps back.
          quiet={projects.length > 0}
          onNetwork={(state) => states.current.set("data-transit-network", state)}
        />
      )}
      {map && !frame && <ScaleBar map={map} standby={standby} />}
    </div>
  );
}
