/**
 * Focusable stand-ins for what the map draws, which a canvas can't offer:
 * invisible buttons placed over each shape, dot or candidate as the map
 * settles, taking no pointer (the map finds what's under it, `hitAt`), but
 * focus, the keyboard and assistive technology. They're also what specs
 * find a project or candidate by. Styled in project-map.css.
 */
import { type Box, screenOf, type View } from "./map-view";

/** A layer of stand-ins over the map (in its container), under its markers and tooltips. */
export function standInLayer(container: HTMLElement, { hook = false }: { hook?: boolean } = {}) {
  const layer = document.createElement("div");
  layer.className = "map-stand-ins";
  // The projects' layer, for tests.
  if (hook) layer.setAttribute("data-map-stand-ins", "");
  container.append(layer);
  return layer;
}

/** How far the map pans before a pane's stand-ins are placed afresh, in pixels: they stay within the page's reach. */
const paneReach = 4096;

/**
 * A pane in a layer of stand-ins, its stand-ins placed for one view (`viewFor`):
 * as the map pans the pane moves, they staying where they are in it; a
 * zoom, or a pan farther than `paneReach`, places them afresh. Moving each
 * as the map panned wrote hundreds of styles a move, and the page worked
 * them all out again.
 */
export function standInPane(layer: HTMLElement) {
  const element = document.createElement("div");
  element.className = "map-stand-ins-pane";
  layer.append(element);
  let base: { left: number; top: number; scale: number } | null = null;
  return {
    element,
    /** The view the stand-ins are placed in for this one, the pane moved to match it. */
    viewFor(view: View): View {
      if (!base || base.scale !== view.scale || Math.abs(base.left - view.left) > paneReach || Math.abs(base.top - view.top) > paneReach)
        base = { left: view.left, top: view.top, scale: view.scale };
      const transform = `translate(${base.left - view.left}px, ${base.top - view.top}px)`;
      if (element.style.transform !== transform) element.style.transform = transform;
      return { ...view, left: base.left, top: base.top };
    },
  };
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
