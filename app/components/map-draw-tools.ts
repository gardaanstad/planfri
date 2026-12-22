/**
 * The drawing tools that make a whole shape at once, on the map in place of
 * the points' editor (map-editor.ts) while one is chosen: a rectangle or a
 * circle by two spots, a line or an outline drawn by hand, and the shapes the
 * map has already (a building, a block between the streets). Each ends
 * with the drawing handed to `commit`, as the editor's own changes are.
 */
import type { Point } from "../lib/data";
import { type V, apart, circle, inset, lengthText, planeAt, rectangle, redrawn, ringArea, tidied } from "../lib/draw-geometry";
import { type MapArea, type SnapNetwork, type XY as WorldXY, allFamilies, lineFamilies, pixel, simplifyWorld, toLatLng, toWorld } from "../lib/osm-snap";
import type { SnapKit } from "./map-editor";
import type { MapSurface, SurfaceMarker } from "./map-surface";
import type { XY } from "./map-view";

/** How a drawing is made: point by point, or one of these. */
export type DrawTool = "points" | "rectangle" | "circle" | "freehand" | "map";

/** A shape the map has where it was pressed. */
export type MapShape = { kind: MapArea["kind"] | "block" | "plot"; /** What sort of ground it is. */ sort?: string; points: Point[] };
export type FoundShapes = { at: Point; shapes: MapShape[] };

/** How far round a spot its block's streets are looked for, in metres. */
const blockReach = 600;
/** How far a drawing stays in from the middle of a street of each rank: past its kerb. */
const kerbs = [3, 3, 5.5, 8];

/** An SVG path through points on the map's container, closed or not. */
export const pathThrough = (points: readonly XY[], closed: boolean) =>
  points.length ? `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}${closed ? "Z" : ""}` : "";

/** What's drawn over the map while drawing, following it frame by frame: `paint` lays its paths, by class. */
export function drawOverlay(surface: MapSurface, classes: readonly string[]) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "draw-overlay");
  svg.setAttribute("aria-hidden", "true");
  const paths = classes.map((name) => {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("class", name);
    svg.append(path);
    return path;
  });
  surface.canvas.after(svg);
  return { svg, paths };
}

/** A small label by the pointer, or a spot, saying how long or large what's drawn is. */
export function measureLabel(surface: MapSurface) {
  const label = document.createElement("div");
  label.className = "draw-measure";
  label.setAttribute("aria-hidden", "true");
  label.hidden = true;
  surface.container.append(label);
  return {
    show(text: string | undefined, [x, y]: XY = [0, 0]) {
      label.hidden = !text;
      if (!text) return;
      label.textContent = text;
      // Kept inside the map, on the pointer's other side by its edges.
      const { width, height } = surface.view();
      label.style.translate = `${x > width - 110 ? `calc(${x - 14}px - 100%)` : `${x + 16}px`} ${y > height - 50 ? `${y - 40}px` : `${y + 16}px`}`;
    },
    remove: () => label.remove(),
  };
}

/** The ways the map runs by a spot, as directions east and north; none by nothing. */
function streetWay(net: SnapNetwork | null, at: Point, reach: number): V | undefined {
  const way = net?.heading(toWorld(at), reach, allFamilies);
  return way ? [way[0], -way[1]] : undefined;
}

export type ToolOptions = {
  tool: Exclude<DrawTool, "points">;
  points: Point[];
  area: boolean;
  snap: boolean;
  kit: SnapKit | null;
  commit: (next: Point[], picked?: number[]) => void;
  /** A tool that makes one shape has made it. */
  done?: () => void;
  /** The map's own shapes where it was pressed, for the caller to take one of. */
  found?: (found: FoundShapes) => void;
};

