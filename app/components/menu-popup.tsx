"use client";

/**
 * A menu's popup and its rows (menu.tsx), loaded as one may open.
 */
import {
  createContext,
  use,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { cx } from "../lib/cn";
import { useDropdownShield } from "./dropdown-shield";
import { raiseToasts } from "./toast";
import { useMenu, type Align, type MenuChangeReason, type PopupProps, type Side } from "./menu";

/** The window's room a popup keeps to. */
const collisionPadding = 5;

function place(
  popup: HTMLElement,
  at: DOMRect,
  side: Side,
  align: Align,
  offset: number,
) {
  const width = popup.offsetWidth;
  const height = popup.offsetHeight;
  const { clientWidth, clientHeight } = document.documentElement;
  const pad = collisionPadding;
  const below = clientHeight - at.bottom - offset - pad;
  const above = at.top - offset - pad;
  const placed =
    side === "bottom"
      ? height > below && above > below
        ? "top"
        : "bottom"
      : height > above && below > above
        ? "bottom"
        : "top";
  const start = (edge: Align) =>
    edge === "start"
      ? at.left
      : edge === "end"
        ? at.right - width
        : at.left + (at.width - width) / 2;
  const fits = (left: number) => left >= pad && left + width <= clientWidth - pad;
  let left = start(align);
  if (!fits(left) && align !== "center") {
    const other = start(align === "start" ? "end" : "start");
    if (fits(other)) left = other;
  }
  left = Math.max(pad, Math.min(left, clientWidth - pad - width));
  let top = placed === "bottom" ? at.bottom + offset : at.top - offset - height;
  top = Math.max(pad, Math.min(top, clientHeight - pad - height));
  popup.style.left = `${left}px`;
  popup.style.top = `${top}px`;
  popup.dataset.side = placed;
}

/** The rows that can be chosen, in order. */
function rowsOf(popup: Element) {
  return [...popup.querySelectorAll<HTMLElement>("[data-menu-row]")].filter(
    (row) => !row.hasAttribute("data-disabled"),
  );
}

/** How long typed letters add up to one search for a row. */
const typeaheadTime = 750;

export function Surface({
  side = "bottom",
  align = "center",
  sideOffset = 0,
  anchor,
  className,
  children,
  onKeyDown,
  ...props
}: PopupProps) {
  const menu = useMenu();
  const popup = useRef<HTMLDivElement>(null);
  const { shield, show, hide } = useDropdownShield(menu.trigger, () =>
    menu.setOpen(false, "outside-press"),
  );
  const typed = useRef({ text: "", timer: 0 });

  const position = useEffectEvent(() => {
    const element = popup.current;
    const at = (anchor ?? menu.trigger.current)?.getBoundingClientRect();
    if (element && at) place(element, at, side, align, sideOffset);
  });
  const close = useEffectEvent((reason: MenuChangeReason, event?: Event) =>
    menu.setOpen(false, reason, event),
  );
  const takeOpening = useEffectEvent(() => menu.takeOpening());
  const returnFocus = useEffectEvent((before: Element | null) => {
    const target = menu.trigger.current ?? before;
    if (target instanceof HTMLElement && target.isConnected)
      target.focus({ preventScroll: true });
  });

  useLayoutEffect(() => {
    const element = popup.current;
    const typing = typed.current;
    if (!element) return;
    const before = document.activeElement;
    // The clear layer first, so the menu lands over it.
    show();
    element.showPopover();
    raiseToasts();
    position();
    const { highlight, pressedAt } = takeOpening();
    const rows = rowsOf(element);
    const first = highlight === "first" ? rows[0] : highlight === "last" ? rows.at(-1) : null;
    (first ?? element).focus({ preventScroll: true });

    // A press dragged from the trigger and let go on a row, after a moment,
    // chooses it; let go at once, it was a click that opened the menu.
    const release = (event: MouseEvent) => {
      if (pressedAt === null || event.button !== 0 || event.timeStamp - pressedAt < 200)
        return;
      const row = (event.target as Element | null)?.closest?.<HTMLElement>(
        '[data-menu-row="item"]:not([data-disabled])',
      );
      if (row && element.contains(row)) row.click();
    };
    if (pressedAt !== null)
      document.addEventListener("mouseup", release, { capture: true, once: true });
    // Escape is the menu's while it's open, wherever focus went.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      close("escape-key", event);
    };
    document.addEventListener("keydown", escape, true);
    const update = () => position();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    const resize = new ResizeObserver(update);
    resize.observe(element);
    return () => {
      document.removeEventListener("mouseup", release, { capture: true });
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      resize.disconnect();
      window.clearTimeout(typing.timer);
      hide();
      // Back to the trigger, unless choosing moved focus on.
      const active = document.activeElement;
      if (!active || active === document.body || element.contains(active))
        returnFocus(before);
    };
  }, [show, hide]);

  function keyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    onKeyDown?.(event);
    const element = popup.current;
    if (event.defaultPrevented || !element) return;
    const rows = rowsOf(element);
    const active = document.activeElement as HTMLElement | null;
    const index = active ? rows.indexOf(active) : -1;
    const go = (row: HTMLElement | undefined) => {
      event.preventDefault();
      row?.focus({ preventScroll: true });
    };
    switch (event.key) {
      case "ArrowDown":
        return go(rows[(index + 1) % rows.length]);
      case "ArrowUp":
        return go(rows[index <= 0 ? rows.length - 1 : index - 1]);
      case "Home":
        return go(rows[0]);
      case "End":
        return go(rows.at(-1));
      case "Tab":
        // Out of the menu from the trigger: Tab moves on past it, Shift+Tab
        // stays on it.
        if (event.shiftKey) event.preventDefault();
        menu.trigger.current?.focus({ preventScroll: true });
        menu.setOpen(false, "focus-out", event.nativeEvent);
        return;
      case "Enter":
        if (index < 0) return;
        // A link follows itself, and clicks as it does.
        if (active instanceof HTMLAnchorElement) return;
        event.preventDefault();
        active?.click();
        return;
    }
    if (event.key === " " && !typed.current.text) {
      if (index < 0) return;
      event.preventDefault();
      active?.click();
      return;
    }
    if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
    // Typing: the next row whose label starts with what was typed.
    event.preventDefault();
    const state = typed.current;
    window.clearTimeout(state.timer);
    state.text += event.key.toLocaleLowerCase("nb");
    state.timer = window.setTimeout(() => (state.text = ""), typeaheadTime);
    const repeated = [...state.text].every((letter) => letter === state.text[0]);
    const query = repeated ? state.text[0] : state.text;
    const from = repeated ? index + 1 : Math.max(index, 0);
    const order = [...rows.slice(from), ...rows.slice(0, from)];
    const match = order.find((row) =>
      (row.textContent ?? "").trim().toLocaleLowerCase("nb").startsWith(query),
    );
    match?.focus({ preventScroll: true });
  }

  return (
    <>
      {shield}
      <div
        role="menu"
        id={menu.popupId}
        tabIndex={-1}
        aria-labelledby={props["aria-label"] ? undefined : menu.triggerId}
        {...props}
        ref={popup}
        popover="manual"
        className={cx("fixed inset-auto m-0 text-ink", className)}
        onKeyDown={keyDown}
      >
        {children}
      </div>
    </>
  );
}

