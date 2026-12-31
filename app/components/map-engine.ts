/**
 * What moves the map from outside, and what it reports (map-api.ts's
 * `MapEngine`), on whichever engine draws it (map-surface.ts); and the map
 * following its container, as panels beside it open, close and resize.
 */
import type { Point, ViewBounds } from "../lib/data";
import { type MapView, storeMapView } from "../lib/explore-state";
import { laidOut } from "../lib/laid-out";
import { flightEnded, flightStarted } from "../lib/map-flight";
import { mobileQuery, reducedMotion } from "../lib/media";
import type { MapEngine, MapViewChange } from "./map-api";
import { mapLimits, norwayView } from "./map-opening";
import type { MapSurface } from "./map-surface";
import { boundsZoom, boxOf, type Covered, framing, pointOf, worldAt, worldOf, type XY } from "./map-view";

/** What the map's keys do, said by the canvas they move. */
const canvasLabel = "Flytt kartet med piltastene, zoom med + og −";

/** Leaves at full speed and settles gently, sharper than MapLibre's own curve. */
const easeOut = (t: number) => 1 - (1 - t) ** 4;
/** A pan at the same zoom, in step with a drawer sliding (450ms, easing out). */
const panEase = (t: number) => 1 - (1 - t) ** 5;

/** Where the reader is, once "Nær meg" has found it. */
function positionDot() {
  const dot = document.createElement("div");
  dot.className =
    "pointer-events-none size-3.5 rounded-full border-2 border-surface bg-ink shadow-[0_0_0_7px_color-mix(in_srgb,var(--color-ink)_14%,transparent)]";
  dot.setAttribute("role", "img");
  dot.setAttribute("aria-label", "Din posisjon");
  dot.dataset.position = "";
  return dot;
}

