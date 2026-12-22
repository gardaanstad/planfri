/**
 * A tooltip over the map, pointing down at a point on it from above: a
 * project's or group's name, the lines under the pointer. It rides along as
 * the map moves, and takes no pointer. Shaped by its class: `project-tooltip`
 * or `transit-tip` (project-map.css, transit-map.css). It keeps to what's
 * in sight of the map: sideways off its point near an edge or the list, its
 * arrow still on it, and under the point where there's no room over it.
 */
import type { Point } from "../lib/data";
import type { MapSurface } from "./map-surface";

/** How far the arrow reaches below the box, and how near the box's sides it may stand, clear of their rounded corners. */
const arrow = 6;
const arrowClear = 14;
/** How far the box stands from the edge of what's in sight, or nearer where its arrow couldn't reach the point else. */
const margin = 8;
const marginBy = (fromEdge: number) => Math.min(Math.max(fromEdge - arrowClear, 0), margin);

export type MapTooltip = ReturnType<typeof mapTooltip>;

let made = 0;

export function mapTooltip(
  map: MapSurface,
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
  // Read as it's shown: the page needn't be laid out as it rides along.
  let size = { width: 0, height: 0 };
  let measured: string | null = null;
  let sight = map.sight();

  const place = () => {
    if (!at) return;
    const [x, y] = map.project(at);
    const half = size.width / 2;
    // In sight, or in the middle of that where it's wider; the arrow stays on the box.
    const left = sight[0] + marginBy(x - sight[0]) + half;
    const right = sight[2] - marginBy(sight[2] - x) - half;
    const middle = left > right ? (left + right) / 2 : Math.min(Math.max(x, left), right);
    const most = Math.max(0, half - arrowClear);
    const aside = Math.min(Math.max(x - middle, -most), most);
    // The arrow's tip `lift` pixels from the point, the box over it, or under it by the map's top.
    const under = y + lift - arrow - size.height < sight[1] + margin / 2;
    element.classList.toggle("is-under", under);
    element.style.setProperty("--arrow-aside", `${aside}px`);
    element.style.transform = `translate(${middle - half}px, ${under ? y - lift + arrow : y + lift - arrow - size.height}px)`;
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
      const fresh = key !== measured || !element.isConnected;
      if (!element.isConnected) map.container.append(element);
      if (fresh) {
        measured = key;
        // To the fraction: a whole number of pixels put it over the edge.
        const { width, height } = element.getBoundingClientRect();
        size = { width, height };
      }
      sight = map.sight();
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
