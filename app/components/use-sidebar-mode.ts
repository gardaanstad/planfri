"use client";
import { useLayoutEffect, useState, type RefObject } from "react";
import { reducedMotion } from "../lib/media";
import { animateVisibleWidth, type SidebarMode } from "./sidebar-panel";

/**
 * How far the floating sidebar, its account pill and the collapsed corner
 * card stand in from the window's edges: as far as the sheet stands from the
 * account's card under it (`inset-2` and `mt-2` in CSS).
 */
export const sidebarInset = 8;

/** The sidebar's width before anyone resizes it: a share of the window. */
export const defaultSidebarWidth = "clamp(452px,32vw,480px)";

/**
 * The width the sidebar takes over the map: as resized (`--panel-width` on
 * the sidebar, see `PanelResizer`), or a share of the window.
 */
export function panelWidth(aside: HTMLElement | null) {
  const set = parseFloat(aside?.style.getPropertyValue("--panel-width") || "");
  return set || Math.round(Math.min(Math.max(innerWidth * 0.32, 452), 480));
}

/**
 * Desktop: animates the sidebar as it collapses or expands, one for the
 * whole sidebar whichever panel is on top. The map lies under it at full
 * size either way, so only the sidebar moves.
 */
export function useSidebarMode({
  panelRef,
  sidebarMode,
}: {
  /** The sidebar: holds its layers and its width. */
  panelRef: RefObject<HTMLElement | null>;
  sidebarMode: SidebarMode;
}) {
  // The mode a change is animating from; the layers show until then.
  const [modeFrom, setModeFrom] = useState<SidebarMode | null>(null);
  /** The next change of mode animates, unless motion is reduced. */
  function animateFrom() {
    if (!reducedMotion()) setModeFrom(sidebarMode);
  }
  useLayoutEffect(() => {
    const aside = panelRef.current;
    if (!modeFrom || !aside) return;
    const sidebar = panelWidth(aside);
    const visible = (mode: SidebarMode, explorer: boolean) =>
      mode === "collapsed" && explorer ? 0 : sidebar;
    const elements = Array.from(
      aside.querySelectorAll<HTMLElement>(
        "[data-explorer-layer], [data-sidebar-layer]",
      ),
    );
    const animations = elements.map((element) => {
      const explorer = element.hasAttribute("data-explorer-layer");
      return animateVisibleWidth(
        element,
        visible(modeFrom, explorer),
        visible(sidebarMode, explorer),
      );
    });
    Promise.all(animations.map((animation) => animation.finished)).then(
      () => setModeFrom(null),
      () => {
        /* Replaced by the next change. */
      },
    );
    return () => animations.forEach((animation) => animation.cancel());
  }, [modeFrom, sidebarMode, panelRef]);
  return {
    modeFrom,
    animateFrom,
    explorerHidden: sidebarMode === "collapsed" && !modeFrom,
  };
}