type RowProps = Omit<ComponentProps<"div">, "onClick"> & {
  onClick?: (event: ReactMouseEvent<HTMLElement>) => void;
  disabled?: boolean;
  closeOnClick?: boolean;
};

/** Hover and keyboard focus, shown as `data-highlighted`. */
const highlightProps = {
  onFocus(event: { currentTarget: HTMLElement }) {
    event.currentTarget.setAttribute("data-highlighted", "");
  },
  onBlur(event: { currentTarget: HTMLElement }) {
    event.currentTarget.removeAttribute("data-highlighted");
  },
  onPointerMove(event: ReactPointerEvent<HTMLElement>) {
    const row = event.currentTarget;
    if (event.pointerType === "touch" || row.hasAttribute("data-disabled")) return;
    if (document.activeElement !== row) row.focus({ preventScroll: true });
  },
  onPointerLeave(event: ReactPointerEvent<HTMLElement>) {
    const row = event.currentTarget;
    if (event.pointerType === "touch" || document.activeElement !== row) return;
    row.closest<HTMLElement>("[role=menu]")?.focus({ preventScroll: true });
  },
};

/** The props every row shares, and its choosing. */
function useRow(
  kind: "item" | "toggle",
  { disabled, closeOnClick, onClick }: Pick<RowProps, "disabled" | "closeOnClick" | "onClick">,
  choose?: (event: ReactMouseEvent<HTMLElement>) => void,
) {
  const menu = useMenu();
  return {
    tabIndex: -1,
    "data-menu-row": kind,
    "aria-disabled": disabled || undefined,
    "data-disabled": disabled ? "" : undefined,
    ...highlightProps,
    onClick(event: ReactMouseEvent<HTMLElement>) {
      if (disabled) {
        event.preventDefault();
        return;
      }
      onClick?.(event);
      choose?.(event);
      if (closeOnClick) menu.setOpen(false, "item-press", event.nativeEvent);
    },
  };
}

