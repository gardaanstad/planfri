"use client";

/**
 * How far the floating sidebar, its account pill and the collapsed corner
 * card stand in from the window's edges: as far as the sheet stands from the
 * account's card under it (`inset-2` and `mt-2` in CSS).
 */
export const sidebarInset = 8;

/**
 * How the sidebar is sized (panel-resizer.tsx), for the map's still to
 * frame as the map will too (`lib/map-still.ts`): from the narrow sidebar's
 * layout, whole (its list count, order and views on one line, and its bar
 * with room to type in the search), up to where the map keeps `minMap` of
 * the window; before anyone resizes it, `share` of the window within
 * `narrowest` and `widest`.
 */
export const panelSizing = { key: "planfri-panel-width", min: 360, max: 760, minMap: 360, share: 0.32, narrowest: 452, widest: 480 };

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
