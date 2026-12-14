/**
 * Focusable stand-ins for what the map draws, which a canvas can't offer:
 * invisible buttons placed over each shape, dot or candidate as the map
 * settles, taking no pointer (the map finds what's under it, `hitAt`), but
 * focus, the keyboard and assistive technology. They're also what specs
 * find a project or candidate by. Styled in project-map.css.
 */
import type maplibregl from "maplibre-gl";
import { type Box, screenOf, type View } from "./map-view";

/** A layer of stand-ins over the map, under its markers and tooltips. */
export function standInLayer(map: maplibregl.Map, { hook = false }: { hook?: boolean } = {}) {
  const layer = document.createElement("div");
  layer.className = "map-stand-ins";
  // The projects' layer, for tests.
  if (hook) layer.setAttribute("data-map-stand-ins", "");
  map.getContainer().append(layer);
  return layer;
}

/** Places a stand-in, touching its style only where it changed. */
export function placeStandIn(button: HTMLElement, x: number, y: number, width: number, height: number) {
  const transform = `translate(${x}px, ${y}px)`;
  if (button.style.transform !== transform) button.style.transform = transform;
  const w = `${width}px`;
  const h = `${height}px`;
  if (button.style.width !== w) button.style.width = w;
  if (button.style.height !== h) button.style.height = h;
}

/** Places a stand-in over a box in world pixels at zoom 0, at least a pixel each way. */
export function placeOverBox(view: View, button: HTMLElement, box: Box) {
  const [x0, y0] = screenOf(view, [box[0], box[1]]);
  const [x1, y1] = screenOf(view, [box[2], box[3]]);
  placeStandIn(button, x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
}
