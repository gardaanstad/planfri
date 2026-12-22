/**
 * An element's box as it's laid out, in fractions of a pixel. A phone's
 * sheet scales the page behind it back while it's open (`data-pushed`), and
 * an element's box on screen with it; what measures itself then, as a map
 * made just as a sheet opens does, wants the size it will have.
 */
export function laidOut(element: HTMLElement): Pick<DOMRect, "left" | "top" | "width" | "height"> {
  const rect = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  const width = parseFloat(style.width) || 0;
  const height = parseFloat(style.height) || 0;
  if (Math.abs(width - rect.width) < 0.01 && Math.abs(height - rect.height) < 0.01) return rect;
  let left = 0;
  let top = 0;
  for (let at: Element | null = element; at instanceof HTMLElement; at = at.offsetParent) {
    left += at.offsetLeft;
    top += at.offsetTop;
  }
  return { left, top, width, height };
}
