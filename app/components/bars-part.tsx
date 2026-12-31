/**
 * What stands about the explorer's map and list on a desktop, and a
 * member's menu on phones (explorer-bars.ts), loaded only where it's drawn:
 * with the page when the server drew any of it (explorer.tsx waits for it
 * then, so the page hydrates it in place, and the server preloads it), or
 * the window is no phone's. A phone's signed-out page has none.
 */
import { lazyPart } from "./lazy-part";
import { steady } from "./steady";
import type { ListDensity } from "../lib/explore-state";
import { mobileQuery } from "../lib/media";

export const barsPart = lazyPart(() => import("./explorer-bars"));

/** Whether the page needs them as it hydrates. */
export const barsAtOnce = () =>
  !window.matchMedia(mobileQuery).matches ||
  !!document.querySelector("[data-sidebar-sheet], [data-account-menu], [data-time-travel-bar]");

export const AccountMenu = barsPart.component((m) => m.AccountMenu);
export const ModeratorMenu = barsPart.component((m) => m.ModeratorMenu);
export const SettingsMenu = steady(barsPart.component((m) => m.SettingsMenu<ListDensity>));
export const AlertsPopover = barsPart.component((m) => m.AlertsPopover);
export const PanelResizer = steady(barsPart.component((m) => m.PanelResizer));
export const TimeTravelBar = barsPart.component((m) => m.TimeTravelBar);
