/**
 * The scrolling content of a sheet or drawer. On phones it doesn't bounce at
 * its top, so a drag that brings it there moves the sheet rather than pulling
 * the content past its edge; at its bottom it bounces as usual. CSS sets the
 * overscroll for both edges at once, so it is switched by which half of its
 * range the content is scrolled into, well before either edge is reached.
 */
export const sheetScroll =
  "sheet-scroll overflow-y-auto overscroll-contain max-md:overscroll-none max-md:data-bounce:overscroll-contain";

const marker = "sheet-scroll";

if (typeof document !== "undefined") {
  document.addEventListener(
    "scroll",
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.classList.contains(marker))
        return;
      const range = target.scrollHeight - target.clientHeight;
      target.toggleAttribute("data-bounce", target.scrollTop > range / 2);
    },
    { capture: true, passive: true },
  );
}
