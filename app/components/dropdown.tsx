"use client";

import type { ComponentProps } from "react";
import { cx } from "../lib/cn";
import { menuPopupFrame } from "../lib/ui";
import { Menu } from "./menu";

/*
 * Every desktop dropdown behaves one way:
 *
 * - It opens and closes as the mouse goes down, at once, with no motion.
 * - While it's open, a clear layer takes the pointer from everything but the
 *   dropdown and its trigger: nothing behind it hovers, and a press there
 *   only closes the dropdown, its click spent. The trigger stays in reach,
 *   so it hovers and a second press on it closes what the first opened.
 *
 * Menus of actions use `DropdownMenu`, `DropdownTrigger` and
 * `DropdownPopup` over the in-house `Menu` (menu.tsx). Hand-built
 * dropdowns in the top layer (`ChoiceSelect`, `FilterPopover`) take the
 * layer from `useDropdownShield`, in dropdown-shield.tsx.
 */

/** A menu that opens from its `DropdownTrigger`. */
export const DropdownMenu = Menu.Root;

/** The button that opens a `DropdownMenu`, as the mouse goes down. */
export const DropdownTrigger = Menu.Trigger;

/**
 * A menu's popup, for `DropdownMenu`: under its trigger, its right edge
 * lined up with the trigger's unless `align` says otherwise, in the top
 * layer over the clear layer that takes the pointer, cut out around the
 * trigger.
 */
export function DropdownPopup({
  side = "bottom",
  align = "end",
  sideOffset = 4,
  wide = false,
  className,
  ...props
}: ComponentProps<typeof Menu.Popup> & {
  /** Long rows or switches: 240px at the least, not 208px. */
  wide?: boolean;
}) {
  return (
    <Menu.Popup
      side={side}
      align={align}
      sideOffset={sideOffset}
      className={cx(menuPopupFrame, "p-1.5", wide ? "min-w-60" : "min-w-52", className)}
      {...props}
    />
  );
}

export { useDropdownShield } from "./dropdown-shield";
