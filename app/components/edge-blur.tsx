"use client";

import { useLayoutEffect, type ComponentProps, type RefObject } from "react";
import { cx } from "../lib/cn";

/**
 * Where content runs on past a scroller's edge, it passes under a
 * progressive blur instead of a fade or a solid bar: blur that deepens
 * towards the edge, in layers that each blur more and reach less far in,
 * under a light wash of the surface that keeps what stands over it (a
 * header's title and buttons) readable. A header has no surface: the blur
 * starts right under it, at its top edge, and reaches `edgeReach` past it.
 * Headers float over their scroll with one along their bottom
 * (`useFloatingHeader`); a list or sheet that runs on past its bottom edge
 * has one there.
 *
 * `--edge-in` (0–1) brings it in: blur by its radius, since a blurring layer
 * may not sit in a translucent one, and the wash by its opacity. Set it with
 * `setEdgeIn` as content passes under the edge, or with a class. Hidden
 * without `data-in`, which `setEdgeIn` or `shown` sets: even blurring
 * nothing, Chrome draws dark smudges past a floating sheet's corners from a
 * backdrop filter, so one isn't drawn while there's nothing under it.
 *
 * Under an ancestor that clips with rounded corners, Chrome gets the layers
 * wrong: with `overflow-hidden` and a radius it drops their masks, blurring
 * to the far end; with `clip-path` it drops their blur. So nothing that
 * holds one clips round: a sheet's blur rounds itself with `corners`, which
 * each layer takes, and what scrolls under it is clipped by its scroller,
 * beside it.
 */
// The mobile photo post's bar first had this build, and every edge keeps it:
// blur held across most of what it covers, each layer gone before the next
// lighter one, all gone by the far end. Every ramp eases in and out, with
// no corner where it starts or stops thinning: the eye sees one as a line.
const stops = 12;
const ease = (t: number) => t * t * (3 - 2 * t);
const percent = (value: number) => `${+value.toFixed(2)}%`;

/** Whole from the edge to `from`, eased out to nothing by `to` (in %). */
function mask(direction: string, from: number, to: number) {
  const ramp = Array.from({ length: stops + 1 }, (_, step) => {
    const t = step / stops;
    const alpha = 1 - ease(t);
    return `rgb(0 0 0 / ${+alpha.toFixed(3)}) ${percent(from + (to - from) * t)}`;
  });
  return `linear-gradient(${direction}, ${ramp.join(", ")})`;
}

// Thick behind a header's ink (90% at the edge, still about 75% just past
// halfway), flat at both ends.
function wash(direction: string) {
  const ramp = Array.from({ length: stops + 1 }, (_, step) => {
    const t = step / stops;
    const alpha = 90 * (1 - t ** 4) ** 1.5;
    return `color-mix(in srgb, var(--color-surface) ${percent(alpha)}, transparent) ${percent(t * 100)}`;
  });
  return `linear-gradient(${direction}, ${ramp.join(", ")})`;
}

const radii = [
  "backdrop-blur-[calc(1px*var(--edge-in))]",
  "backdrop-blur-[calc(2px*var(--edge-in))]",
  "backdrop-blur-[calc(4px*var(--edge-in))]",
  "backdrop-blur-[calc(8px*var(--edge-in))]",
];
const reaches = [
  [70, 100],
  [50, 85],
  [30, 70],
  [10, 55],
] as const;
const directions = { top: "to bottom", bottom: "to top" };
const layers = {
  top: reaches.map(([from, to]) => mask(directions.top, from, to)),
  bottom: reaches.map(([from, to]) => mask(directions.bottom, from, to)),
};
const washes = { top: wash(directions.top), bottom: wash(directions.bottom) };

/**
 * How far an edge's blur reaches past what it covers, and how much scroll
 * brings it all the way in, in px.
 */
export const edgeReach = 32;

/**
 * A header's blur at the top of a sheet, which its content reaches: the
 * sheet's own corners, inside its border, so nothing behind the sheet shows
 * through them.
 */
export const sheetEdgeCorners = "rounded-t-[calc(var(--radius-sheet)-1px)]";

/**
 * Brings an edge's blur in by `amount` (0–1), clamped, drawing it only once
 * there's something to blur.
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
 * set them on every event, and each write restyles the layers under it,
 * blurs and all, even when nothing changed (at rest past an edge's reach).
 */
function setVariable(element: HTMLElement, name: string, value: string) {
  if (element.style.getPropertyValue(name) !== value)
    element.style.setProperty(name, value);
}

/**
 * Sets `--over-blur` (0–1) on what holds a top blur, a header, for what
 * stands over it to darken and lift by (see `over-blur` in globals.css): 0
 * at the top of the scroll, 1 once the first image in it reaches the
 * header's bottom, about to pass under its buttons, in step with the
 * scroll between. Over images the wash alone would wash out muted icons
 * and an avatar's edge; over text the header's own stay clear. With no
 * image, or one at the top already, it takes the blur's own reach.
 */