/** The shapes the map has at a spot, the likeliest to be meant first. */
export function shapesAt(net: SnapNetwork | null, at: Point): MapShape[] {
  if (!net) return [];
  const plane = planeAt(at);
  const here = toWorld(at);
  const shapes = net.areasAt(here).map(({ kind, sort, ring }): MapShape => ({ kind, sort, points: ring.map(toLatLng) }));
  const metre = Math.abs(toWorld(plane.from([1, 0]))[0] - here[0]);
  const block = net.enclosing(here, blockReach * metre);
  if (block) {
    const line = block.ring.map((point) => plane.to(toLatLng(point)));
    const ring = inset(line, block.ranks.map((rank) => kerbs[rank] ?? kerbs[1]));
    if (Math.abs(ringArea(ring)) > 150) shapes.push({ kind: "block", points: ring.map(plane.from) });
  }
  // One of each: the smallest building or ground the spot is in. A building,
  // then ground of its own, then the block; water last.
  const order: MapShape["kind"][] = ["building", "ground", "block", "water"];
  return order.flatMap((kind) => shapes.find((shape) => shape.kind === kind) ?? []);
}

export function drawingTool(surface: MapSurface, options: ToolOptions) {
  const { tool, points, area } = options;
  const { container, canvas } = surface;
  const { svg, paths } = drawOverlay(surface, ["draw-shape", "draw-shape", "draw-guide"]);
  const [behind, made, guide] = paths;
  const label = measureLabel(surface);
  const project = (list: readonly Point[]) => list.map((point) => surface.project(point));
  const hover = window.matchMedia("(hover: hover)").matches;

  /** What's being made, as drawn so far; the drawing it takes the place of stands faint behind. */
  let shown: Point[] = [];
  let reaching: Point[] = [];
  const paint = () => {
    behind.setAttribute("d", pathThrough(project(points), area && points.length > 2));
    behind.classList.toggle("is-area", area && points.length > 2);
    behind.classList.toggle("is-behind", shown.length > 0);
    const closed = area && shown.length > 2 && tool !== "freehand";
    made.setAttribute("d", pathThrough(project(shown), closed));
    made.classList.toggle("is-area", closed);
    guide.setAttribute("d", pathThrough(project(reaching), false));
  };
  const show = (list: Point[], from: Point[] = []) => {
    shown = list;
    reaching = from;
    paint();
  };
  paint();
  surface.on("move", paint);
  surface.on("resize", paint);

  const unit = () => pixel(surface.zoom());
  const network = () => (options.kit ? options.kit.snapSource().network(surface.zoom()) : null);
  /** Metres to a pixel where the map is. */
  const metres = (plane: ReturnType<typeof planeAt>) => apart(plane.to(surface.unproject([0, 0])), plane.to(surface.unproject([100, 0]))) / 100;
  const snapped = (at: Point, free: boolean): Point => {
    const spot = options.snap && !free ? network()?.nearest(toWorld(at), (hover ? 12 : 22) * unit(), { families: allFamilies }) : null;
    return spot ? toLatLng(spot.at) : at;
  };
  const local = ({ clientX, clientY }: MouseEvent): XY => {
    const box = container.getBoundingClientRect();
    return [clientX - box.left, clientY - box.top];
  };

  // ------------------------------------------------- a shape by two spots
  let first: { at: Point; dot: SurfaceMarker; along?: V } | null = null;
  const between = (to: Point): { points: Point[]; text: string } => {
    const plane = planeAt(first!.at);
    const b = plane.to(to);
    if (tool === "circle") return { points: circle([0, 0], b).map(plane.from), text: `radius ${lengthText(apart([0, 0], b))}` };
    const ring = rectangle([0, 0], b, first!.along);
    return { points: ring.map(plane.from), text: `${lengthText(apart(ring[0], ring[1]))} × ${lengthText(apart(ring[1], ring[2]))}` };
  };
  const press = (at: XY, free: boolean) => {
    const spot = snapped(surface.unproject(at), free);
    if (!first) {
      const node = document.createElement("div");
      node.className = "draw-vertex draw-vertex-first";
      node.setAttribute("aria-hidden", "true");
      const dot = surface.marker(node);
      dot.setAt(spot);
      // Set the way the nearest street or wall runs, as what's built there is.
      const along = tool === "rectangle" && !free ? streetWay(network(), spot, 120 * unit()) : undefined;
      first = { at: spot, dot, along };
      return;
    }
    const { points: ring } = between(spot);
    const plane = planeAt(first.at);
    // The second press of a double click, or a slip: nothing's been drawn yet.
    if (Math.abs(ringArea(ring.map(plane.to))) < (6 * metres(plane)) ** 2) return;
    options.commit(ring, []);
    options.done?.();
  };

  // --------------------------------------------------------- the map's own
  const pointed = (at: XY) => shapesAt(network(), surface.unproject(at))[0];

  // -------------------------------------------------------------- by hand
  /** Where on the drawing's own line a spot lies, if on it: which side, and how far along that. */
  const onDrawing = (at: XY, reach: number) => {
    const sides = points.length < 2 ? 0 : area && points.length > 2 ? points.length : points.length - 1;
    let best: { side: number; share: number; off: number } | null = null;
    for (let side = 0; side < sides; side++) {
      const [a, b] = [surface.project(points[side]), surface.project(points[(side + 1) % points.length])];
      const d: XY = [b[0] - a[0], b[1] - a[1]];
      const share = Math.max(0, Math.min(1, ((at[0] - a[0]) * d[0] + (at[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1)));
      const off = Math.hypot(at[0] - a[0] - d[0] * share, at[1] - a[1] - d[1] * share);
      if (off <= reach && (!best || off < best.off)) best = { side, share, off };
    }
    return best && best.side + best.share;
  };
  /** The stroke as it's kept: along the map's lines where it followed one, and clean where it didn't. */
  const kept = (stroke: Point[], free: boolean, closes: boolean): Point[] => {
    const plane = planeAt(stroke[0]);
    const grain = 2.5 * metres(plane);
    const net = options.snap && !free ? network() : null;
    const pieces = net?.traced(stroke.map(toWorld), (hover ? 11 : 18) * unit(), area ? allFamilies : lineFamilies) ?? [{ points: stroke.map(toWorld), along: false }];
    const flat = (list: readonly WorldXY[]) => list.map((point) => plane.to(toLatLng(point)));
    if (pieces.length === 1 && !pieces[0].along) return tidied(flat(pieces[0].points), closes, grain * (closes ? 1.5 : 1)).map(plane.from);
    const joined = pieces.flatMap((piece, i): Point[] => {
      const list = piece.along ? simplifyWorld(piece.points, unit() / 2).map(toLatLng) : tidied(flat(piece.points), false, grain).map(plane.from);
      return i ? list.slice(1) : list;
    });
    return joined;
  };
  const draw = (stroke: Point[], free: boolean) => {
    const reach = hover ? 14 : 24;
    const [from, to] = [onDrawing(surface.project(stroke[0]), reach), onDrawing(surface.project(stroke[stroke.length - 1]), reach)];
    const count = points.length;
    // From one spot on the drawing to another: that stretch of it, drawn over.
    // One that goes round most of what an area is, though, is it drawn anew.
    const plane = planeAt(points[0] ?? stroke[0]);
    const anew = area && Math.abs(ringArea(stroke.map(plane.to))) > Math.abs(ringArea(points.map(plane.to))) / 2;
    if (from !== null && to !== null && Math.abs(from - to) > 0.02 && !anew) {
      const over = kept(stroke, free, false).map(plane.to);
      return options.commit(redrawn(points.map(plane.to), from, to, over, area).map(plane.from), []);
    }
    // On from an end of a line, either way.
    if (!area && from !== null && count > 1 && (from < 0.02 || from > count - 1.02)) {
      const list = kept([from < 0.02 ? points[0] : points[count - 1], ...stroke.slice(1)], free, false);
      return options.commit(from < 0.02 ? [...list.slice(1).reverse(), ...points] : [...points, ...list.slice(1)], []);
    }
    const list = kept(stroke, free, area);
    if (list.length >= (area ? 3 : 2)) options.commit(list, []);
  };
  let stroke: { pointer: number; points: Point[]; last: XY; free: boolean; /** Where it is on the page, and on what. */ now: PointerEvent; on: Element } | null = null;
  let handing = false;
  const cancel = () => {
    stroke = null;
    show([]);
  };
  const down = (event: PointerEvent) => {
    if (tool !== "freehand" || handing || !(event.target === canvas || canvas.contains(event.target as Node))) return;
    // A second finger moves the map: what was begun is let go, and the map
    // told of the first finger, which it hasn't heard of.
    if (stroke) {
      const { now, on } = stroke;
      cancel();
      handing = true;
      const { pointerId, pointerType, isPrimary, clientX, clientY } = now;
      on.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerId, pointerType, isPrimary, clientX, clientY, button: 0, buttons: 1 }));
      handing = false;
      return;
    }
    if (event.button !== 0) return;
    event.stopPropagation();
    const at = local(event);
    stroke = { pointer: event.pointerId, points: [surface.unproject(at)], last: at, free: event.altKey, now: event, on: event.target as Element };
  };
  // MapLibre's map listens for these beside the pointer's: held from it while
  // a stroke is drawn. Nor is it a scroll to the browser, which would take a
  // tap just after it for stopping one, and swallow it.
  const hold = (event: Event) => {
    const touch = window.TouchEvent && event instanceof TouchEvent;
    if (!stroke || (touch && event.touches.length > 1)) return;
    event.stopPropagation();
    if (touch && event.cancelable) event.preventDefault();
  };
  const move = (event: PointerEvent) => {
    if (!stroke || event.pointerId !== stroke.pointer) return;
    event.stopPropagation();
    stroke.now = event;
    // Every spot the pointer passed since the last frame, for a fast hand.
    for (const one of event.getCoalescedEvents?.() ?? [event]) {
      const at = local(one.clientX || one.clientY ? one : event);
      if (Math.hypot(at[0] - stroke.last[0], at[1] - stroke.last[1]) < 3) continue;
      stroke.last = at;
      stroke.points.push(surface.unproject(at));
    }
    show(stroke.points);
  };
  const up = (event: PointerEvent) => {
    if (!stroke || event.pointerId !== stroke.pointer) return;
    const { points: list, free } = stroke;
    cancel();
    if (event.type === "pointerup" && list.length > 3) draw(list, free || event.altKey);
  };

  // --------------------------------------------------------------- pointer
  const track = (event: MouseEvent) => {
    if (!hover || tool === "freehand") return;
    const at = local(event);
    if (tool === "map") {
      const shape = pointed(at);
      return show(shape?.points ?? []);
    }
    if (!first) return;
    const { points: ring, text } = between(snapped(surface.unproject(at), event.altKey));
    show(ring, tool === "circle" ? [first.at, surface.unproject(at)] : []);
    label.show(text, at);
  };
  // One look a frame, however often the pointer moves.
  let frame = 0;
  let latest: MouseEvent | null = null;
  const moved = (event: MouseEvent) => {
    latest = event;
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      if (latest) track(latest);
    });
  };
  const leave = () => {
    latest = null;
    show([]);
    label.show(undefined);
  };
  container.addEventListener("mousemove", moved);
  container.addEventListener("mouseleave", leave);
  container.addEventListener("pointerdown", down, true);
  container.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", up, true);
  for (const type of ["mousedown", "touchstart", "touchmove"] as const) container.addEventListener(type, hold, { capture: true, passive: false });
  container.classList.add(`is-tool-${tool}`);
  // Lines come in as they load: what's pointed at is looked up again.
  const unsubscribe = options.kit?.snapSource().subscribe(() => latest && moved(latest)) ?? (() => {});

  return {
    click(at: XY, alt: boolean) {
      if (tool === "map") options.found?.({ at: surface.unproject(at), shapes: shapesAt(network(), surface.unproject(at)) });
      else if (tool !== "freehand") press(at, alt);
    },
    pick() {},
    propose() {},
    quiet() {},
    destroy() {
      cancelAnimationFrame(frame);
      unsubscribe();
      surface.off("move", paint);
      surface.off("resize", paint);
      container.removeEventListener("mousemove", moved);
      container.removeEventListener("mouseleave", leave);
      container.removeEventListener("pointerdown", down, true);
      container.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      for (const type of ["mousedown", "touchstart", "touchmove"] as const) container.removeEventListener(type, hold, true);
      container.classList.remove(`is-tool-${tool}`);
      first?.dot.remove();
      label.remove();
      svg.remove();
    },
  };
}
