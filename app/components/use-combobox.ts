"use client";

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { cn } from "../lib/cn";

/** A combobox's list of options, in the top layer under (or over) its field. */
export const comboboxMenu = (shown: boolean) =>
  cn(
    "fixed inset-auto z-900 m-0 flex-col gap-1 overflow-y-auto overscroll-contain rounded-xl border border-border bg-surface p-1.5 text-ink",
    "shadow-[0_12px_40px_rgb(20_28_24/0.14),0_2px_6px_rgb(20_28_24/0.04)]",
    shown ? "flex" : "hidden",
  );

/** One option in a combobox's list; `active` while the arrows are on it. */
export const comboboxOption = (active: boolean) =>
  cn(
    "relative flex min-h-9 w-full shrink-0 cursor-default rounded-lg px-2.5 py-1.5 text-left",
    "pointer-coarse:min-h-11 hover:bg-surface-muted",
    "pointer-coarse:active:bg-ink/[0.05] dark:pointer-coarse:active:bg-surface-muted/65",
    // Reaches halfway across the gaps, so none is dead to the pointer.
    "before:absolute before:inset-x-0 before:-inset-y-0.5",
    active && "bg-surface-muted",
  );

/**
 * A text field with a list of `count` options to pick from as it's typed in
 * (the place and project pickers): the list's place in the top layer,
 * clear of the panel's clipped content, and the arrows, Enter and Escape.
 * Enter on an option calls `onChoose` with its index.
 */
export function useCombobox({
  count,
  onChoose,
  onClose,
  minWidth = 0,
}: {
  count: number;
  onChoose: (index: number) => void;
  /** Run as the list closes, to reset what the field keeps besides. */
  onClose?: () => void;
  /** The list's least width, wider than a narrow field. */
  minWidth?: number;
}) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  useLayoutEffect(() => {
    const popup = menu.current;
    const field = input.current;
    if (!open || !popup || !field) return;
    // The top layer keeps it clear of the panel's clipped, scrolled content.
    popup.showPopover();
    const place = () => {
      const rect = field.getBoundingClientRect();
      const gutter = 14;
      const gap = 6;
      const below = window.innerHeight - rect.bottom - gutter - gap;
      const above = rect.top - gutter - gap;
      const upward = below < 200 && above > below;
      Object.assign(popup.style, {
        left: `${rect.left}px`,
        width: `${Math.max(rect.width, minWidth)}px`,
        maxHeight: `${Math.min(300, Math.max(80, upward ? above : below))}px`,
        top: upward ? "auto" : `${rect.bottom + gap}px`,
        bottom: upward ? `${window.innerHeight - rect.top + gap}px` : "auto",
      });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      if (popup.matches(":popover-open")) popup.hidePopover();
    };
  }, [open, minWidth]);

  // The active option stays in sight as the arrows move it.
  useLayoutEffect(() => {
    if (!open || active < 0) return;
    menu.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const close = () => {
    setOpen(false);
    setActive(-1);
    onClose?.();
  };
  const optionId = (index: number) => `${listId}-${index}`;

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) return setOpen(true);
      if (!count) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive(
        active < 0
          ? step > 0
            ? 0
            : count - 1
          : (active + step + count) % count,
      );
    } else if (event.key === "Enter" && open) {
      event.preventDefault();
      if (active >= 0 && active < count) onChoose(active);
      else close();
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  return {
    input,
    open,
    active,
    close,
    /** After typing `text`: the list opens on its first option, if any typed. */
    typed(text: string) {
      setOpen(true);
      setActive(text.trim() ? 0 : -1);
    },
    inputProps: {
      ref: input,
      role: "combobox",
      "aria-expanded": open,
      "aria-controls": listId,
      "aria-autocomplete": "list",
      "aria-activedescendant":
        open && active >= 0 ? optionId(active) : undefined,
      autoComplete: "off",
      onFocus: () => setOpen(true),
      onClick: () => setOpen(true),
      onBlur: close,
      onKeyDown,
    } as const,
    menuProps: {
      ref: menu,
      id: listId,
      popover: "manual",
      role: "listbox",
      // Choosing keeps the field focused.
      onPointerDown: (event: { preventDefault: () => void }) =>
        event.preventDefault(),
    } as const,
    optionProps: (index: number) => ({
      id: optionId(index),
      "data-index": index,
      role: "option",
      "aria-selected": index === active,
    }),
  };
}
