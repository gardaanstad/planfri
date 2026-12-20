import { useEffect, type RefObject } from "react";

/**
 * Pulled past its top (iOS's bounce, where `scrollTop` goes below 0), the
 * photo leading a scroll stretches up from its bottom edge to fill the gap
 * the bounce opens above it, its top held to the scroll's top edge, as a
 * native app's header photo does. Scaled about its bottom, it stays joined
 * to what follows it; wider than the scroll as it grows, it is clipped by
 * it (which must not scroll sideways: `overflow-x-hidden`).
 *
 * Only while stretched does it carry a transform of its own, so the sheet's
 * motion (sheet-shape.ts) moves it as before at rest. Written in the scroll
 * event itself, a frame sooner than through `requestAnimationFrame`; what
 * the sheet shows behind it for that frame is dark (`drawerSurface`).
 */
export function useOverscrollStretch(
  scrollRef: RefObject<HTMLElement | null>,
  selector: string,
  enabled: boolean,
) {
  useEffect(() => {
    const root = scrollRef.current;
    const target = enabled ? root?.querySelector<HTMLElement>(selector) : null;
    if (!root || !target) return;
    // Its height at rest, read once a stretch begins.
    let height = 0;
    const release = () => {
      if (!height) return;
      height = 0;
      target.style.transform = "";
      target.style.transformOrigin = "";
    };
    const onScroll = () => {
      const pulled = -root.scrollTop;
      if (pulled <= 0) return release();
      if (!height) {
        height = target.offsetHeight;
        if (!height) return;
        target.style.transformOrigin = "50% 100%";
      }
      // A pixel over, so no seam opens at the top edge's fractions.
      target.style.transform = `scale(${(height + pulled + 1) / height})`;
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      root.removeEventListener("scroll", onScroll);
      release();
    };
  }, [scrollRef, selector, enabled]);
}
