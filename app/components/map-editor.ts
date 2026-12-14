/**
 * The drawing editor on a drawing map: the outline and its handles, where
 * the next point lands, snapping to OpenStreetMap's lines, and presses that
 * draw. Made afresh for every drawing (its points, where it goes on from);
 * the drawing itself is the caller's, changed through `commit`.
 */
import maplibregl from "maplibre-gl";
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
import { closestOnSegment, type XY, zoomOf } from "./map-view";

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
function worldView(map: maplibregl.Map, pad = 0): [WorldXY, WorldXY] {
  const bounds = map.getBounds();
  const dy = (bounds.getNorth() - bounds.getSouth()) * pad;
  const dx = (bounds.getEast() - bounds.getWest()) * pad;
  return [
    toWorld([bounds.getNorth() + dy, bounds.getWest() - dx]),
    toWorld([bounds.getSouth() - dy, bounds.getEast() + dx]),
  ];
}

/** Snapping's lines for the view, loaded as the map moves; reports whether they're in. */
export function followSnapLines(
  map: maplibregl.Map,
  kit: SnapKit,
  outlines: boolean,
  onStatus: (status: SnapStatus) => void,
) {
  const source = kit.snapSource();
  const report = () => onStatus(source.status(worldView(map), zoomOf(map), outlines));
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
}

/** An SVG path through points on the map's container, closed or not. */
const pathThrough = (points: XY[], closed: boolean) =>
  points.length
    ? `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}${closed ? "Z" : ""}`
    : "";

export type DrawingEditor = {
  /** A press on the map's canvas, which draws. */
  click: (event: maplibregl.MapMouseEvent) => void;
  /** Marks the picked points' handles. */
  pick: (picked: readonly number[]) => void;
  destroy: () => void;
};

export function drawingEditor(
  map: maplibregl.Map,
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
  const element = map.getContainer();
  const canvas = map.getCanvas();
  const { commit } = options;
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
      commit(moved(), [...options.picked()]);
    });
    pressed(vertex.getElement(), ({ shiftKey, ctrlKey, metaKey }) =>
      options.pick?.(index, shiftKey ? "range" : ctrlKey || metaKey ? "toggle" : "one"),
    );
    return vertex;
  });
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
  const osmUnder = (at: XY) => options.osmAt(at);
  // A tap on a side adds a point there; on a line from OpenStreetMap, makes
  // it the drawing; anywhere else draws on, or lets what's picked go.
  const click = (event: maplibregl.MapMouseEvent) => {
    free = event.originalEvent.altKey;
    const at: XY = [event.point.x, event.point.y];
    const spot = near(at);
    const line = spot ? null : osmUnder(at);
    if (spot) commit(inserted(spot.side, snappedPoint(spot.point)));
    else if (line) options.onOsmSelect(line);
    else if (drawing) {
      const { next, last } = extended(placed(pointOfLngLat(event.lngLat)).added);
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
    );  return {
    click,
    pick(picked) {
      const set = new Set(picked);
      vertices.forEach((marker, index) => marker.getElement().classList.toggle("draw-vertex-picked", set.has(index)));
    },
    destroy() {
      disposed = true;
      cancelAnimationFrame(panFrame);
      stopEditing();
      map.off("move", paint);
      map.off("resize", paint);
      element.removeEventListener("mousemove", track);
      element.removeEventListener("mouseleave", leave);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
      unsubscribe();
      for (const marker of handles) marker.remove();
      svg.remove();
    },
  };
}
