/**
 * A tooltip over the map, pointing down at a point on it from above: a
 * project's or group's name, the lines under the pointer. It rides along as
 * the map moves, and takes no pointer. Shaped by its class: `project-tooltip`
 * or `transit-tip` (project-map.css, transit-map.css).
 */
import type maplibregl from "maplibre-gl";
import type { Point } from "../lib/data";

/** How far the arrow reaches below the box. */
const arrow = 6;

export type MapTooltip = ReturnType<typeof mapTooltip>;

let made = 0;

export function mapTooltip(
  map: maplibregl.Map,
  { className, offset = -10, opacity = 1 }: { className: string; offset?: number; opacity?: number },
) {
  const element = document.createElement("div");
  element.className = `map-tooltip ${className}`;
  // What it names can point at it (aria-describedby), as Leaflet's tooltips could be.
  element.id = `map-tooltip-${++made}`;
  element.setAttribute("role", "tooltip");
  element.style.opacity = String(opacity);
  let at: Point | null = null;
  let lift = offset;
  let shownFor: string | null = null;

  const place = () => {
    if (!at) return;
    const point = map.project([at[1], at[0]]);
    // The arrow's tip `lift` pixels from the point, the box centred over it.
    element.style.transform = `translate(${point.x}px, ${point.y + lift - arrow}px) translate(-50%, -100%)`;
  };
  map.on("move", place);

  return {
    element,
    /**
     * Shows the tooltip at a point; `content` is only made again for another
     * `key`. `offset` moves the arrow's tip up from the point, in pixels.
     */
    show(key: string, content: () => Node, point: Point, options: { offset?: number } = {}) {
      if (key !== shownFor) element.replaceChildren(content());
      shownFor = key;
      at = point;
      lift = options.offset ?? offset;
      if (!element.isConnected) map.getContainer().append(element);
      place();
    },
    /** Moves it to another point, with what it shows. */
    move(point: Point) {
      at = point;
      place();
    },
    hide() {
      at = null;
      shownFor = null;
      element.remove();
    },
    get key() {
      return shownFor;
    },
    get point() {
      return at;
    },
    remove() {
      map.off("move", place);
      element.remove();
    },
  };
}
