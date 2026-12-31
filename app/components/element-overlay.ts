/**
 * What's drawn over the map while a map drawing's edited on it
 * (element-tools.ts): each element's outline or middle faintly, the one under
 * the pointer and those picked washed, what a hand moves or a press would lay
 * in the map's drawing colour. Drawn in metres from a place of its own and
 * moved with the map by one matrix, so a pan draws nothing anew.
 */
import type { Point } from "../lib/data";
import type { Found } from "../lib/map-drawing/elements";
import { banded, footprintOf } from "../lib/map-drawing/pick";
import { type GroundLine, type W, metresPerWorld, worldOf } from "../lib/street-line";
import { streetZoom } from "../lib/street-look";
import type { MapSurface } from "./map-surface";

const svgNs = "http://www.w3.org/2000/svg";
/** From the lowest up: every element, the one under the pointer, those picked, those held or to be laid, the middle of the one picked, the guides, what's being laid and its points. */
const layers = ["lines", "over", "picked", "held", "middle", "guide", "laid", "dots"] as const;
export type OverlayLayer = (typeof layers)[number];

export function elementOverlay(surface: MapSurface, start: Point) {
  const [origin, unit] = [worldOf(start), 1 / metresPerWorld(start[0])];
  const svg = document.createElementNS(svgNs, "svg");
  svg.setAttribute("class", "draw-overlay element-overlay");
  svg.setAttribute("aria-hidden", "true");
  const group = document.createElementNS(svgNs, "g");
  svg.append(group);
  const paths = Object.fromEntries(
    layers.map((name) => {
      const path = document.createElementNS(svgNs, "path");
      path.setAttribute("class", `element-${name}`);
      group.append(path);
      return [name, path];
    }),
  ) as Record<OverlayLayer, SVGPathElement>;
  surface.canvas.after(svg);

  const local = ([x, y]: W) => `${((x - origin[0]) / unit).toFixed(2)} ${((y - origin[1]) / unit).toFixed(2)}`;
  const through = (points: readonly W[]) => (points.length ? `M${points.map(local).join("L")}` : "");
  const place = () => {
    const { scale, left, top } = surface.view();
    const by = scale * unit;
    group.setAttribute("transform", `matrix(${by} 0 0 ${by} ${origin[0] * scale - left} ${origin[1] * scale - top})`);
    svg.classList.toggle("is-far", surface.zoom() < streetZoom.whole);
  };
  surface.on("move", place);
  surface.on("resize", place);
  place();
  return {
    element: svg,
    pixelsPerMetre: () => surface.view().scale * unit,
    set: (layer: OverlayLayer, d: string) => paths[layer].setAttribute("d", d),
    mark: (layer: OverlayLayer, name: string, on: boolean) => paths[layer].classList.toggle(name, on),
    through: (points: readonly Point[]) => through(points.map(worldOf)),
    dots: (points: readonly Point[]) => points.map((point) => `M${local(worldOf(point))}h0`).join(""),
    /** An element's ground. */
    ground(of: Found) {
      const print = footprintOf(of);
      return print ? `${through(print.ring)}Z` : "";
    },
    /** A street's, from one edge to the other, metres right of its line. */
    band: (line: GroundLine, edges: readonly [number, number]) => `${through(banded(line, edges))}Z`,
    /** Down the middle of one drawn along a line, round one that's an area; nothing of a thing. */
    middle(of: Found) {
      const print = of.list === "things" ? undefined : footprintOf(of);
      return !print ? "" : print.line ? through(print.line.points) : `${through(print.ring)}Z`;
    },
    remove() {
      surface.off("move", place);
      surface.off("resize", place);
      svg.remove();
    },
  };
}
export type ElementOverlay = ReturnType<typeof elementOverlay>;
