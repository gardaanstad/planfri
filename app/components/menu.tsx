"use client";

import {
  createContext,
  use,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { lazyPart } from "./lazy-part";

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
export type Opening = { highlight: "first" | "last" | null; pressedAt: number | null };

export type MenuContextValue = {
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

export function useMenu() {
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
  onPointerEnter,
  onFocus,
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
      onPointerEnter={(event) => {
        preloadMenu();
        onPointerEnter?.(event);
      }}
      onFocus={(event) => {
        preloadMenu();
        onFocus?.(event);
      }}
      onPointerDown={(event) => {
        preloadMenu();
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

export type Side = "top" | "bottom";
export type Align = "start" | "center" | "end";

/** What the menu opens from instead of its trigger, such as a point. */
export type MenuAnchor = { getBoundingClientRect(): DOMRect };

export type PopupProps = Omit<ComponentProps<"div">, "children"> & {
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
  // Open before its popup has drawn (a first open, its code still coming),
  // Escape is still the menu's, rather than closing what it's over. Once
  // drawn, the popup takes Escape itself (menu-popup.tsx).
  const { open, popupId, setOpen } = menu;
  useLayoutEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || document.getElementById(popupId)) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false, "escape-key", event);
    };
    document.addEventListener("keydown", escape, true);
    return () => document.removeEventListener("keydown", escape, true);
  }, [open, popupId, setOpen]);
  if (!menu.open) return null;
  return createPortal(<Surface {...props} />, document.body);
}

/**
 * The popup and its rows, loaded apart (menu-popup.tsx): ahead while the
 * page is idle (explorer.tsx), as the pointer comes over a trigger or
 * focus reaches it, or as the menu opens.
 */
export const popupPart = lazyPart(() => import("./menu-popup"));
export const preloadMenu = () => void popupPart.load().catch(() => {});
const Surface = popupPart.component((popup) => popup.Surface);
const Item = popupPart.component((popup) => popup.Item);
const LinkItem = popupPart.component((popup) => popup.LinkItem);
const CheckboxItem = popupPart.component((popup) => popup.CheckboxItem);
const RadioGroup = popupPart.component((popup) => popup.RadioGroup);
const RadioItem = popupPart.component((popup) => popup.RadioItem);
const Separator = popupPart.component((popup) => popup.Separator);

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