/** A row that acts (`role="menuitem"`); choosing it closes the menu. */
export function Item({ disabled, closeOnClick = true, onClick, ...props }: RowProps) {
  const row = useRow("item", { disabled, closeOnClick, onClick });
  return <div role="menuitem" {...props} {...row} />;
}

/** A row that is a link; it closes the menu only with `closeOnClick`. */
export function LinkItem({
  disabled,
  closeOnClick = false,
  onClick,
  ...props
}: Omit<ComponentProps<"a">, "onClick"> & Pick<RowProps, "disabled" | "closeOnClick" | "onClick">) {
  const row = useRow("item", { disabled, closeOnClick, onClick });
  return <a role="menuitem" {...props} {...row} />;
}

/** A switch as a row (`role="menuitemcheckbox"`); it stays open. */
export function CheckboxItem({
  checked,
  onCheckedChange,
  disabled,
  closeOnClick = false,
  onClick,
  ...props
}: RowProps & {
  checked: boolean;
  onCheckedChange?: (checked: boolean, event: ReactMouseEvent<HTMLElement>) => void;
}) {
  const row = useRow("toggle", { disabled, closeOnClick, onClick }, (event) =>
    onCheckedChange?.(!checked, event),
  );
  return (
    <div
      role="menuitemcheckbox"
      aria-checked={checked}
      data-checked={checked ? "" : undefined}
      data-unchecked={checked ? undefined : ""}
      {...props}
      {...row}
    />
  );
}

const RadioContext = createContext<{
  value: unknown;
  onValueChange?: (value: string, event: ReactMouseEvent<HTMLElement>) => void;
} | null>(null);

/** One choice among rows (`role="group"`). */
export function RadioGroup({
  value,
  onValueChange,
  ...props
}: Omit<ComponentProps<"div">, "onChange"> & {
  value: string;
  onValueChange?: (value: string, event: ReactMouseEvent<HTMLElement>) => void;
}) {
  const group = useMemo(() => ({ value, onValueChange }), [value, onValueChange]);
  return (
    <RadioContext value={group}>
      <div role="group" {...props} />
    </RadioContext>
  );
}

/** A choice in a `RadioGroup` (`role="menuitemradio"`); it stays open. */
export function RadioItem({
  value,
  disabled,
  closeOnClick = false,
  onClick,
  ...props
}: RowProps & { value: string }) {
  const group = use(RadioContext);
  const checked = group?.value === value;
  const row = useRow("toggle", { disabled, closeOnClick, onClick }, (event) =>
    group?.onValueChange?.(value, event),
  );
  return (
    <div
      role="menuitemradio"
      aria-checked={checked}
      data-checked={checked ? "" : undefined}
      data-unchecked={checked ? undefined : ""}
      {...props}
      {...row}
    />
  );
}

/** A hairline between groups of rows. */
export function Separator(props: ComponentProps<"div">) {
  return <div role="separator" aria-orientation="horizontal" {...props} />;
}

