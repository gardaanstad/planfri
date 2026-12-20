/**
 * The drawing editor on a drawing map, whichever engine draws it (its
 * surface, map-surface.ts): the outline and its handles, where the next
 * point lands, snapping to OpenStreetMap's lines, and presses that draw.
 * Made afresh for every drawing (its points, where it goes on from); the
 * drawing itself is the caller's, changed through `commit`.
 */
import type { Point } from "../lib/data";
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
import { mapPointRemove } from "../lib/ui";
import type { MapSurface, SurfaceMarker } from "./map-surface";
import { closestOnSegment, type XY } from "./map-view";

/** A point clicked: alone, with Shift (a range) or with Ctrl or ⌘ (toggled). */
export type PointPick = "one" | "range" | "toggle";

/**
 * Snapping's tile reader (vector tiles, pbf), loaded once a drawing snaps:
 * the map costs nothing more without it.
 */
export type SnapKit = typeof import("../lib/osm-snap-source");
let snapCode: Promise<SnapKit> | null = null;
let snapLoaded: SnapKit | null = null;
export const loadedSnapKit = () => snapLoaded;
export const loadSnapKit = () =>
  (snapCode ??= import("../lib/osm-snap-source").then(
    (kit) => (snapLoaded = kit),
    (error: unknown) => {
      // Tried again the next time.
      snapCode = null;
      throw error;
    },
  ));

// Snapping reaches this far from the pointer, and corners a little less.
const snapReach = { fine: 12, coarse: 22 };

/** A view's corners in snapping's world (see osm-snap.ts), grown by a fraction each way. */
function worldView(surface: MapSurface, pad = 0): [WorldXY, WorldXY] {
  const { width, height } = surface.view();
  const [north, west] = surface.unproject([0, 0]);
  const [south, east] = surface.unproject([width, height]);
  const dy = (north - south) * pad;
  const dx = (east - west) * pad;
  return [toWorld([north + dy, west - dx]), toWorld([south - dy, east + dx])];
}

/** Snapping's lines for the view, loaded as the map moves; reports whether they're in. */
export function followSnapLines(
  surface: MapSurface,
  kit: SnapKit,
  outlines: boolean,
  onStatus: (status: SnapStatus) => void,
) {
  const source = kit.snapSource();
  const report = () => onStatus(source.status(worldView(surface), surface.zoom(), outlines));
  const load = () => {
    source.load(worldView(surface, 0.1), surface.zoom(), outlines);
    report();
  };
  load();
  surface.on("moveend", load);
  const unsubscribe = source.subscribe(report);
  return () => {
    surface.off("moveend", load);
    unsubscribe();
  };
}

// Lucide's trash, for the button that removes a picked point.
const trashIcon =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 11v6M14 11v6M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';

/** An SVG path through points on the map's container, closed or not. */
const pathThrough = (points: XY[], closed: boolean) =>
  points.length
    ? `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}${closed ? "Z" : ""}`
    : "";

export type DrawingEditor = {
  /** A press on the map's canvas, at a point of it, which draws; Alt held draws free of snapping. */
  click: (at: XY, alt: boolean) => void;
  /** Marks the picked points' handles; on touch, one picked gets a button by it that removes it. */
  pick: (picked: readonly number[]) => void;
  destroy: () => void;
};

/**
 * A handle dragged as MapLibre's draggable markers are: pressed, it follows
 * the pointer once that has moved a few pixels, kept where it was pressed
 * on, and the map under it holds still.
 */
function dragHandle(
  surface: MapSurface,
  marker: SurfaceMarker,
  on: { start: () => void; drag: () => void; end: () => void },
) {
  const node = marker.element;
  // Neither map takes a press on a handle for a pan: MapLibre's listens
  // for mice and touches, the own one for pointers.
  for (const type of ["pointerdown", "mousedown", "touchstart"] as const)
    node.addEventListener(type, (event) => event.stopPropagation());
  const local = (event: PointerEvent): XY => {
    const box = surface.canvas.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };
  let press: { pointer: number; from: XY; offset: XY; dragging: boolean } | null = null;
  node.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || press) return;
    node.setPointerCapture(event.pointerId);
    const from = local(event);
    const [x, y] = surface.project(marker.at());
    press = { pointer: event.pointerId, from, offset: [from[0] - x, from[1] - y], dragging: false };
  });
  node.addEventListener("pointermove", (event) => {
    if (!press || event.pointerId !== press.pointer) return;
    const at = local(event);
    if (!press.dragging) {
      if (Math.hypot(at[0] - press.from[0], at[1] - press.from[1]) < 3) return;
      press.dragging = true;
      on.start();
    }
    marker.setAt(surface.unproject([at[0] - press.offset[0], at[1] - press.offset[1]]));
    on.drag();
  });
  const release = (event: PointerEvent) => {
    if (!press || event.pointerId !== press.pointer) return;
    const dragged = press.dragging;
    press = null;
    if (dragged) on.end();
  };
  node.addEventListener("pointerup", release);
  node.addEventListener("pointercancel", release);
}

