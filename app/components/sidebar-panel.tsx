"use client";

import { useEffectEvent, useLayoutEffect, type ReactNode } from "react";
import { ArrowLeft, X } from "lucide-react";
import { cx } from "../lib/cn";
import { iconFrame, iconHover } from "../lib/ui";

/**
 * Desktop: how the sidebar floats over the map. The explorer list is its
 * base layer; panels (a project, Lagret, Forslag, a profile) stack on top
 * and share the mode. A collapsed sidebar still shows panels at normal width.
 */
export type SidebarMode = "collapsed" | "normal";

/**
 * Every sidebar change of size shares one transition. Layers are clipped from the visible
 * width before (or from `start`, a clip it was on its way through) to the one
 * after, their shadow kept on the sides still in sight.
 */
export const sidebarTiming = {
  duration: 320,
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
};
export function animateVisibleWidth(
  element: HTMLElement,
  from: number,
  to: number,
  start: string | null = null,
) {
  const clip = (visible: number) =>
    visible > 0
      ? `inset(-80px ${Math.max(0, element.offsetWidth - visible)}px -80px -80px)`
      : "inset(0 100% 0 0)";
  // Held at the end until the layout settles, so the clip never lifts early.
  return element.animate([{ clipPath: start ?? clip(from) }, { clipPath: clip(to) }], {
    ...sidebarTiming,
    fill: "forwards",
  });
}

/**
 * How a closing panel leaves: back into a blur, smaller and fading, the
 * opening pop (`--animate-panel-in`) in reverse, twice as quick, so the sidebar
 * under it is back to hand at once.
 */
const panelGone = { opacity: 0, filter: "blur(8px)", transform: "scale(0.97)" };
export function animatePanelOut(element: HTMLElement, duration = 110) {
  const { opacity, filter, transform } = getComputedStyle(element);
  return element.animate([{ opacity, filter, transform }, panelGone], {
    duration,
    easing: "cubic-bezier(0.4, 0, 1, 1)",
    fill: "forwards",
  });
}

/** A panel opened again while closing comes back from where it got to. */
export function animatePanelBack(element: HTMLElement, exit: Animation) {
  const { opacity, filter, transform } = getComputedStyle(element);
  exit.cancel();
  return element.animate(
    [{ opacity, filter, transform }, { opacity: 1, filter: "none", transform: "none" }],
    // The opening pop's timing (`--animate-panel-in`).
    { duration: 220, easing: sidebarTiming.easing },
  );
}

export const controlButton = cx(iconFrame, iconHover, "size-11 rounded-lg");

/**
 * Escape on the panel on top of the stack. Menus and dialogs over it take
 * Escape first. Listened for as the panel commits, so a key pressed as soon
 * as it shows finds it (a panel whose code came in late paints before its
 * passive effects run).
 */
export function usePanelEscape(active: boolean, onEscape: () => void) {
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      document.querySelector("dialog[open], [data-slot=choice-menu][data-open=true]")
    )
      return;
    event.preventDefault();
    onEscape();
  });
  useLayoutEffect(() => {
    if (!active) return;
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);
}

/**
 * Desktop: a panel in the sidebar stack, a bar with the close control over
 * scrolling content. See `Panel`, which also handles Escape.
 */
export function SidebarPanel({
  name,
  onClose,
  onBack,
  closeLabel = "Lukk",
  bar = true,
  children,
}: {
  /** Names the panel for tests and styling (`data-sidebar-panel`). */
  name: string;
  onClose: () => void;
  /** Back to the panel this one was opened from. */
  onBack?: () => void;
  closeLabel?: string;
  /** False when the content brings its own header (see `PanelHeader`). */
  bar?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className="flex h-full min-h-0 flex-col bg-surface"
      data-sidebar-panel={name}
    >
      {bar && (
        <div
          // The list's header height, so controls stay put as panels open.
          className="flex h-16 shrink-0 items-center gap-0.5 px-3"
        >
          {onBack && (
            <button
              type="button"
              className={cx(controlButton, "text-muted")}
              onClick={onBack}
              aria-label="Tilbake"
              data-tooltip="Tilbake"
            >
              <ArrowLeft size={20} />
            </button>
          )}
          <div className="ml-auto flex items-center gap-0.5">
            <button
              type="button"
              className={controlButton}
              onClick={onClose}
              aria-label={closeLabel}
              data-tooltip={closeLabel}
              data-sidebar-close=""
            >
              <X size={20} />
            </button>
          </div>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col">
        {children}
      </div>
    </div>
  );
}
