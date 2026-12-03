"use client";

import {
  createContext,
  use,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { Menu } from "@base-ui/react/menu";
import { cx } from "../lib/cn";
import { menuPopupFrame } from "../lib/ui";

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
 * `DropdownPopup` over Base UI's `Menu`. Hand-built
 * dropdowns in the top layer (`ChoiceSelect`, `FilterPopover`) take the
 * layer from `useDropdownShield`, in dropdown-shield.tsx so pages without
 * a menu don't load Base UI's.
 */

/**
 * Above the panels, sheets and header, so the backdrop Base UI lays under a
 * menu covers them too; without a layer of its own it sits under anything
 * with a z-index, and a panel's rows go on hovering under an open menu.
 */
const menuLayer = "relative z-[1000]";

/** Opens the `DropdownMenu` around a trigger. */
const OpenNow = createContext<(() => void) | null>(null);

/**
 * Base UI's `Menu.Root`, opened by `DropdownTrigger` in the press's own
 * frame. Base UI opens a menu a frame after the mouse goes down, and draws
 * it inside that frame, so it would show a beat late.
 */
export function DropdownMenu({
  children,
  onOpenChange,
  ...props
}: Omit<ComponentProps<typeof Menu.Root>, "open" | "defaultOpen" | "children"> & {
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // Already open, it changes nothing.
  const [openNow] = useState(() => () => flushSync(() => setOpen(true)));
  return (
    <Menu.Root
      {...props}
      open={open}
      onOpenChange={(next, details) => {
        onOpenChange?.(next, details);
        if (!details.isCanceled) setOpen(next);
      }}
    >
      <OpenNow value={openNow}>{children}</OpenNow>
    </Menu.Root>
  );
}

/**
 * `Menu.Trigger` for a `DropdownMenu`: a press with the main button opens it
 * at once. Base UI's own handling runs first and opens it again a frame
 * later, which changes nothing; a press on an open menu's trigger is still
 * Base UI's, closing it.
 */
export function DropdownTrigger({
  onMouseDown,
  ...props
}: ComponentProps<typeof Menu.Trigger>) {
  const openNow = use(OpenNow);
  return (
    <Menu.Trigger
      {...props}
      onMouseDown={(event) => {
        onMouseDown?.(event);
        if (event.button !== 0 || !openNow || props.disabled) return;
        // After Base UI's handler, which reads the menu as still closed.
        queueMicrotask(openNow);
      }}
    />
  );
}

/**
 * A Base UI menu's popup, for `DropdownMenu`: under its trigger, its right edge
 * lined up with the trigger's unless `align` says otherwise. Base UI's
 * backdrop (on by default, as `modal`) takes the pointer, cut out around the
 * trigger.
 */
export function DropdownPopup({
  side = "bottom",
  align = "end",
  sideOffset = 4,
  anchor,
  wide = false,
  className,
  children,
  ...props
}: Omit<ComponentProps<typeof Menu.Popup>, "className"> & {
  /** Long rows or switches: 240px at the least, not 208px. */
  wide?: boolean;
  className?: string;
} & Pick<
    ComponentProps<typeof Menu.Positioner>,
    "side" | "align" | "sideOffset" | "anchor"
  >) {
  return (
    <Menu.Portal className={menuLayer}>
      <Menu.Positioner
        side={side}
        align={align}
        sideOffset={sideOffset}
        anchor={anchor}
      >
        <Menu.Popup
          className={cx(menuPopupFrame, "p-1.5", wide ? "min-w-60" : "min-w-52", className)}
          {...props}
        >
          {children}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
}

export { useDropdownShield } from "./dropdown-shield";
