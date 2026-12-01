"use client";
import { useEffect, type RefObject } from "react";

/**
 * Places an open popover `gap` px under `anchor`, or over it where there's
 * no room below, kept 12px inside the window.
 */
export function placePopover(popover: HTMLElement, anchor: Element, gap: number) {
  const at = anchor.getBoundingClientRect();
  const box = popover.getBoundingClientRect();
  popover.style.left = `${Math.max(12, Math.min(at.left, window.innerWidth - box.width - 12))}px`;
  const top =
    at.bottom + box.height + 8 < window.innerHeight - 12
      ? at.bottom + gap
      : at.top - box.height - gap;
  popover.style.top = `${Math.max(12, top)}px`;
}

/**
 * While `open`, a popover stays where it opened: scrolling the project's
 * page under `trigger`, or resizing the window, hides it.
 */
export function useHideOnScroll(
  open: boolean,
  trigger: RefObject<Element | null>,
  popover: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!open) return;
    const hide = () => popover.current?.hidePopover();
    const scroller = trigger.current?.closest("[data-project-scroll]");
    scroller?.addEventListener("scroll", hide, { passive: true });
    window.addEventListener("resize", hide);
    return () => {
      scroller?.removeEventListener("scroll", hide);
      window.removeEventListener("resize", hide);
    };
  }, [open, trigger, popover]);
}
