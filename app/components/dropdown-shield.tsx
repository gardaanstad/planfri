"use client";

import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/*
 * Apart from dropdown.tsx, which imports Base UI's menu: a page whose only
 * dropdowns are hand-built (the map's layers, `ChoiceSelect`) takes this
 * without the menu's code.
 */

/**
 * The clear layer under a hand-built dropdown in the top layer. Render
 * `shield` beside the dropdown and call `show()` just before the dropdown
 * enters the top layer, so it lands under it, and `hide()` as it leaves. A
 * press on the layer calls `onDismiss`.
 */
export function useDropdownShield(
  trigger: RefObject<HTMLElement | null>,
  onDismiss: () => void,
) {
  const layer = useRef<HTMLDivElement>(null);
  const dismiss = useRef(onDismiss);
  useLayoutEffect(() => {
    dismiss.current = onDismiss;
  });
  // Undoes what `show` set up.
  const cleanup = useRef<(() => void) | null>(null);

  // Stable, so effects can list them.
  const [controls] = useState(() => ({
    show() {
      const element = layer.current;
      if (!element || cleanup.current) return;
      // A hole where the trigger is, kept on it as the page moves.
      const cut = () => {
        const rect = trigger.current?.getBoundingClientRect();
        element.style.clipPath = rect
          ? `polygon(0 0,100% 0,100% 100%,0 100%,0 0,${rect.left}px ${rect.top}px,${rect.left}px ${rect.bottom}px,${rect.right}px ${rect.bottom}px,${rect.right}px ${rect.top}px,${rect.left}px ${rect.top}px)`
          : "";
      };
      element.showPopover();
      cut();
      window.addEventListener("resize", cut);
      window.addEventListener("scroll", cut, true);
      cleanup.current = () => {
        window.removeEventListener("resize", cut);
        window.removeEventListener("scroll", cut, true);
        if (element.matches(":popover-open")) element.hidePopover();
      };
    },
    hide() {
      cleanup.current?.();
      cleanup.current = null;
    },
  }));
  useLayoutEffect(() => controls.hide, [controls]);

  const shield = (
    <div
      ref={layer}
      popover="manual"
      aria-hidden="true"
      data-dropdown-shield=""
      className="fixed inset-0 m-0 h-auto w-auto border-0 bg-transparent p-0"
      // Closes as the mouse goes down, like the dropdowns open, and the
      // release's click is spent; focus stays where it was.
      data-press=""
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => dismiss.current()}
      onContextMenu={(event) => {
        event.preventDefault();
        dismiss.current();
      }}
    />
  );
  return { shield, ...controls };
}
