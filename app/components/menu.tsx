"use client";

import {
  createContext,
  use,
  useCallback,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { cx } from "../lib/cn";
import { useDropdownShield } from "./dropdown-shield";
import { raiseToasts } from "./toast";

/*
 * A menu of actions: a button that opens a list of rows in the top layer,
 * as WAI-ARIA's menu button has it. Built on the platform (the Popover API
 * for the layer, `useDropdownShield` for the clear layer that takes the
 * pointer), in place of Base UI's `Menu`, whose code (and Floating UI's)
 * came with the first page for menus few open.
 *
 * - The trigger opens it as the mouse goes down (`aria-haspopup`,
 *   `aria-expanded`, `data-popup-open` while open); touch, pen and the
 *   keyboard keep the click. Arrow keys on the trigger open it on the first
 *   or last row.
 * - Rows take focus as the pointer moves over them and from the arrow keys
 *   (Home and End too, and typing a row's first letters), and show it as
 *   `data-highlighted`. Enter or Space chooses one. A press dragged from the
 *   trigger and let go on a row chooses it.
 * - Escape, a press outside, a second press on the trigger or choosing a
 *   row closes it, and focus goes back to the trigger, unless the choice
 *   moved it on. Tab closes it and moves on from the trigger.
 */

export type MenuChangeReason =
  | "trigger-press"
  | "item-press"
  | "escape-key"
  | "outside-press"
  | "focus-out";

export type MenuChangeDetails = {
  reason: MenuChangeReason;
  event?: Event;
  /** Keeps the menu as it is. */
  cancel(): void;
  readonly isCanceled: boolean;
};

/**
 * How it was opened, read once as it opens: the row the keyboard puts focus
 * on, and when a mouse press on the trigger opened it.
 */
type Opening = { highlight: "first" | "last" | null; pressedAt: number | null };

type MenuContextValue = {
  open: boolean;
  setOpen(next: boolean, reason: MenuChangeReason, event?: Event): void;
  /** Opens it from the trigger, as `opening` says. */
  openFrom(opening: Opening, event: Event): void;
  takeOpening(): Opening;
  trigger: RefObject<HTMLButtonElement | null>;
  setTrigger(node: HTMLButtonElement | null): void;
  triggerId: string;
  popupId: string;
};

const MenuContext = createContext<MenuContextValue | null>(null);

function useMenu() {
  const menu = use(MenuContext);
  if (!menu) throw new Error("Menu parts must be inside a Menu.Root.");
  return menu;
}

function setRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === "function") ref(value);
  else if (ref) ref.current = value;
}

function Root({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  children,
}: {
  /** Controlled: open while true. */
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean, details: MenuChangeDetails) => void;
  children: ReactNode;
}) {
  const [openState, setOpenState] = useState(defaultOpen);
  const open = openProp ?? openState;
  const onChange = useRef(onOpenChange);
  useLayoutEffect(() => {
    onChange.current = onOpenChange;
  });
  const trigger = useRef<HTMLButtonElement | null>(null);
  const opening = useRef<Opening>({ highlight: null, pressedAt: null });
  const id = useId();
  const [controls] = useState(() => {
    const setOpen = (next: boolean, reason: MenuChangeReason, event?: Event) => {
      let canceled = false;
      onChange.current?.(next, {
        reason,
        event,
        cancel: () => (canceled = true),
        get isCanceled() {
          return canceled;
        },
      });
      if (!canceled) setOpenState(next);
    };
    return {
      setOpen,
      openFrom(next: Opening, event: Event) {
        opening.current = next;
        setOpen(true, "trigger-press", event);
      },
      takeOpening() {
        const taken = opening.current;
        opening.current = { highlight: null, pressedAt: null };
        return taken;
      },
      setTrigger(node: HTMLButtonElement | null) {
        trigger.current = node;
      },
    };
  });
  const value = useMemo(
    () => ({
      open,
      ...controls,
      trigger,
      triggerId: `${id}menu-trigger`,
      popupId: `${id}menu`,
    }),
    [open, controls, id],
  );
  return <MenuContext value={value}>{children}</MenuContext>;
}

