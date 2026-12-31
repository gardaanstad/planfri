/**
 * The drawing editor on a drawing map, whichever engine draws it (its
 * surface, map-surface.ts): the outline and its handles, where the next
 * point lands, snapping to OpenStreetMap's lines, and presses that draw.
 * Made afresh for every drawing (its points, where it goes on from); the
 * drawing itself is the caller's, changed through `commit`. The tools that
 * make a whole shape at once take its place (map-draw-tools.ts).
 */
import type { Point } from "../lib/data";
import { type Guide, type V, apart, arcDepth, cornerAt, guided, guidesFor, lengthText, planeAt, rounded, stepped } from "../lib/draw-geometry";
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
import { type DrawTool, type FoundShapes, drawOverlay, drawingTool, measureLabel, pathThrough } from "./map-draw-tools";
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
export const loadSnapKit = () =>
  (snapCode ??= import("../lib/osm-snap-source").then(
    (kit) => (snapLoaded = kit),
    (error: unknown) => {
      // Tried again the next time.
      snapCode = null;
      throw error;
    },
  ));

/** How near a drawing that has stepped back the pointer brings it forward, in pixels. */
const wakes = 24;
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

export type DrawingEditor = {
  /** A press on the map's canvas, at a point of it, which draws; Alt held draws free of snapping. */
  click: (at: XY, alt: boolean) => void;
  /** Marks the picked points' handles; on touch, one picked gets a button by it that removes it. */
  pick: (picked: readonly number[]) => void;
  /** Shows what the drawing would become, over it; none again with null. */
  propose: (points: readonly Point[] | null) => void;
  /** Steps back while something along the drawing is edited (`DrawingProps.quiet`). */
  quiet: (on: boolean | "away") => void;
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
    /** Point by point here, or a tool of its own. */
    tool?: DrawTool;
    done?: () => void;
    found?: (found: FoundShapes) => void;
    points: Point[];
    area: boolean;
    /** The point drawing goes on from, or null when not drawing. */
    extendFrom: number | null;
    snap: boolean;
    commit: (next: Point[], picked?: number[]) => void;
    pick?: (index: number | null, how: PointPick) => void;
    picked: () => readonly number[];
    /** Whether the one picked was pressed, not just drawn. */
    roundable: () => boolean;
    /** The OpenStreetMap candidate under a point of the map's container, if any. */
    osmAt: (at: XY) => string | null;
    onOsmSelect: (id: string) => void;
  },
): DrawingEditor {
  if (options.tool && options.tool !== "points") return drawingTool(surface, { ...options, tool: options.tool, kit: snapLoaded });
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
  const { svg, paths } = drawOverlay(surface, ["draw-guide", "draw-shape", "draw-preview", "draw-proposed"]);
  const [guideLines, outline, preview, proposal] = paths;
  const label = measureLabel(surface);
  let shape = points;
  let previewed: Point[] = [];
  let guidesShown: [Point, Point][] = [];
  let proposed: readonly Point[] | null = null;
  const paint = () => {
    const closed = area && shape.length > 2;
    outline.setAttribute("d", pathThrough(shape.map(screen), closed));
    outline.classList.toggle("is-area", closed);
    preview.setAttribute("d", pathThrough(previewed.map(screen), false));
    guideLines.setAttribute("d", guidesShown.map((line) => pathThrough(line.map(screen), false)).join(""));
    proposal.setAttribute("d", proposed ? pathThrough(proposed.map(screen), area && proposed.length > 2) : "");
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
  // Shift held, the next side goes in steps of 15° from the last.
  let steps = false;
  // Worked on a plane at the drawing: metres, with its sides' true angles.
  const plane = planeAt(points[Math.floor(points.length / 2)] ?? surface.unproject([0, 0]));
  const flat = points.map(plane.to);
  const perPixel = () => apart(plane.to(surface.unproject([0, 0])), plane.to(surface.unproject([100, 0]))) / 100;
  /** The guides for a point between `before` and `after`, points of the drawing by index; past an open line's ends there are none. */
  const guidesBetween = (before: number, after: number): Guide[] => {
    const count = points.length;
    const ring = area && count > 1;
    const walk = (from: number, way: 1 | -1) =>
      [0, 1].flatMap((step): V[] => {
        const index = from + way * step;
        if (ring) return count > step + 0 ? [flat[((index % count) + count) % count]] : [];
        return index >= 0 && index < count ? [flat[index]] : [];
      });
    return guidesFor(walk(before, -1), walk(after, 1));
  };
  /** Where a point free of the map's lines falls in line with the drawing's own, and the guides that say so. */
  const lineUp = (at: Point, guides: readonly Guide[]): Point => {
    const hit = free ? null : guided(plane.to(at), guides, (hover ? 7 : 12) * perPixel());
    guidesShown = hit?.lines.map(([a, b]): [Point, Point] => [plane.from(a), plane.from(b)]) ?? [];
    return hit ? plane.from(hit.at) : at;
  };
  const lengthBetween = (a: Point, b: Point) => apart(plane.to(a), plane.to(b));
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
    guidesShown = [];
    const next = backwards ? -1 : (end + 1) % Math.max(points.length, 1);
    if (steps && anchor) {
      const past = points[backwards ? end + 1 : end - 1];
      const way = past && ([plane.to(anchor), plane.to(past)] as const);
      return { added: [plane.from(stepped(plane.to(anchor), plane.to(at), way && [way[0][0] - way[1][0], way[0][1] - way[1][1]]))], spot: null };
    }
    const straightOn = (): { added: Point[]; spot: Spot | null } => {
      if (!anchor) return { added: [at], spot: null };
      // A line's end has neighbours on one side; a ring's gap on both.
      const guides = area && points.length > 1 ? guidesBetween(end, next) : backwards ? guidesBetween(-9, 0) : guidesBetween(end, points.length + 9);
      return { added: [lineUp(at, guides)], spot: null };
    };
    const net = network();
    if (!net) return straightOn();
    const from = anchorSpot(net);
    const spot = snapTo(net, at, from);
    if (!spot) return straightOn();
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
  // A handle being dragged lands on the line under it, else in line with the
  // drawing's own sides, between the points `before` and `after` it.
  const snapHandle = (marker: SurfaceMarker, before: number, after: number) => {
    const net = network();
    const spot = net && snapTo(net, marker.at());
    guidesShown = [];
    if (spot) marker.setAt(toLatLng(spot.at));
    else marker.setAt(lineUp(marker.at(), guidesBetween(before, after)));
    showSnap(spot);
    // How long the sides either side of it now are.
    const count = points.length;
    const beside = [before, after].map((index) => (area ? points[((index % count) + count) % count] : points[index]) as Point | undefined);
    label.show(beside.flatMap((point) => (point ? [lengthText(lengthBetween(marker.at(), point))] : [])).join(" · "), screen(marker.at()));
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
    hideRound();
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
    guidesShown = [];
    label.show(undefined);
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
    // One of several picked takes them all along, their shape kept.
    const along = () => {
      const picked = options.picked();
      return picked.length > 1 && picked.includes(index) ? picked : [index];
    };
    const moved = () => {
      const next = [...points];
      const [from, to] = [toWorld(point), toWorld(vertex.at())];
      for (const one of along()) {
        const [x, y] = toWorld(points[one]);
        next[one] = one === index ? vertex.at() : toLatLng([x + to[0] - from[0], y + to[1] - from[1]]);
      }
      return next;
    };
    const drag = () => {
      const group = along();
      if (group.length > 1) {
        const next = moved();
        for (const one of group) if (one !== index) vertices[one].setAt(next[one]);
      } else snapHandle(vertex, index - 1, index + 1);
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
    // Clear of the handle that rounds the corner, which lies inside it.
    const dy = y - gap - half < 6 || (rounding && rounding.inward[1] > 0.4) ? gap : -gap;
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
  /**
   * By the one corner picked, inside it: a handle that rounds it as it's
   * pulled further in, the arc running into both its sides.
   */
  const inset = hover ? 26 : 40;
  const round = handle("draw-round");
  let rounding: { index: number; inward: V; turn: number; most: number; radius: number } | null = null;
  const placeRound = () => {
    if (!rounding) return;
    const { index, inward, turn, radius } = rounding;
    const out = inset * perPixel() + radius * arcDepth(turn);
    round.setAt(plane.from([flat[index][0] + inward[0] * out, flat[index][1] + inward[1] * out]));
  };
  const hideRound = () => {
    if (rounding) round.remove();
    rounding = null;
  };
  const showRound = (index: number | null) => {
    hideRound();
    const corner = index === null ? null : cornerAt(flat, index, area && points.length > 2);
    // One between sides too short to round (an arc's own points) has no handle.
    if (index === null || !corner || corner.most * Math.tan(corner.turn / 2) < 14 * perPixel()) return;
    rounding = { index, ...corner, radius: 0 };
    placeRound();
  };
  surface.on("moveend", placeRound);
  dragHandle(surface, round, {
    start() {
      editing = true;
      dragged = true;
      element.classList.add("is-handle-dragging");
      hideRemove();
      hideGhost();
      showPreview([]);
    },
    drag() {
      if (!rounding) return;
      const at = plane.to(round.at());
      const from = flat[rounding.index];
      const deep = (at[0] - from[0]) * rounding.inward[0] + (at[1] - from[1]) * rounding.inward[1] - inset * perPixel();
      rounding.radius = Math.min(rounding.most, Math.max(0, deep / arcDepth(rounding.turn)));
      placeRound();
      reshape(rounded(flat, rounding.index, rounding.radius, area && points.length > 2).map(plane.from));
      label.show(`radius ${lengthText(rounding.radius)}`, screen(round.at()));
    },
    end() {
      stopEditing();
      label.show(undefined);
      if (rounding && rounding.radius > 0.3) commit(rounded(flat, rounding.index, rounding.radius, area && points.length > 2).map(plane.from), []);
      else {
        editing = false;
        reshape(points);
        if (rounding) showRound(rounding.index);
      }
    },
  });
  pressed(round.element, () => {});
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
  // Something along the drawing is edited: it's thin and without its points,
  // unless the pointer is by it.
  let quiet: boolean | "away" = false;
  let awake = false;
  const settle = () => {
    element.classList.toggle("is-line-quiet", Boolean(quiet) && !awake);
    element.classList.toggle("is-line-away", quiet === "away");
  };
  const beside = (cursor: XY) => {
    const at = points.map(screen);
    return at.some((a, i) => {
      const b = at[i + 1] ?? (area ? at[0] : a);
      const [x, y] = closestOnSegment(cursor, a, b);
      return Math.hypot(cursor[0] - x, cursor[1] - y) <= wakes;
    });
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
    snapHandle(ghost, ghostSide, ghostSide + 1);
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
        snapHandle(midpoint, side, side + 1);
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
  /**
   * Handles on top of each other can't be pressed: each has room of its own,
   * the picked, the ends and the sharpest corners first, and the rest are
   * there again further in. A side too short for a handle on it has none.
   */
  const weights = points.map((point, i) => {
    if (!area && (i === 0 || i === points.length - 1)) return 10;
    const [a, b] = [flat[(i - 1 + flat.length) % flat.length], flat[(i + 1) % flat.length]];
    return Math.abs(Math.atan2((flat[i][0] - a[0]) * (b[1] - flat[i][1]) - (flat[i][1] - a[1]) * (b[0] - flat[i][0]), (flat[i][0] - a[0]) * (b[0] - flat[i][0]) + (flat[i][1] - a[1]) * (b[1] - flat[i][1])));
  });
  const room = hover ? 13 : 22;
  const thin = () => {
    const picked = new Set(options.picked());
    const at = points.map(screen);
    const kept: XY[] = [];
    for (const index of points.map((_, i) => i).sort((a, b) => Number(picked.has(b)) - Number(picked.has(a)) || weights[b] - weights[a])) {
      const [x, y] = at[index];
      const fits = picked.has(index) || kept.every(([kx, ky]) => Math.hypot(kx - x, ky - y) >= room);
      if (fits) kept.push(at[index]);
      vertices[index].element.classList.toggle("is-crowded", !fits);
    }
    midpoints.forEach((midpoint, side) => {
      const [a, b] = [at[side], at[(side + 1) % at.length]];
      midpoint.element.classList.toggle("is-crowded", Math.hypot(a[0] - b[0], a[1] - b[1]) < room * 2.2);
    });
  };
  thin();
  surface.on("moveend", thin);
  // A railway or road from OpenStreetMap under a point. None while points
  // are picked, which draws (see the candidates' pointer).
  const osmUnder = (at: XY) => options.osmAt(at);
  // A tap on a side adds a point there; on a line from OpenStreetMap, makes
  // it the drawing; anywhere else draws on, or lets what's picked go.
  const click = (at: XY, alt: boolean) => {
    // Stepped back, a press on it (on touch, where nothing hovers) only brings it forward.
    if (quiet && !awake) {
      if (quiet !== "away" && beside(at)) options.pick?.(null, "one");
      return;
    }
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
    free = event.altKey;
    steps = event.shiftKey;
    trail(event);
  };
  const trail = (event: MouseEvent) => {
    pointer = event;
    if (editing) return;
    const box = element.getBoundingClientRect();
    const cursor: XY = [event.clientX - box.left, event.clientY - box.top];
    const onVertex = event.target instanceof Element && event.target.closest(".draw-vertex");
    // A street's mark lies over the line, with its own hold.
    const onMark = event.target instanceof Element && event.target.closest(".street-cut");
    const onMap = event.target === canvas || event.target === svg || svg.contains(event.target as Node);
    awake = quiet !== "away" && hover && !onMark && beside(cursor);
    settle();
    const spot = hover && !onVertex && !onMark && (awake || !quiet) ? near(cursor) : null;
    if (spot) {
      ghostSide = spot.side;
      ghost.setAt(spot.point);
      ghostShown = true;
    } else if (!(event.target instanceof Element && event.target.closest(".draw-midpoint"))) hideGhost();
    if (onVertex || spot || !drawing || !onMap || osmUnder(cursor)) {
      guidesShown = [];
      showPreview([]);
      showSnap(null);
      label.show(undefined);
      return;
    }
    const next = placed(surface.unproject(cursor));
    showSnap(next.spot);
    const last = points[end];
    // How far it goes on, by the way it goes.
    label.show(last && lengthText([last, ...next.added].reduce((sum, point, i, all) => (i ? sum + lengthBetween(point, all[i - 1]) : 0), 0)), cursor);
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
    awake = false;
    settle();
    guidesShown = [];
    showPreview([]);
    hideGhost();
    showSnap(null);
    label.show(undefined);
  };
  // Pressing or letting go of Alt shows at once where a click lands.
  const key = (event: KeyboardEvent) => {
    if (event.key !== "Alt" && event.key !== "Shift") return;
    const down = event.type === "keydown";
    if (event.key === "Alt") free = down;
    else steps = down;
    if (!pointer) return;
    // Alone, Alt would move focus to the browser's menu.
    if (event.key === "Alt") event.preventDefault();
    trail(pointer);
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
  return {
    click,
    pick(picked) {
      const set = new Set(picked);
      vertices.forEach((marker, index) => marker.element.classList.toggle("draw-vertex-picked", set.has(index)));
      thin();
      const only = picked.length === 1 && picked[0] < points.length ? picked[0] : null;
      showRound(options.roundable() ? only : null);
      showRemove(hover ? null : only);
    },
    propose(list) {
      proposed = list;
      svg.classList.toggle("is-proposing", list !== null);
      paint();
    },
    quiet(on) {
      quiet = on;
      settle();
    },
    destroy() {
      disposed = true;
      cancelAnimationFrame(panFrame);
      stopEditing();
      element.classList.remove("is-line-quiet", "is-line-away");
      surface.off("move", paint);
      surface.off("resize", paint);
      surface.off("move", placeRemove);
      surface.off("resize", placeRemove);
      surface.off("moveend", placeRound);
      surface.off("moveend", thin);
      label.remove();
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
