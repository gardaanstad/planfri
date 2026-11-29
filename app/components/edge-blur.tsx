"use client";

import { useLayoutEffect, type ComponentProps, type RefObject } from "react";
import { cn } from "../lib/cn";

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
// lighter one, all gone by the far end.
const layers = {
  top: [
    "backdrop-blur-[calc(1px*var(--edge-in))] [mask-image:linear-gradient(to_bottom,#000_70%,transparent)]",
    "backdrop-blur-[calc(2px*var(--edge-in))] [mask-image:linear-gradient(to_bottom,#000_50%,transparent_85%)]",
    "backdrop-blur-[calc(4px*var(--edge-in))] [mask-image:linear-gradient(to_bottom,#000_30%,transparent_70%)]",
    "backdrop-blur-[calc(8px*var(--edge-in))] [mask-image:linear-gradient(to_bottom,#000_10%,transparent_55%)]",
  ],
  bottom: [
    "backdrop-blur-[calc(1px*var(--edge-in))] [mask-image:linear-gradient(to_top,#000_70%,transparent)]",
    "backdrop-blur-[calc(2px*var(--edge-in))] [mask-image:linear-gradient(to_top,#000_50%,transparent_85%)]",
    "backdrop-blur-[calc(4px*var(--edge-in))] [mask-image:linear-gradient(to_top,#000_30%,transparent_70%)]",
    "backdrop-blur-[calc(8px*var(--edge-in))] [mask-image:linear-gradient(to_top,#000_10%,transparent_55%)]",
  ],
};
// A wash of the surface (lightening, or darkening in the dark theme), thick
// behind a header's ink and fading out past it.
const washes = {
  top: "bg-linear-to-b from-surface/90 via-surface/75 via-55% to-surface/0",
  bottom: "bg-linear-to-t from-surface/90 via-surface/75 via-55% to-surface/0",
};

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
  element.style.setProperty("--edge-in", String(clamped));
  element.toggleAttribute("data-in", clamped > 0);
}

export function EdgeBlur({
  edge,
  shown,
  corners,
  className,
  ...props
}: ComponentProps<"div"> & {
  edge: "top" | "bottom";
  /** Drawn; otherwise `setEdgeIn` draws it. */
  shown?: boolean;
  /** Rounded corners, such as a sheet's (see above). */
  corners?: string;
}) {
  return (
    // Empty, so nothing for assistive tech to skip.
    <div
      data-edge-blur={edge}
      data-in={shown ? "" : undefined}
      className={cn(
        // Short of the scrollbar's gutter (`scrollbar-thin`), so the
        // scrollbar stands clear of it, whole; none where it overlays.
        "pointer-events-none absolute left-0 right-[var(--scrollbar-thin,0px)] hidden data-in:block",
        className,
      )}
      {...props}
    >
      {layers[edge].map((layer) => (
        <div key={layer} className={cn("absolute inset-0", corners, layer)} />
      ))}
      <div
        className={cn(
          "absolute inset-0 opacity-(--edge-in)",
          corners,
          washes[edge],
        )}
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
    const measure = () =>
      frame.style.setProperty("--header-height", `${node.offsetHeight}px`);
    const follow = (scroller: Element) =>
      setEdgeIn(blur, scroller.scrollTop / edgeReach);
    // Scroll doesn't bubble, but it does pass ancestors on the way down.
    // Only the content's own scroller counts, not menus inside it.
    const onScroll = (event: Event) => {
      if (
        event.target instanceof HTMLElement &&
        event.target.hasAttribute("data-drawer-scroll")
      )
        follow(event.target);
    };
    measure();
    const scroller = frame.querySelector("[data-drawer-scroll]");
    if (scroller) follow(scroller);
    const resize = new ResizeObserver(measure);
    resize.observe(node);
    frame.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      resize.disconnect();
      frame.removeEventListener("scroll", onScroll, { capture: true });
      frame.style.removeProperty("--header-height");
    };
  }, [header, layout]);
}

/**
 * A floating header's own classes: over the content after it (which it
 * makes room for with `underHeader`), its height given back below it.
 */
export const floatingHeader =
  "relative z-20 isolate mb-[calc(-1*var(--header-height))]";
