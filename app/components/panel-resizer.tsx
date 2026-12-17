"use client";
import { type RefObject, useEffect, useRef, useState } from "react";
import { cx } from "../lib/cn";

const storageKey = "planfri-panel-width";
// The narrow sidebar's layout, whole: its list count, order and views on
// one line, and its bar with room to type in the search.
const minWidth = 360;
const maxWidth = 760;
// The map keeps at least this much of the window.
const minMap = 360;
/** How the sidebar is sized, for the map's still to frame as the map will (`lib/map-still.ts`). */
export const panelSizing = { key: storageKey, min: minWidth, max: maxWidth, minMap, share: 0.32, narrowest: 452, widest: 480 };
// Narrower, the sidebar's controls give way (`narrow:`, see globals.css):
// its list's 450px inside the sheet's 1px border.
const narrowBelow = 452;
const keyStep = 16;
const largeKeyStep = 64;

/**
 * The widest the panel is before anyone resizes it, on a wide window; what
 * its photos are fetched for (`panelImageSizes` in panel-image.ts).
 */
export const defaultMaxWidth = panelSizing.widest;

/**
 * The width the panel has before anyone resizes it: 32% of the window, but
 * never narrow (450px inside its 1px border), where the bar's and the foot's names give way.
 */
function defaultWidth() {
  const { share, narrowest, widest } = panelSizing;
  return Math.round(Math.min(Math.max(window.innerWidth * share, narrowest), widest));
}
function bounds() {
  const min = minWidth;
  const max = Math.max(min, Math.min(maxWidth, window.innerWidth - minMap));
  return { min, max };
}
function clamp(width: number) {
  const { min, max } = bounds();
  return Math.round(Math.min(Math.max(width, min), max));
}
function storedWidth() {
  try {
    const stored = Number(localStorage.getItem(storageKey));
    return Number.isFinite(stored) && stored > 0 ? stored : null;
  } catch {
    return null;
  }
}
function storeWidth(width: number | null) {
  try {
    if (width === null) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, String(width));
  } catch {
    /* The width just isn't remembered. */
  }
}

/**
 * The desktop sidebar's right edge, over the map. Dragging writes the
 * width to `--panel-width` on `panel` once per frame, without re-rendering,
 * and marks it `data-narrow` below the width its controls need;
 * React only hears the final width. Arrow keys, Home and End resize too, and
 * a double click returns to the default width.
 */
export default function PanelResizer({
  panel,
  root,
  controls,
  onResizeStart,
  onResize,
  onResizeEnd,
  className,
}: {
  /** Takes the width, as `--panel-width`, for all that is sized by it. */
  panel: RefObject<HTMLElement | null>;
  /** Marked with `data-resizing` while dragging, for cursor and selection. */
  root: RefObject<HTMLElement | null>;
  /** The panel's id. */
  controls: string;
  onResizeStart?: () => void;
  /** Once per frame while the width changes. */
  onResize?: () => void;
  onResizeEnd?: () => void;
  className?: string;
}) {
  const handle = useRef<HTMLDivElement>(null);
  // Only for the ARIA values; the width itself lives in the CSS variable.
  const [width, setWidth] = useState<number | null>(null);
  const [range, setRange] = useState({ min: minWidth, max: maxWidth });
  const frame = useRef(0);
  const drag = useRef<{ start: number; from: number; to: number } | null>(
    null,
  );

  function apply(next: number) {
    panel.current?.style.setProperty("--panel-width", `${next}px`);
    panel.current?.toggleAttribute("data-narrow", next < narrowBelow);
    handle.current?.setAttribute("aria-valuenow", String(next));
  }
  /** Applies a width outside a drag: clamped, remembered, map in sync. */
  function commit(next: number | null) {
    const value = clamp(next ?? defaultWidth());
    onResizeStart?.();
    apply(value);
    onResizeEnd?.();
    setWidth(value);
    storeWidth(next === null ? null : value);
  }

  // The stored width, then again whenever the window changes size.
  useEffect(() => {
    let last: number | null = null;
    const fit = (first = false) => {
      setRange(bounds());
      const stored = storedWidth();
      const value = clamp(stored ?? defaultWidth());
      if (value === last) return;
      last = value;
      // As the page opens at the default width, the sidebar stands at it
      // already (CSS, no width set yet): nothing beside it moves, so
      // nothing is told, and the explorer doesn't render again as it
      // hydrates.
      const moved =
        !first || stored !== null || Boolean(panel.current?.style.getPropertyValue("--panel-width"));
      if (moved) onResizeStart?.();
      apply(value);
      if (moved) onResizeEnd?.();
      setWidth(value);
    };
    fit(true);
    const refit = () => fit();
    window.addEventListener("resize", refit);
    return () => {
      window.removeEventListener("resize", refit);
      cancelAnimationFrame(frame.current);
    };
    // Mount only; `apply` reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function end(event: React.PointerEvent) {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    handle.current?.releasePointerCapture?.(event.pointerId);
    root.current?.removeAttribute("data-resizing");
    apply(current.to);
    onResizeEnd?.();
    setWidth(current.to);
    storeWidth(current.to);
  }

  return (
    <div
      ref={handle}
      role="separator"
      aria-orientation="vertical"
      aria-label="Bredde på prosjektlisten"
      aria-controls={controls}
      aria-valuemin={range.min}
      aria-valuemax={range.max}
      aria-valuenow={width ?? undefined}
      tabIndex={0}
      data-panel-resizer=""
      className={cx(
        // The grab area lies wholly over the map, so it never covers the
        // list's scrollbar, however thin the browser draws it. Above the
        // panels laid over the list (z 40 up), so its line runs whole.
        "group/resizer absolute inset-y-0 -right-3 z-[100] flex w-3 cursor-col-resize touch-none justify-start outline-none",
        // A hairline on the panel's edge that thickens on hover, focus and drag.
        "before:-ml-px before:h-full before:w-0.5 before:bg-transparent before:transition-colors before:duration-150",
        "hover:before:bg-accent/45 focus-visible:before:w-[3px] focus-visible:before:bg-accent",
        "[[data-resizing]_&]:before:bg-accent",
        className,
      )}
      onPointerDown={(event) => {
        if (event.button !== 0 || !panel.current) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const from = width ?? defaultWidth();
        drag.current = { start: event.clientX, from, to: Math.round(from) };
        root.current?.setAttribute("data-resizing", "");
        onResizeStart?.();
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current) return;
        current.to = clamp(current.from + event.clientX - current.start);
        // Many pointer events per frame; one style write and map sync.
        frame.current ||= requestAnimationFrame(() => {
          frame.current = 0;
          if (!drag.current) return;
          apply(drag.current.to);
          onResize?.();
        });
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => commit(null)}
      onKeyDown={(event) => {
        const current = width ?? defaultWidth();
        const step = event.shiftKey ? largeKeyStep : keyStep;
        const next =
          event.key === "ArrowLeft"
            ? current - step
            : event.key === "ArrowRight"
              ? current + step
              : event.key === "Home"
                ? range.min
                : event.key === "End"
                  ? range.max
                  : undefined;
        if (next === undefined) return;
        event.preventDefault();
        commit(next);
      }}
    />
  );
}
