/**
 * Phones' drawers (phone-drawers.tsx), loaded only where they're drawn:
 * with the page when the server drew them (a phone's user agent) or the
 * window is a phone's (explorer.tsx waits for them then, so the page
 * hydrates them in place, and the server preloads them for a phone),
 * otherwise as a window narrows to one. Desktop never loads them.
 */
import { lazyPart } from "./lazy-part";
import { mobileQuery } from "../lib/media";

export type { DrawerMotion, DrawerSnapPoint } from "./drawer";

export const drawerPart = lazyPart(() => import("./phone-drawers"));

/** Whether the page needs them as it hydrates. */
export const drawersAtOnce = () =>
  window.matchMedia(mobileQuery).matches || !!document.querySelector("[data-explorer-drawer]");

export const Drawer = drawerPart.component((m) => m.Drawer);
export const DrawerContent = drawerPart.component((m) => m.DrawerContent);
export const DrawerTitle = drawerPart.component((m) => m.DrawerTitle);
export const DrawerDescription = drawerPart.component((m) => m.DrawerDescription);
export const DrawerVirtualKeyboardProvider = drawerPart.component((m) => m.DrawerVirtualKeyboardProvider);
export const SheetLayer = drawerPart.component((m) => m.SheetLayer);
export const PanelDrawer = drawerPart.component((m) => m.PanelDrawer);
export const FoldAway = drawerPart.component((m) => m.FoldAway);
export const DockBlur = drawerPart.component((m) => m.DockBlur);
export const SearchDrawer = drawerPart.component((m) => m.SearchDrawer);
