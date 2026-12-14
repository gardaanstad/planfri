"use client";
import { useCallback, useSyncExternalStore } from "react";

/** Tailwind's `max-md`: drawers, sheets and top toasts below 768px. */
export const mobileQuery = "(width < 48rem)";

// Lesemodus moves nothing: what the page animates in code asks here, as
// for a system asking for reduced motion (and CSS stops the rest, see
// globals.css). Set by the explorer.
let instant = false;

/** Lesemodus on or off: everything at once, nothing moving into place. */
export function setInstantMotion(on: boolean) {
  instant = on;
}

/** Whether to show changes at once: in Lesemodus, or when the system asks for reduced motion. */
export const reducedMotion = () =>
  instant || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Whether phones' sheets move between heights: unless the system asks for reduced motion. */
export const sheetMotion = () => !reducedMotion();

/** Whether `query` matches, following changes; `serverValue` before hydration. */
export function useMediaQuery(query: string, serverValue = false) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => serverValue,
  );
}

/** Bottom sheets leave quicker than they arrive: a short slide down. */
export const sheetLeave = {
  duration: 90,
  easing: "cubic-bezier(0.3, 0, 0.8, 0.4)",
  fill: "forwards",
} as const;

/**
 * Phones: keeps `--keyboard` on `element` at the height the on-screen
 * keyboard covers, so a sheet resting on the bottom edge can ride above it.
 * Returns the cleanup.
 */
export function trackKeyboard(element: HTMLElement) {
  const viewport = window.visualViewport;
  if (!viewport) return () => {};
  const lift = () => {
    const covered = window.innerHeight - viewport.height - viewport.offsetTop;
    element.style.setProperty("--keyboard", `${Math.max(0, covered)}px`);
  };
  lift();
  viewport.addEventListener("resize", lift);
  viewport.addEventListener("scroll", lift);
  return () => {
    viewport.removeEventListener("resize", lift);
    viewport.removeEventListener("scroll", lift);
  };
}
