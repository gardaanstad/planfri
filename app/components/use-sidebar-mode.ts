"use client";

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