export function setOverBlur(
  blur: HTMLElement | null | undefined,
  scroller: Element,
) {
  const header = blur?.parentElement;
  if (!header) return;
  const scrolled = scroller.scrollTop;
  const bottom = header.getBoundingClientRect().bottom;
  // The first image drawn, past the header's own (a logo) and those not
  // shown (a card's hidden photos).
  let gap = 0;
  // A live collection, which the browser keeps: this runs on every scroll.
  for (const image of scroller.getElementsByTagName("img")) {
    if (header.contains(image)) continue;
    const box = image.getBoundingClientRect();
    if (box.height === 0) continue;
    gap = box.top - bottom;
    break;
  }
  const amount = scrolled / Math.max(edgeReach, scrolled + gap);
  setVariable(header, "--over-blur", String(Math.min(1, Math.max(0, amount))));
}

export function EdgeBlur({
  edge,
  shown,
  corners,
  flush = false,
  className,
  ...props
}: ComponentProps<"div"> & {
  edge: "top" | "bottom";
  /** Drawn; otherwise `setEdgeIn` draws it. */
  shown?: boolean;
  /** Rounded corners, such as a sheet's (see above). */
  corners?: string;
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
        // scrollbar stands clear of it, whole. Where scrollbars overlay
        // (no gutter), a mouse still gets one, which a blur over it would
        // cover (Firefox): it stops short of its width there too. Touch
        // scrollbars only flash while scrolling, so it runs to the edge.
        "pointer-events-none absolute left-0 pointer-fine:right-[max(var(--scrollbar-size,0px),0.5rem)] hidden data-in:block",
        flush ? "right-0" : "right-[var(--scrollbar-size,0px)]",
        className,
      )}
      {...props}
    >
      {layers[edge].map((layer, index) => (
        <div
          key={layer}
          className={cx("absolute inset-0", corners, radii[index])}
          style={{ maskImage: layer }}
        />
      ))}
      <div
        className={cx("absolute inset-0 opacity-(--edge-in)", corners)}
        style={{ backgroundImage: washes[edge] }}
      />
    </div>
  );
}

/**
 * A header that floats over its content's scroll (`underHeader`), its blur
 * coming in as content passes under it. The header stays in the flow and
 * gives its height back below it, so before this runs (server-rendered) the
 * content stands exactly where it will. Put an `EdgeBlur` with `edge="top"`
 * in it, reaching `edgeReach` past its bottom.
 */
export function useFloatingHeader(
  header: RefObject<HTMLElement | null>,
  /** Which header the ref holds, if it swaps them; false for none. */
  layout: unknown = true,
) {
  useLayoutEffect(() => {
    const node = header.current;
    const frame = node?.parentElement;
    if (layout === false || !node || !frame) return;
    const blur = node.querySelector<HTMLElement>(":scope > [data-edge-blur]");
    const measure = () => setHeaderHeight(frame, `${node.offsetHeight}px`);
    // Instant (Lesemodus) draws no blurs: nothing to follow.
    const blurless = () => document.documentElement.hasAttribute("data-instant");
    const follow = (scroller: Element, scrolled = scroller.scrollTop) => {
      // Lesemodus: no blur; a hairline under the header (`data-scrolled`,
      // globals.css) once anything has passed under it.
      if (blurless()) {
        if (node.hasAttribute("data-scrolled") !== scrolled > 0) node.toggleAttribute("data-scrolled", scrolled > 0);
        return;
      }
      setEdgeIn(blur, scrolled / edgeReach);
      // At the top, nothing is under the header yet: no image to look for.
      if (scrolled > 0) setOverBlur(blur, scroller);
      else if (blur?.parentElement) setVariable(blur.parentElement, "--over-blur", "0");
    };
    // Scroll doesn't bubble, but it does pass ancestors on the way down.
    // Only the content's own scroller counts, not menus inside it.
    const onScroll = (event: Event) => {
      if (
        event.target instanceof HTMLElement &&
        event.target.hasAttribute("data-drawer-scroll")
      )
        follow(event.target);
    };
    // Read, then write: the panel just mounted, and each read after a
    // write lays the page out again, in the frame that shows it.
    const height = node.offsetHeight;
    const scroller = frame.querySelector("[data-drawer-scroll]");
    const scrolled = scroller?.scrollTop ?? 0;
    setHeaderHeight(frame, `${height}px`);
    if (scroller) {
      // Scrolled already (a scroll brought back): the images' places
      // follow the height just set, so look once the frame is drawn.
      if (scrolled > 0) requestAnimationFrame(() => follow(scroller));
      else follow(scroller, 0);
    }
    const resize = new ResizeObserver(measure);
    resize.observe(node);
    frame.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      resize.disconnect();
      frame.removeEventListener("scroll", onScroll, { capture: true });
      frame.style.removeProperty("--header-height");
      node.style.removeProperty("--over-blur");
      node.removeAttribute("data-scrolled");
    };
  }, [header, layout]);
}

/**
 * Sets a floating header's height on its frame, unless the frame's own
 * classes give it already (the explorer's sidebar does, for the server's
 * HTML): a custom property set on the frame restyles everything under it, a
 * hundred list rows as the page hydrates, even when the value is the same.
 */
function setHeaderHeight(frame: HTMLElement, value: string) {
  const name = "--header-height";
  if (!frame.style.getPropertyValue(name) && getComputedStyle(frame).getPropertyValue(name).trim() === value)
    return;
  setVariable(frame, name, value);
}

/**
 * A floating header's own classes: over the content after it (which it
 * makes room for with `underHeader`), its height given back below it, but
 * for a phone's `--sheet-lip`.
 */
export const floatingHeader =
  "relative z-20 isolate mb-[calc(var(--sheet-lip,0px)-var(--header-height))]";