export function drawingEditor(
  surface: MapSurface,
  options: {
    points: Point[];
    area: boolean;
    /** The point drawing goes on from, or null when not drawing. */
    extendFrom: number | null;
    snap: boolean;
    commit: (next: Point[], picked?: number[]) => void;
    pick?: (index: number | null, how: PointPick) => void;
    picked: () => readonly number[];
    /** The OpenStreetMap candidate under a point of the map's container, if any. */
    osmAt: (at: XY) => string | null;
    onOsmSelect: (id: string) => void;
  },
): DrawingEditor {
  const { points, area, extendFrom, snap } = options;
  const element = surface.container;
  const canvas = surface.canvas;
  const { commit } = options;
  const screen = (point: Point): XY => surface.project(point);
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
  surface.on("move", paint);
  surface.on("resize", paint);
  const hover = window.matchMedia("(hover: hover)").matches;

  // Snapping to OpenStreetMap: off while Alt is held, for a free point.
  let free = false;
  const families = area ? allFamilies : lineFamilies;
  // Snapping's code, if it's in. If not, it's awaited below and the drawing
  // goes unsnapped until it lands, without being drawn again then: a
  // handle held as it lands would otherwise be dropped.
  let kit = snap ? snapLoaded : null;
  const network = (): SnapNetwork | null =>
    snap && !free && kit ? kit.snapSource().network(surface.zoom()) : null;
  const unit = () => pixel(surface.zoom());

  /**
   * A handle on the map: a dot inside a larger reach, so points are easy to
   * grab on touch. On the map once it's put somewhere (`setAt`).
   */
  const handles: SurfaceMarker[] = [];
  const handle = (className: string) => {
    const node = document.createElement("div");
    node.className = className;
    // Out of assistive technology's way, as the drawing's handles were.
    node.setAttribute("role", "presentation");
    node.setAttribute("aria-label", "");
    node.setAttribute("aria-hidden", "true");
    const marker = surface.marker(node);
    handles.push(marker);
    return marker;
  };
  // Where the next point snaps to: a ring on a line, a square on a corner.
  const ring = handle("draw-snap");
  let ringShown = false;
  const showSnap = (spot: Spot | null) => {
    if (!spot) {
      if (ringShown) ring.remove();
      ringShown = false;
      return;
    }
    ring.element.classList.toggle("draw-snap-corner", spot.node !== undefined);
    ring.setAt(toLatLng(spot.at));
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
  const snapHandle = (marker: SurfaceMarker) => {
    const net = network();
    const spot = net && snapTo(net, marker.at());
    if (spot) marker.setAt(toLatLng(spot.at));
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
  const startEditing = (dragging?: SurfaceMarker) => {
    editing = true;
    dragged = true;
    element.classList.add("is-handle-dragging");
    hideRemove();
    showPreview([]);
    // The sides' handles go, but for the one dragged: a marker taken off
    // the map mid-drag stops hearing the drag, and never lets go.
    for (const midpoint of midpoints) if (midpoint !== dragging) midpoint.remove();
  };
  const stopEditing = () => element.classList.remove("is-handle-dragging");
  // Dragged near the map's edge, a handle pans the map along with it.
  let panFrame = 0;
  let panning: { marker: SurfaceMarker; at: XY; moved: () => void } | null = null;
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
    surface.panBy(dx, dy);
    marker.setAt(surface.unproject(at));
    moved();
    panFrame = requestAnimationFrame(autoPan);
  };
  const follow = (marker: SurfaceMarker, moved: () => void) => {
    panning = { marker, at: surface.project(marker.at()), moved };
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
    const vertex = handle("draw-vertex");
    vertex.setAt(point);
    const moved = () => {
      const next = [...points];
      next[index] = vertex.at();
      return next;
    };
    const drag = () => {
      snapHandle(vertex);
      reshape(moved());
    };
    dragHandle(surface, vertex, {
      start() {
        startEditing(vertex);
        hideGhost();
      },
      drag() {
        drag();
        follow(vertex, drag);
      },
      // What's picked stays picked, so drawing goes on.
      end() {
        letGo();
        commit(moved(), [...options.picked()]);
      },
    });
    pressed(vertex.element, ({ shiftKey, ctrlKey, metaKey }) =>
      options.pick?.(index, shiftKey ? "range" : ctrlKey || metaKey ? "toggle" : "one"),
    );
    return vertex;
  });
  /**
   * Touch: by the one point picked, a button that removes it, above it
   * (below near the map's top), kept inside the map's sides. The point
   * before it is picked next, as Delete picks it, so presses go on removing.
   */
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = mapPointRemove;
  remove.setAttribute("aria-label", "Fjern punktet");
  remove.setAttribute("data-draw-remove", "");
  remove.innerHTML = trashIcon;
  const removeMarker = surface.marker(remove);
  let removing: number | null = null;
  const placeRemove = () => {
    if (removing === null) return;
    const [x, y] = screen(points[removing]);
    const half = 22;
    const gap = 13 + 6 + half;
    const width = element.clientWidth;
    const dx = Math.min(Math.max(x, half + 6), width - half - 6) - x;
    const dy = y - gap - half < 6 ? gap : -gap;
    remove.style.translate = `${Math.round(dx)}px ${dy}px`;
  };
  const showRemove = (index: number | null) => {
    if (index === null) {
      if (removing !== null) removeMarker.remove();
      removing = null;
      return;
    }
    removing = index;
    removeMarker.setAt(points[index]);
    placeRemove();
  };
  const hideRemove = () => showRemove(null);
  for (const type of ["pointerdown", "mousedown", "touchstart"] as const)
    remove.addEventListener(type, (event) => event.stopPropagation());
  remove.addEventListener("click", (event) => {
    event.stopPropagation();
    if (removing === null) return;
    const index = removing;
    const next = points.filter((_, i) => i !== index);
    commit(next, next.length ? [Math.max(0, index - 1)] : []);
  });
  surface.on("move", placeRemove);
  surface.on("resize", placeRemove);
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
    return best && { side: best.side, point: surface.unproject(best.spot) };
  };
  // Fine pointers get a handle that slides along the outline under the
  // cursor: click to add a point there, or drag it into place.
  let ghostSide = 0;
  let ghostShown = false;
  const ghost = handle("draw-midpoint");
  const hideGhost = () => {
    if (ghostShown) ghost.remove();
    ghostShown = false;
  };
  const ghostInserted = () => inserted(ghostSide, ghost.at());
  const ghostDrag = () => {
    snapHandle(ghost);
    reshape(ghostInserted());
  };
  dragHandle(surface, ghost, {
    start: () => startEditing(ghost),
    drag() {
      ghostDrag();
      follow(ghost, ghostDrag);
    },
    end() {
      letGo();
      commit(ghostInserted());
    },
  });
  pressed(ghost.element, () => commit(inserted(ghostSide, snappedPoint(ghost.at()))));
  // Touch has no hover, so each side gets a fixed handle at its middle.
  const midpoints: SurfaceMarker[] = [];
  if (!hover)
    for (let side = 0; side < sides; side++) {
      const a = points[side];
      const b = points[(side + 1) % points.length];
      const midpoint = handle("draw-midpoint");
      midpoint.setAt([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
      midpoints.push(midpoint);
      const placedHandle = () => inserted(side, midpoint.at());
      const drag = () => {
        snapHandle(midpoint);
        reshape(placedHandle());
      };
      dragHandle(surface, midpoint, {
        start: () => startEditing(midpoint),
        drag() {
          drag();
          follow(midpoint, drag);
        },
        end() {
          letGo();
          commit(placedHandle());
        },
      });
      pressed(midpoint.element, () => commit(placedHandle()));
    }
  // A railway or road from OpenStreetMap under a point. None while points
  // are picked, which draws (see the candidates' pointer).
  const osmUnder = (at: XY) => options.osmAt(at);
  // A tap on a side adds a point there; on a line from OpenStreetMap, makes
  // it the drawing; anywhere else draws on, or lets what's picked go.
  const click = (at: XY, alt: boolean) => {
    free = alt;
    const spot = near(at);
    const line = spot ? null : osmUnder(at);
    if (spot) commit(inserted(spot.side, snappedPoint(spot.point)));
    else if (line) options.onOsmSelect(line);
    else if (drawing) {
      const { next, last } = extended(placed(surface.unproject(at)).added);
      commit(next, [last]);
    } else if (options.picked().length) options.pick?.(null, "one");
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
      ghost.setAt(spot.point);
      ghostShown = true;
    } else if (!(event.target instanceof Element && event.target.closest(".draw-midpoint"))) hideGhost();
    if (onVertex || spot || !drawing || !onMap || osmUnder(cursor)) {
      showPreview([]);
      showSnap(null);
      return;
    }
    const next = placed(surface.unproject(cursor));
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
    );  return {
    click,
    pick(picked) {
      const set = new Set(picked);
      vertices.forEach((marker, index) => marker.element.classList.toggle("draw-vertex-picked", set.has(index)));
      showRemove(!hover && picked.length === 1 && picked[0] < points.length ? picked[0] : null);
    },
    destroy() {
      disposed = true;
      cancelAnimationFrame(panFrame);
      stopEditing();
      surface.off("move", paint);
      surface.off("resize", paint);
      surface.off("move", placeRemove);
      surface.off("resize", placeRemove);
      element.removeEventListener("mousemove", track);
      element.removeEventListener("mouseleave", leave);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
      unsubscribe();
      for (const marker of handles) marker.remove();
      removeMarker.remove();
      svg.remove();
    },
  };
}
