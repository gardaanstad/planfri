"use client";

import { useEffectEvent, useLayoutEffect } from "react";

/**
 * Desktop: how the sidebar floats over the map. The explorer list is its
 * base layer; panels (a project, Lagret, Forslag, a profile) stack on top
 * and share the mode. A collapsed sidebar still shows panels at normal width.
 */
export type SidebarMode = "collapsed" | "normal";

/** The easing the sidebar's panels share as they open and close. */
export const sidebarTiming = {
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
};

/**
 * How a closing panel leaves: back into a blur, smaller and fading, the
 * opening pop (`--animate-panel-in`) in reverse, twice as quick, so the sidebar
 * under it is back to hand at once.
 */
const panelGone = { opacity: 0, filter: "blur(8px)", transform: "scale(0.97)" };
export function animatePanelOut(element: HTMLElement, duration = 110) {
  const { opacity, filter, transform } = getComputedStyle(element);
  return element.animate([{ opacity, filter, transform }, panelGone], {
    duration,
    easing: "cubic-bezier(0.4, 0, 1, 1)",
    fill: "forwards",
  });
}

/** A panel opened again while closing comes back from where it got to. */
export function animatePanelBack(element: HTMLElement, exit: Animation) {
  const { opacity, filter, transform } = getComputedStyle(element);
  exit.cancel();
  return element.animate(
    [{ opacity, filter, transform }, { opacity: 1, filter: "none", transform: "none" }],
    // The opening pop's timing (`--animate-panel-in`).
    { duration: 220, easing: sidebarTiming.easing },
  );
}

/** Menus, popovers and dialogs open over the panels: Escape and the page's keys are theirs. */
export const overlaysOpen =
  "dialog[open], [data-slot=choice-menu][data-open=true], [role=menu], [popover=auto]:popover-open";

/**
 * Escape on the panel on top of the stack. Menus and dialogs over it take
 * Escape first. Listened for as the panel commits, so a key pressed as soon
 * as it shows finds it (a panel whose code came in late paints before its
 * passive effects run).
 */
export function usePanelEscape(active: boolean, onEscape: () => void) {
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      document.querySelector(overlaysOpen)
    )
      return;
    event.preventDefault();
    onEscape();
  });
  useLayoutEffect(() => {
    if (!active) return;
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);
}
