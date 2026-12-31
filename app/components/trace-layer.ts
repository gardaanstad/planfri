/**
 * What's laid under a map drawing on its map (trace-store.ts): the picture,
 * over the map and under what's drawn, moved with it by one matrix; and,
 * while its own tool is in hand, the pins that lay it there, pulled from
 * where a spot of it lies to where that is on the map.
 */
import "./trace.css";
import type { Point } from "../lib/data";
import { type TracePin, mostPins, pixelAt, spotAt } from "../lib/map-drawing/tracing";
import { worldOf } from "../lib/street-line";
import { mapPointRemove, tracePin } from "../lib/ui";
import type { MapSurface, SurfaceMarker } from "./map-surface";
import type { XY } from "./map-view";
import { onTrace, pinTrace, traceState } from "./trace-store";

/** How far the pointer goes before a press is a drag, in pixels, and how far from a pin the middle of the button that takes it out stands. */
const [slop, beside] = [3, 40];

export function traceLayer(surface: MapSurface, projectId: string, { lines, misses }: { /** What it lies under. */ lines: Element | null; /** Draws from each pin to where its spot of the picture lies. */ misses: (pairs: [Point, Point][]) => void }) {
  const picture = document.createElement("img");
  picture.className = "trace-picture";
  picture.alt = "";
  picture.draggable = false;
  if (lines) lines.before(picture);
  else surface.canvas.after(picture);
  let placing = false;
  let picked: number | undefined;
  let held: number | undefined;
  let pins: { element: HTMLButtonElement; marker: SurfaceMarker }[] = [];
  const trash = document.createElement("button");
  trash.type = "button";
  trash.className = mapPointRemove;
  trash.setAttribute("aria-label", "Fjern nåla");
  trash.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 11v6M14 11v6M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';
  trash.addEventListener("click", () => takeOut());
  let trashAt: SurfaceMarker | undefined;

  const now = () => traceState(projectId).trace;
  const place = () => {
    const trace = now();
    picture.hidden = !trace || Boolean(trace.hidden && !placing);
    if (!trace || picture.hidden) return;
    picture.style.setProperty("--trace-strength", String(trace.strength));
    const { scale, left, top } = surface.view();
    const [[x, y], [rx, ry], [dx, dy]] = [trace.laid.corner, trace.laid.right, trace.laid.down].map(worldOf);
    const { width, height } = trace.size;
    picture.style.transform = `matrix(${[(rx - x) / width, (ry - y) / width, (dx - x) / height, (dy - y) / height].map((part) => part * scale).join()},${x * scale - left},${y * scale - top})`;
  };
  const local = ({ clientX, clientY }: PointerEvent): XY => {
    const box = surface.canvas.getBoundingClientRect();
    return [clientX - box.left, clientY - box.top];
  };
  const moved = (index: number, at: Point): TracePin[] => now()!.pins.map((pin, i) => (i === index ? { ...pin, at } : pin));

  function pinElement(index: number) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = tracePin;
    element.dataset.tracePin = "";
    // A pin's the map's to neither pan nor press.
    for (const type of ["mousedown", "touchstart"] as const) element.addEventListener(type, (event) => event.stopPropagation());
    element.addEventListener("pointerdown", (event) => {
      event.stopPropagation();
      if (event.button !== 0 || !event.isPrimary) return;
      const [from, start] = [local(event), surface.project(now()!.pins[index].at)];
      element.setPointerCapture(event.pointerId);
      const move = (event: PointerEvent) => {
        const [x, y] = local(event);
        if (held === undefined && Math.hypot(x - from[0], y - from[1]) < slop) return;
        held = picked = index;
        // Kept where it was taken hold of, so a finger's edge moves it as well as its middle.
        pinTrace(projectId, moved(index, surface.unproject([start[0] + x - from[0], start[1] + y - from[1]])));
      };
      const end = () => {
        element.removeEventListener("pointermove", move);
        if (held === undefined) picked = picked === index ? undefined : index;
        held = undefined;
        lay();
      };
      element.addEventListener("pointermove", move);
      element.addEventListener("pointerup", end, { once: true });
      element.addEventListener("pointercancel", end, { once: true });
    });
    element.addEventListener("click", (event) => event.stopPropagation());
    element.addEventListener("focus", () => {
      if (element.matches(":focus-visible") && picked !== index) {
        picked = index;
        lay();
      }
    });
    element.addEventListener("keydown", (event) => {
      const step = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (step) {
        const [x, y] = surface.project(now()!.pins[index].at);
        const by = event.shiftKey ? 10 : 1;
        pinTrace(projectId, moved(index, surface.unproject([x + step[0] * by, y + step[1] * by])));
      } else if (event.key === "Enter" || event.key === " ") {
        picked = picked === index ? undefined : index;
        lay();
      } else return;
      event.preventDefault();
      event.stopPropagation();
    });
    return element;
  }
  function takeOut() {
    const trace = now();
    if (!trace || picked === undefined) return;
    const index = picked;
    picked = undefined;
    const next = trace.pins.filter((_, i) => i !== index);
    pinTrace(projectId, next);
    // The keyboard goes on from the one before, else from the map.
    (pins[Math.min(index, next.length - 1)]?.element ?? surface.canvas).focus({ preventScroll: true });
  }
  /** The pins and what's beside them, as they are now. */
  function lay() {
    place();
    const trace = placing ? now() : undefined;
    const all = trace?.pins ?? [];
    if (picked !== undefined && picked >= all.length) picked = undefined;
    while (pins.length > all.length) pins.pop()!.marker.remove();
    while (pins.length < all.length) {
      const element = pinElement(pins.length);
      pins.push({ element, marker: surface.marker(element) });
    }
    pins.forEach(({ element, marker }, i) => {
      marker.setAt(all[i].at);
      element.setAttribute("aria-label", `Nål ${i + 1}${trace!.off[i] >= 0.5 && all.length > 2 ? `, bommer med ${metres(trace!.off[i])}` : ""}`);
      element.setAttribute("aria-pressed", String(picked === i));
    });
    misses(trace && all.length > 2 ? all.map(({ px, at }) => [at, spotAt(trace.laid, trace.size, px)]) : []);
    if (picked === undefined || held !== undefined || !trace) {
      trashAt?.remove();
      trashAt = undefined;
      return;
    }
    (trashAt ??= surface.marker(trash)).setAt(all[picked].at);
    // Under it where there's no room over it.
    trash.style.translate = `0px ${surface.project(all[picked].at)[1] < beside * 2 ? beside : -beside}px`;
  }
  const show = () => {
    const url = now()?.url ?? "";
    if (picture.getAttribute("src") !== url) {
      if (url) picture.src = url;
      else picture.removeAttribute("src");
    }
    lay();
  };
  const stop = onTrace(show);
  surface.on("move", place);
  surface.on("resize", place);
  show();
  return {
    /** Whether its own tool is in hand: only then are there pins. */
    placing(on: boolean) {
      if (placing === on) return;
      placing = on;
      picked = undefined;
      lay();
    },
    /** A press on the map: a pin on that spot of the picture, to be pulled to where it is. */
    press(at: XY) {
      const trace = now();
      if (!trace) return;
      const point = surface.unproject(at);
      const px = pixelAt(trace.laid, trace.size, point);
      if (!px || trace.pins.length >= mostPins) {
        picked = undefined;
        return lay();
      }
      picked = trace.pins.length;
      pinTrace(projectId, [...trace.pins, { px, at: point }]);
    },
    /** Takes out the pin picked; false where none is. */
    takeOut() {
      if (picked === undefined) return false;
      takeOut();
      return true;
    },
    remove() {
      stop();
      surface.off("move", place);
      surface.off("resize", place);
      for (const { marker } of pins) marker.remove();
      pins = [];
      trashAt?.remove();
      picture.remove();
    },
  };
}
/** How far off a pin is, in a few letters: "0,8 m", "14 m". */
export const metres = (off: number) => (off < 10 ? `${off.toFixed(1).replace(".", ",")} m` : `${Math.round(off)} m`);
