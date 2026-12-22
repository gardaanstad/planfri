"use client";

import { useEffect, useRef } from "react";
import { keyboardFocused } from "../lib/ui";

const showDelay = 200;
// Explanatory tooltips (`data-tooltip-delay="long"`) wait until the pointer
// rests, so they don't flash while moving across the content.
const longDelay = 600;
// Moving between tooltipped controls skips the delay for this long.
const warmWindow = 500;
const gap = 6;
// From a control in a column: the box's padding and border, and the gap.
const columnGap = 14;
const edge = 8;

/**
 * One shared tooltip for every element with `data-tooltip`. It renders in the
 * top layer, so scroll containers and dialogs never clip it. Tooltips are
 * for desktop: touch input is ignored, and keyboard focus shows it for
 * focus-visible controls.
 */
export default function TooltipLayer() {
  const tipRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const tip = tipRef.current;
    if (!tip) return;
    let target: HTMLElement | null = null;
    let timer = 0;
    let hiddenAt = 0;
    // Where the pointer is across, for a tooltip that follows it.
    let pointerX = 0;
    const isOpen = () => tip.matches(":popover-open");

    function place(element: HTMLElement) {
      const anchor = element.getBoundingClientRect();
      const box = tip!.getBoundingClientRect();
      // Beside a control in a column, clear of the column's box, so it
      // never lies over the one above.
      if (element.dataset.tooltipSide === "left") {
        const beside = Math.max(anchor.left - box.width - columnGap, edge);
        const middle = anchor.top + (anchor.height - box.height) / 2;
        tip!.style.translate = `${Math.round(beside)}px ${Math.round(middle)}px`;
        tip!.dataset.side = "left";
        return;
      }
      const below =
        element.dataset.tooltipSide === "bottom" ||
        anchor.top - box.height - gap < edge;
      const top = below ? anchor.bottom + gap : anchor.top - box.height - gap;
      // `data-tooltip-follow` keeps it over the pointer along the element.
      const middle =
        element.dataset.tooltipFollow === undefined
          ? anchor.left + anchor.width / 2
          : Math.min(Math.max(pointerX, anchor.left), anchor.right);
      const left = Math.min(
        Math.max(middle - box.width / 2, edge),
        window.innerWidth - box.width - edge,
      );
      tip!.style.translate = `${Math.round(left)}px ${Math.round(top)}px`;
      tip!.dataset.side = below ? "bottom" : "top";
    }

    function show(element: HTMLElement) {
      const text = element.dataset.tooltip;
      if (!text) return hide();
      // A trigger whose menu, sheet or popover is open needs no tooltip; a
      // disclosure that stays beside what it shows (`data-tooltip-expanded`)
      // keeps its own, which names what it does next.
      if (
        element.matches(
          '[aria-expanded="true"]:not([data-tooltip-expanded]), [data-popup-open]',
        )
      )
        return hide();
      // A name shown inside the control makes its tooltip redundant; once a
      // narrow layout hides that name, the tooltip stands in for it.
      const label = element.querySelector("[data-tooltip-label]");
      if (label?.checkVisibility({ visibilityProperty: true })) return hide();
      // Text that may be cut short shows whole in its tooltip, and only then.
      const clip = element.querySelector("[data-tooltip-clip]");
      if (
        clip &&
        clip.scrollHeight <= clip.clientHeight &&
        clip.scrollWidth <= clip.clientWidth
      )
        return hide();
      target = element;
      window.clearTimeout(timer);
      const warm = isOpen() || performance.now() - hiddenAt < warmWindow;
      timer = window.setTimeout(
        () => {
          if (target !== element || !element.isConnected) return;
          tip!.textContent = text;
          // Re-open so the tooltip stacks above any dialog opened since.
          if (isOpen()) tip!.hidePopover();
          tip!.showPopover();
          place(element);
        },
        warm
          ? 0
          : element.dataset.tooltipDelay === "long"
            ? longDelay
            : showDelay,
      );
    }

    function hide() {
      window.clearTimeout(timer);
      target = null;
      if (isOpen()) {
        tip!.hidePopover();
        hiddenAt = performance.now();
      }
    }

    const tooltipped = (node: EventTarget | null) =>
      node instanceof Element
        ? node.closest<HTMLElement>("[data-tooltip]")
        : null;
    const over = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      pointerX = event.clientX;
      const element = tooltipped(event.target);
      if (element === target) return;
      if (element) show(element);
      else hide();
    };
    const focus = (event: FocusEvent) => {
      const element = tooltipped(event.target);
      // Not a heading: it's focused as its page opens, not reached for.
      if (element && !element.matches("h1, h2") && keyboardFocused(element)) show(element);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      pointerX = event.clientX;
      if (target?.dataset.tooltipFollow !== undefined && isOpen())
        place(target);
    };
    const leave = (event: PointerEvent) => {
      if (!event.relatedTarget) hide();
    };

    document.addEventListener("pointerover", over);
    document.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerout", leave);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", hide);
    document.addEventListener("keydown", key, true);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerout", leave);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  return (
    <div
      ref={tipRef}
      popover="manual"
      role="tooltip"
      aria-hidden="true"
      className={[
        "pointer-events-none fixed inset-auto top-0 left-0 m-0 w-max max-w-60 rounded-md border-0 bg-inverse px-2 py-1.25",
        "text-xs leading-[1.35] font-medium text-on-inverse shadow-popover",
        "motion-safe:animate-tooltip-in motion-safe:data-[side=bottom]:animate-tooltip-in-below",
      ].join(" ")}
    />
  );
}