export function mapEngine(
  surface: MapSurface,
  options: {
    /** What lies over the map now. */
    covered: () => Covered;
    /** Where it opens: again once it has a size, if it was made with none. */
    opening: () => MapView;
    /** Whether where the map's left is kept, for the next visit: not a preview's, nor a drawing's. */
    kept: boolean;
    onView: (view: MapViewChange) => void;
    /** Draws a project as its card's hovered, or none. */
    highlight: (id: string | null) => void;
  },
): MapEngine & { remove: () => void } {
  const { container, canvas } = surface;
  const { covered } = options;
  const gone = new AbortController();
  const { signal } = gone;

  // The region around it carries the map's name; the canvas is what the
  // keys move, and says so.
  canvas.setAttribute("role", "application");
  canvas.setAttribute("aria-roledescription", "kart");
  canvas.setAttribute("aria-label", canvasLabel);

  // -------------------------------------------------------------------------
  // What it reports: the view, once the map settles, not while the
  // container is resized by hand or the map catches up with its new size.
  let resizing = false;
  let syncing = false;
  const boundsAbove = (inset: number, left = 0): ViewBounds => {
    const view = surface.view();
    const from = left ? Math.max(0, left - container.getBoundingClientRect().left) : 0;
    const [north, west] = pointOf(worldAt(view, [Math.min(from, view.width - 1), 0]));
    const [south, east] = pointOf(worldAt(view, [view.width, Math.max(1, view.height - inset)]));
    return { south: Math.min(north, south), west: Math.min(west, east), north: Math.max(north, south), east: Math.max(west, east), zoom: view.zoom };
  };
  const view = (): MapView => ({ center: surface.center(), zoom: surface.zoom() });
  const report = (event?: { settling?: boolean }) => {
    if (resizing || syncing || event?.settling) return;
    const now = view();
    if (options.kept) storeMapView(now);
    // What lies over the left edge (the desktop sidebar) is out of sight
    // too: the first view is reported before the explorer can measure it.
    const { left, bottom } = covered();
    options.onView({ ...now, bounds: boundsAbove(bottom, left && left + container.getBoundingClientRect().left) });
  };
  surface.on("moveend", report);
  surface.on("moveend", flightEnded);

  // -------------------------------------------------------------------------
  // The container grows and shrinks as panels beside it open, close and
  // resize. The geography on screen stays where it is: the edge that moves
  // uncovers or covers map, it doesn't drag it along. Run before paint, so
  // there's no frame where the map has jumped or stands blank.
  let edge = laidOut(container);
  const fit = () => {
    const rect = laidOut(container);
    if (!rect.width || !rect.height) return;
    const dx = rect.left - edge.left;
    const dy = rect.top - edge.top;
    const before = edge;
    edge = rect;
    if (!dx && !dy && rect.width === before.width && rect.height === before.height) return;
    // Made with no size (an embed in a closed tab of the page around it):
    // now it can be framed.
    if (!before.width || !before.height) {
      surface.resize();
      const { center, zoom } = options.opening();
      surface.jumpTo(center, zoom);
      return;
    }
    // Mid-flight, the flight goes on to where it was going, in the new size.
    if (surface.animating()) {
      surface.resize();
      surface.redraw();
      return;
    }
    syncing = true;
    // The geography at the new top-left corner, where the old view had it.
    const { zoom } = view();
    const scale = 2 ** zoom;
    const [x, y] = worldOf(surface.center());
    surface.resize();
    surface.jumpTo(pointOf([x + ((rect.width - before.width) / 2 + dx) / scale, y + ((rect.height - before.height) / 2 + dy) / scale]), zoom);
    surface.redraw();
    syncing = false;
    report();
  };
  // While the panel beside is dragged, the container reaches under it to
  // the window's left edge, so it keeps its size and place: the map isn't
  // resized or redrawn on every frame, the panel only covers more or less
  // of it. Left again once the drag ends.
  const reach = () => {
    const left = container.parentElement!.getBoundingClientRect().left;
    container.style.left = `${-left}px`;
    container.style.width = `calc(100% + ${left}px)`;
  };
  const syncSize = () => {
    if (resizing) reach();
    else fit();
  };
  const hold = (on: boolean) => {
    resizing = true;
    if (on) reach();
    else {
      container.style.left = "";
      container.style.width = "";
    }
    fit();
    resizing = on;
  };
  const resize = new ResizeObserver(syncSize);
  resize.observe(container);
  // The container can also move without resizing.
  window.addEventListener("resize", syncSize, { signal });
  // Browsers with swipe navigation anywhere on the page (Arc Search) take a
  // sideways drag as back or forward unless the page cancels its first move,
  // so every move on the map is. Touchstart isn't, so taps still click.
  const claimTouch = (event: TouchEvent) => {
    if (event.cancelable) event.preventDefault();
  };
  container.addEventListener("touchmove", claimTouch, { passive: false, signal });
  // Focus brought to something past the map's edge scrolls nothing.
  container.addEventListener("scroll", () => container.scrollTo(0, 0), { signal });

  // -------------------------------------------------------------------------
  // Moving it.

  // Opening and closing a project fly this long, so the zoom feels snappy.
  const fly = (center: Point, zoom: number) => {
    surface.flyTo(center, zoom, { duration: 500, easing: easeOut });
    flightStarted(500);
  };
  // A change of zoom flies; at the same zoom it pans in step with a drawer sliding.
  const moveTo = (center: Point, zoom: number, unseen = false) => {
    if (unseen || reducedMotion()) surface.jumpTo(center, zoom);
    else if (zoom !== surface.zoom()) fly(center, zoom);
    else {
      surface.easeTo(center, zoom, { duration: 450, easing: panEase });
      flightStarted(450);
    }
  };

  // The room left round what's framed. A phone's map is small, and a sheet
  // may cover half of it: there it only clears the search above and the
  // controls beside.
  const margins = ({ left, top = 0, bottom }: Covered & { top?: number }): { topLeft: XY; bottomRight: XY } => {
    const narrow = window.matchMedia(mobileQuery).matches;
    return { topLeft: [(narrow ? 24 : 64) + left, (narrow ? 72 : 64) + top], bottomRight: [narrow ? 60 : 80, (narrow ? 24 : 64) + bottom] };
  };

  // Sweeping down the list leaves one card and enters the next many times a
  // frame: only the last change in a frame is drawn, still before that frame
  // is painted. Cards passing under a still pointer as the list scrolls
  // change it every few frames, and each draws the whole map again: changes
  // that soon after one drawn wait until they stop coming.
  let wanted: string | null = null;
  let highlightFrame = 0;
  let highlightTimer = 0;
  let highlighted = -Infinity;
  const applyHighlight = () => {
    highlightFrame = 0;
    highlightTimer = 0;
    highlighted = performance.now();
    options.highlight(wanted);
  };

  let position: ReturnType<MapSurface["marker"]> | null = null;

  report();
  return {
    fit(points, { bottom = covered().bottom, left = covered().left, top = 0, minZoom, maxZoom = 15, unseen = false } = {}) {
      if (!points.length) return;
      const { center, zoom } = framing(surface.view(), boxOf(points), { ...margins({ left, top, bottom }), minZoom, maxZoom }, mapLimits);
      if (unseen || reducedMotion()) surface.jumpTo(center, zoom);
      else fly(center, zoom);
    },
    center(points, { bottom = covered().bottom, maxZoom = 14, unseen = false } = {}) {
      if (!points.length) return;
      const { left } = covered();
      const box = boxOf(points);
      const current = surface.zoom();
      // Larger than the map in sight: out until all of it shows.
      const whole = framing(surface.view(), box, margins({ left, bottom }), mapLimits);
      if (whole.zoom < current) return moveTo(whole.center, whole.zoom, unseen);
      const framingZoom = Math.min(boundsZoom(surface.view(), box, [128 + left, 128 + bottom], mapLimits), maxZoom);
      // Far enough out that the project is a speck: frame it instead.
      const zoom = current < framingZoom - 4 ? framingZoom : current;
      const scale = 2 ** zoom;
      moveTo(pointOf([(box[0] + box[2]) / 2 - left / 2 / scale, (box[1] + box[3]) / 2 + bottom / 2 / scale]), zoom, unseen);
    },
    show(to, area, bottom = covered().bottom) {
      // At the zoom it had, the middle of that area centered in the part of
      // the map the sheet now leaves open.
      let { center } = to;
      if (area) {
        const [x0, y0] = worldOf([area.south, area.west]);
        const [x1, y1] = worldOf([area.north, area.east]);
        center = pointOf([(x0 + x1) / 2, (y0 + y1) / 2 + bottom / 2 / 2 ** to.zoom]);
      }
      moveTo(center, to.zoom);
    },
    showNorway() {
      const { center, zoom } = norwayView(surface.view(), covered());
      if (reducedMotion()) surface.jumpTo(center, zoom);
      else surface.easeTo(center, zoom, { duration: 250, easing: easeOut });
    },
    boundsAbove,
    beginResize: () => hold(true),
    syncSize,
    endResize() {
      hold(false);
      report();
    },
    highlight(id) {
      wanted = id;
      if (highlightTimer || performance.now() - highlighted < 100) {
        cancelAnimationFrame(highlightFrame);
        highlightFrame = 0;
        window.clearTimeout(highlightTimer);
        highlightTimer = window.setTimeout(applyHighlight, 100);
      } else highlightFrame ||= requestAnimationFrame(applyHighlight);
    },
    markPosition(point) {
      position?.remove();
      position = point && surface.marker(positionDot());
      if (point) position?.setAt(point);
    },
    zoomIn: () => surface.zoomBy(1),
    zoomOut: () => surface.zoomBy(-1),
    view,
    moving: surface.moving,
    jumpTo: ({ center, zoom }) => surface.jumpTo(center, zoom),
    remove() {
      gone.abort();
      resize.disconnect();
      cancelAnimationFrame(highlightFrame);
      window.clearTimeout(highlightTimer);
      surface.off("moveend", report);
      surface.off("moveend", flightEnded);
      position?.remove();
    },
  };
}