/** The button that opens the menu; see the notes at the top. */
function Trigger({
  ref,
  disabled,
  onPointerDown,
  onMouseDown,
  onClick,
  onKeyDown,
  ...props
}: ComponentProps<"button">) {
  const menu = useMenu();
  // The pointer of the press under way, to tell a mouse from a finger.
  const pointer = useRef("");
  const open = (highlight: Opening["highlight"], pressedAt: number | null, event: Event) =>
    menu.openFrom({ highlight, pressedAt }, event);
  // Stable, so the trigger stays known through the commit that closes the
  // menu, whose cleanup gives it focus back.
  const { setTrigger } = menu;
  const attach = useCallback(
    (node: HTMLButtonElement | null) => {
      setTrigger(node);
      setRef(ref, node);
    },
    [setTrigger, ref],
  );
  return (
    <button
      type="button"
      {...props}
      ref={attach}
      id={menu.triggerId}
      disabled={disabled}
      aria-haspopup="menu"
      aria-expanded={menu.open}
      aria-controls={menu.open ? menu.popupId : undefined}
      data-popup-open={menu.open ? "" : undefined}
      onPointerDown={(event) => {
        pointer.current = event.pointerType;
        onPointerDown?.(event);
      }}
      onMouseDown={(event) => {
        onMouseDown?.(event);
        if (event.defaultPrevented || event.button !== 0 || disabled) return;
        if (pointer.current && pointer.current !== "mouse") return;
        // Focus goes to the menu, not to the trigger the press would focus.
        event.preventDefault();
        if (menu.open) menu.setOpen(false, "trigger-press", event.nativeEvent);
        else open(null, event.timeStamp, event.nativeEvent);
      }}
      onClick={(event) => {
        onClick?.(event);
        const type = pointer.current;
        pointer.current = "";
        // A mouse press acted as it went down.
        if (event.defaultPrevented || disabled || type === "mouse") return;
        if (menu.open) menu.setOpen(false, "trigger-press", event.nativeEvent);
        // Enter or Space (no pointer, no detail) start on the first row.
        else open(event.detail === 0 && !type ? "first" : null, null, event.nativeEvent);
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || disabled) return;
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        open(event.key === "ArrowDown" ? "first" : "last", null, event.nativeEvent);
      }}
    />
  );
}

type Side = "top" | "bottom";
type Align = "start" | "center" | "end";

/** What the menu opens from instead of its trigger, such as a point. */
export type MenuAnchor = { getBoundingClientRect(): DOMRect };

type PopupProps = Omit<ComponentProps<"div">, "children"> & {
  side?: Side;
  align?: Align;
  /** The gap to the trigger, in pixels. */
  sideOffset?: number;
  anchor?: MenuAnchor | null;
  children: ReactNode;
};

/**
 * The rows' popup (`role="menu"`), in the top layer over the clear layer,
 * on `side` of the trigger and lined up with its `align` edge. It flips to
 * the other side, or the other edge, where it would leave the window, and
 * is kept 5px inside it.
 */
function Popup(props: PopupProps) {
  const menu = useMenu();
  if (!menu.open) return null;
  return createPortal(<Surface {...props} />, document.body);
}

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

function Surface({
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
function Item({ disabled, closeOnClick = true, onClick, ...props }: RowProps) {
  const row = useRow("item", { disabled, closeOnClick, onClick });
  return <div role="menuitem" {...props} {...row} />;
}

/** A row that is a link; it closes the menu only with `closeOnClick`. */
function LinkItem({
  disabled,
  closeOnClick = false,
  onClick,
  ...props
}: Omit<ComponentProps<"a">, "onClick"> & Pick<RowProps, "disabled" | "closeOnClick" | "onClick">) {
  const row = useRow("item", { disabled, closeOnClick, onClick });
  return <a role="menuitem" {...props} {...row} />;
}

/** A switch as a row (`role="menuitemcheckbox"`); it stays open. */
function CheckboxItem({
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
function RadioGroup({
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
function RadioItem({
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
function Separator(props: ComponentProps<"div">) {
  return <div role="separator" aria-orientation="horizontal" {...props} />;
}

export const Menu = {
  Root,
  Trigger,
  Popup,
  Item,
  LinkItem,
  CheckboxItem,
  RadioGroup,
  RadioItem,
  Separator,
};
