/**
 * What the pointer does over the map, whichever engine draws it: what lies
 * under it is read once a frame, by what answers it, topmost first: the
 * projects (map-project-layer.ts), OpenStreetMap's candidates (map-osm.ts),
 * the transit network (transit-pointer.ts), then the streets
 * (street-layer.ts). On a drawing map, its editor takes the presses
 * (map-editor.ts), or a map drawing drawn on it (element-tools.ts).
 */
import type { DrawingEditor } from "./map-editor";
import type { OsmCandidates } from "./map-osm";
import { type ProjectLayer, quietFocus } from "./map-project-layer";
import type { MapSurface } from "./map-surface";
import type { XY } from "./map-view";
import type { StreetPointer } from "./street-view-layer";
import type { TransitPointer } from "./transit-pointer";

/** What answers the pointer, each while it's there. */
export type Answering = {
  projects: ProjectLayer | null;
  candidates: OsmCandidates | null;
  transit: TransitPointer | null;
  streets: StreetPointer | null;
  /** On a drawing map only: null until its code is in. */
  editor?: DrawingEditor | null;
};

export function mapPointer(
  { canvas, container }: MapSurface,
  answering: () => Answering,
  /** A press nothing but the transit layer may take: what's open closes. */
  onMiss: () => void,
) {
  const gone = new AbortController();
  // The pointer takes no part while the map is dragged: the shape it was
  // over stays lit, as if still under it, until the pointer moves after the
  // drag; its tooltip goes away for the pan.
  let dragging = false;
  let pointer: XY | null = null;
  let frame = 0;
  const read = () => {
    frame = 0;
    const { projects, candidates, transit, streets } = answering();
    const hit = (pointer && projects?.pointer.at(pointer)) || null;
    const line = (pointer && !hit && candidates?.pointer.at(pointer)) || null;
    projects?.pointer.hover(hit, pointer);
    candidates?.pointer.hover(line, pointer);
    const taken = transit?.hover(hit || line ? null : pointer);
    // The streets under all of them.
    streets?.hover(hit || line || taken ? null : pointer);
    container.classList.toggle("is-over-project", Boolean(hit || line));
  };
  const local = (event: MouseEvent): XY => {
    const box = canvas.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };
  const unread = () => {
    cancelAnimationFrame(frame);
    frame = 0;
  };
  // Touch has no hover, and a touch keeps the target it started on.
  const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
  const move = (event: PointerEvent) => {
    // A move with no button held is after the drag, even where the map ends
    // it on a frame still to come (a busy page's): taken.
    if (!fine.matches || (dragging && event.buttons)) return;
    pointer = local(event);
    frame ||= requestAnimationFrame(read);
  };
  // Onto a marker over the map (a group, a vehicle's card), too.
  const leave = () => {
    pointer = null;
    unread();
    read();
  };
  canvas.addEventListener("pointermove", move, { signal: gone.signal });
  canvas.addEventListener("pointerleave", leave, { signal: gone.signal });

  return {
    dragStart() {
      dragging = true;
      unread();
      const { projects, candidates, transit, streets } = answering();
      projects?.pointer.hover(null, null);
      candidates?.pointer.hover(null, null);
      transit?.hover(null);
      streets?.hover(null);
    },
    dragEnd() {
      dragging = false;
    },
    /** A press on a project takes focus at once, as a focusable shape would, so focus comes back to it once the project closes. */
    down(event: MouseEvent) {
      const { projects } = answering();
      const hit = event.button === 0 && event.target === canvas && projects?.pointer.at(local(event));
      if (!hit) return;
      const button = projects?.standInOf(hit);
      // After the press's own focus, which goes to the map; unless the
      // click has opened the project and its panel has taken focus since.
      setTimeout(() => {
        if (document.activeElement === canvas || document.activeElement === document.body) quietFocus(button);
      });
    },
    click(at: XY, event: MouseEvent) {
      // Groups, a vehicle's card and the drawing's handles take their own.
      if (event.target !== canvas) return;
      const { projects, candidates, transit, streets, editor } = answering();
      // Drawing, a press draws, or takes the line from OpenStreetMap under it; while a map drawing is drawn on it, it's that one's.
      if (editor !== undefined) return streets?.press(at) ? undefined : editor?.click(at, event.altKey);
      const hit = projects?.pointer.at(at);
      const line = hit ? null : candidates?.pointer.at(at);
      if (hit) projects?.pointer.press(hit);
      else if (line) candidates?.pointer.press(line);
      // A street, where none of the transit network's lines or stations lies over it.
      else if (!transit?.holds(at) && streets?.press(at)) return;
      else {
        onMiss();
        return transit?.press(at);
      }
      transit?.pressedOther();
    },
    remove() {
      gone.abort();
      unread();
    },
  };
}

/**
 * Right clicks, on `target` (the map, or it with its markers): listening
 * keeps the browser's own menu off the map. The menu opens as the right
 * button goes down, like the dropdowns. The context menu that follows, at
 * once or only on release depending on the system, is spent wherever it
 * lands: on the menu's backdrop it would close what just opened. The next
 * press stops waiting for it.
 */
export function watchContextMenu(target: HTMLElement, open: (event: MouseEvent) => void) {
  const gone = new AbortController();
  let spend: (() => void) | null = null;
  const press = (event: MouseEvent) => {
    if (event.button !== 2) return;
    spend?.();
    const spent = new AbortController();
    spend = () => {
      spent.abort();
      spend = null;
    };
    const swallow = (menu: MouseEvent) => {
      menu.preventDefault();
      menu.stopPropagation();
      spend?.();
    };
    window.addEventListener("contextmenu", swallow, { capture: true, signal: spent.signal });
    // Registered after this press has passed the window.
    setTimeout(() => window.addEventListener("mousedown", () => spend?.(), { capture: true, signal: spent.signal }));
    open(event);
  };
  // A context menu with no right press first, from the keyboard or a long
  // touch, still opens it.
  const menu = (event: MouseEvent) => {
    event.preventDefault();
    open(event);
  };
  target.addEventListener("mousedown", press, { signal: gone.signal });
  target.addEventListener("contextmenu", menu, { signal: gone.signal });
  return () => {
    spend?.();
    gone.abort();
  };
}
