"use client";

import { Fragment, type ReactNode } from "react";
import { Menu } from "@base-ui/react/menu";
import { Ellipsis } from "lucide-react";
import { cx } from "../lib/cn";
import {
  countBadge,
  iconFrame,
  iconHover,
  menuItem as item,
  menuItemDanger,
  menuItemLocked,
  menuSeparator,
} from "../lib/ui";
import { SwitchTrack } from "./action-sheet";
import { DropdownMenu, DropdownPopup, DropdownTrigger } from "./dropdown";

export type OverflowAction = {
  id: string;
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  /** Beside the label; the menu's button gets a dot. */
  count?: number;
  /** A setting, such as dark mode: a switch at the row's end. */
  checked?: boolean;
  /**
   * A state the action turns on and off, such as saving: its icon and
   * label say which, as on the phone's sheet.
   */
  pressed?: boolean;
  /** Destructive, such as deleting: in the danger colour. */
  danger?: boolean;
  /**
   * Signed out: muted, the not-allowed cursor over it, and using it asks
   * to log in first, the menu staying open.
   */
  locked?: boolean;
  /** Choosing it leaves the menu open, as copying a link. */
  keepsOpen?: boolean;
};

/** A header's "more" menu: a project's actions, say. */
export function OverflowMenu({
  actions,
  className,
}: {
  actions: OverflowAction[];
  /** In place of the icon button's look, such as a header's cell. */
  className?: string;
}) {
  const news = actions.some((action) => (action.count ?? 0) > 0);
  return (
    <DropdownMenu>
      <DropdownTrigger
        className={
          className ??
          cx(
            iconFrame,
            iconHover,
            "relative size-11 rounded-lg data-popup-open:bg-ink/[0.05] data-popup-open:text-ink",
          )
        }
        aria-label="Flere valg"
        data-overflow-menu=""
      >
        <Ellipsis size={20} aria-hidden="true" />
        {news && (
          <span
            aria-hidden="true"
            className="absolute top-2 right-2 size-2.5 rounded-full border-2 border-surface bg-accent"
          />
        )}
      </DropdownTrigger>
      <DropdownPopup>
        {actions.map((action, index) => {
          const end =
            (action.count ?? 0) > 0 ? (
              <span className={cx(countBadge, "ml-auto")}>
                {action.count! > 99 ? "99+" : action.count}
              </span>
            ) : action.checked !== undefined ? (
              <span className="ml-auto flex pl-3">
                <SwitchTrack on={action.checked} />
              </span>
            ) : null;
          const label = action.count && action.count > 0
              ? `${action.label} (${action.count})`
              : undefined;
          const separator = action.danger && index > 0 && (
            <Menu.Separator className={menuSeparator} />
          );
          const toggle = action.checked ?? action.pressed;
          const closeOnClick = !action.locked && !action.keepsOpen;
          return toggle === undefined ? (
            <Fragment key={action.id}>
              {separator}
            <Menu.Item
              key={action.id}
              className={
                action.locked ? menuItemLocked : action.danger ? menuItemDanger : item
              }
              closeOnClick={closeOnClick}
              onClick={action.onSelect}
              aria-label={label}
              // Named as it reads; that it asks to log in, said after.
              aria-description={action.locked ? "Krever innlogging" : undefined}
              data-overflow-action={action.id}
              data-locked={action.locked || undefined}
            >
              {action.icon}
              {action.label}
              {end}
            </Menu.Item>
            </Fragment>
          ) : (
            <Menu.CheckboxItem
              key={action.id}
              className={action.locked ? menuItemLocked : item}
              checked={toggle}
              closeOnClick={closeOnClick}
              onCheckedChange={action.onSelect}
              aria-label={label}
              // Named as it reads; that it asks to log in, said after.
              aria-description={action.locked ? "Krever innlogging" : undefined}
              data-overflow-action={action.id}
              data-locked={action.locked || undefined}
            >
              {action.icon}
              {action.label}
              {end}
            </Menu.CheckboxItem>
          );
        })}
      </DropdownPopup>
    </DropdownMenu>
  );
}
