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

const asked = new Map<string, MediaQueryList>();
/** The browser's answer to `query`, kept: the explorer asks some on every render, and each was made anew. */
function media(query: string) {
  let answer = asked.get(query);
  if (!answer) asked.set(query, (answer = window.matchMedia(query)));
  return answer;
}

/** Whether to show changes at once: in Lesemodus, or when the system asks for reduced motion. */
export const reducedMotion = () =>
  instant || media("(prefers-reduced-motion: reduce)").matches;

/** Whether phones' sheets move between heights: unless the system asks for reduced motion. */
export const sheetMotion = () => !reducedMotion();

/**
 * Whether what a finger lets go of goes on from there, away or back to
 * where it was. In Lesemodus too: what's pressed is there at once, but a
 * page following the finger and then gone, or back, in one frame is a
 * jump. Only a system asking for reduced motion stops it.
 */
export const goesOn = () => !media("(prefers-reduced-motion: reduce)").matches;

/** Marks what a finger let go of while it goes on: Lesemodus lets its transition run (globals.css). */
export function markLetGo(element: Element, on: boolean) {
  if (element.hasAttribute("data-let-go") !== on) element.toggleAttribute("data-let-go", on);
}

/** Whether `query` matches, following changes; `serverValue` before hydration. */
export function useMediaQuery(query: string, serverValue = false) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const answer = media(query);
      answer.addEventListener("change", onChange);
      return () => answer.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => media(query).matches,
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
