"use client";

import { type ComponentProps } from "react";
import { cx } from "../lib/cn";

/**
 * Where content runs on past a scroller's edge, the edge is drawn as a
 * drawing would draw it (docs/design.md, Edges), never a fade or a blur:
 *
 * - Under a bar (a header, or a footer such as a drawer's switch row) the
 *   bar is paper, ruled off from what scrolls under it in ink. The element
 *   reaches `edgeReach` past the bar, as its callers place it; the paper
 *   and rule stop at the bar's own edge.
 * - Where content is simply cut (`cut`: a list or sheet running on past its
 *   bottom), a strip of paper along the edge carries a break line, the
 *   drawing's mark for "continues".
 *
 * `--edge-in` (0–1) says whether there's anything under it: any amount
 * shows it whole, at once; none hides it. Set it with `setEdgeIn` as
 * content passes under the edge, or with a class. Not drawn without
 * `data-in`, which `setEdgeIn` or `shown` sets.
 *
 * Where it meets a sheet's edge, `corners` shapes the paper to match.
 */

/** A drawing's break line: a rule with a zigzag in it, where a view is cut. */
export function BreakLine({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cx("flex w-full items-center text-ink", className)}>
      <span className="h-px flex-1 bg-current" />
      <svg width="14" height="10" viewBox="0 0 14 10" className="shrink-0">
        <path d="M0 5h3.5l2-4 3 8 2-4H14" fill="none" stroke="currentColor" strokeWidth="1" />
      </svg>
      <span className="h-px flex-1 bg-current" />
    </span>
  );
}

/**
 * How far an edge reaches past the bar it rules off (the bar's paper stops
 * short of it), and how much scroll brings it in, in px.
 */
export const edgeReach = 32;

/**
 * Says how far content has come under an edge, `amount` (0–1), clamped:
 * the edge is drawn, whole, once there's any.
 */
export function setEdgeIn(element: HTMLElement | null | undefined, amount: number) {
  if (!element) return;
  const clamped = Math.min(1, Math.max(0, amount));
  setVariable(element, "--edge-in", String(clamped));
  if (element.hasAttribute("data-in") !== clamped > 0)
    element.toggleAttribute("data-in", clamped > 0);
}

/**
 * Sets a custom property unless it already has that value: scroll handlers
 * set them on every event, and each write restyles what's under it, even
 * when nothing changed (at rest past an edge's reach).
 */
function setVariable(element: HTMLElement, name: string, value: string) {
  if (element.style.getPropertyValue(name) !== value)
    element.style.setProperty(name, value);
}

export function EdgeBlur({
  edge,
  shown,
  corners,
  cut,
  flush = false,
  className,
  ...props
}: ComponentProps<"div"> & {
  edge: "top" | "bottom";
  /** Drawn; otherwise `setEdgeIn` draws it. */
  shown?: boolean;
  /** Rounded corners, such as a sheet's (see above). */
  corners?: string;
  /** Content simply cut here, with no bar: a break line marks the edge. */
  cut?: boolean;
  /** Out to the right edge, where touch scrollbars run, already clear of one. */
  flush?: boolean;
}) {
  return (
    // Empty, so nothing for assistive tech to skip.
    <div
      data-edge-blur={edge}
      data-in={shown ? "" : undefined}
      className={cx(
        // Short of the scrollbar's gutter (`scroller`), so the
        // scrollbar stands clear of it, whole, and where scrollbars overlay
        // a mouse still reaches theirs. Touch scrollbars only flash while
        // scrolling, so it runs to the edge.
        "pointer-events-none absolute left-0 pointer-fine:right-[max(var(--scrollbar-size,0px),0.5rem)] hidden data-in:block",
        flush ? "right-0" : "right-[var(--scrollbar-size,0px)]",
        // Whole at any amount in, none at nothing: no fading.
        "opacity-[clamp(0,calc(var(--edge-in)*1000),1)]",
        className,
      )}
      {...props}
    >
      {cut ? (
        <span
          className={cx(
            "absolute inset-x-0 flex h-3 items-center bg-surface",
            edge === "top" ? "top-0" : "bottom-0",
          )}
        >
          <BreakLine />
        </span>
      ) : (
        <span
          className={cx(
            "absolute inset-x-0 border-ink bg-surface",
            edge === "top" ? "top-0 border-b" : "bottom-0 border-t",
            corners,
          )}
          style={edge === "top" ? { bottom: edgeReach } : { top: edgeReach }}
        />
      )}
    </div>
  );
}
