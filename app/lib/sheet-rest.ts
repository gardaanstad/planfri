/*
 * A phone's sheet changing shape draws what it holds by transforms
 * (sheet-shape.ts), so nothing in it is drawn where it is laid out till it
 * rests: what reads where its parts stand (`getBoundingClientRect`), as its
 * width changes under it, reads them on their way. It waits here instead,
 * which also keeps its work off the frames the sheet moves in.
 */
const moving = "data-sheet-moving";
const rested = "sheetrest";

/** Marks a sheet's viewport as changing shape, or at rest again, which those waiting hear. */
export function markSheet(viewport: HTMLElement, changing: boolean) {
  if (viewport.hasAttribute(moving) === changing) return;
  viewport.toggleAttribute(moving, changing);
  if (!changing) viewport.dispatchEvent(new Event(rested));
}

/** Runs `run` now, or once the sheet `element` is in rests. Returns its cancel. */
export function whenSheetRests(element: Element, run: () => void) {
  const viewport = element.closest(`[${moving}]`);
  if (!viewport) {
    run();
    return () => {};
  }
  // Before that frame is drawn, but not within whatever brought it to rest.
  const hear = () => queueMicrotask(run);
  viewport.addEventListener(rested, hear, { once: true });
  return () => viewport.removeEventListener(rested, hear);
}
