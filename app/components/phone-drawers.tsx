"use client";

/**
 * Phones' drawers: the explorer's own and each panel's (`PanelDrawer`).
 * Only phones draw them, so only phones load this, through drawer-part.tsx.
 */
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "../lib/cn";
import { useReading } from "./reading-mode";
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerVirtualKeyboardProvider,
  useEdgeFade,
  useHydrating,
  type DrawerMotion,
  type DrawerSnapPoint,
} from "./drawer";
import { EdgeBlur } from "./edge-blur";
import {
  DrawerGrip,
  drawerSheet,
  drawerSurface,
  gripStrip,
  gripTarget,
  PanelExpandContext,
  visibleBottomClasses,
} from "./panel";

export {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  DrawerVirtualKeyboardProvider,
  SheetLayer,
} from "./drawer";

/**
 * Below its full height, a drawer runs past the screen's bottom edge; a
 * blur along that edge says there is more of it.
 *
 * How much of it shows is worked out from where the drawer is, and run by
 * the drawer's own slide (`useEdgeFade`): it has no strength, time or curve
 * of its own to fall out of step by. Whole while the drawer stands at its
 * middle height, it slides out below the edge as the drawer fills the
 * screen, and is squeezed under the drawer's head (`head`) as it folds.
 *
 * `held`: it stands in the drawer's viewport, its bottom on the card's edge,
 * and the popup moves under it (`screenEdge` on DrawerContent).
 *
 * Otherwise it sits on the popup, under what stands over the popup's
 * content (an editor's dock), held to the screen's edge against the
 * drawer's offset and drag. The drawer's variables don't inherit, so the
 * popup copies them into one this takes by `inherit`: passed down to all the
 * popup holds, each frame of a drag restyled it all.
 */
export function ScrollFade({
  shown,
  held = false,
  head,
}: {
  /** The drawer rests where it shows: at its middle height. */
  shown: boolean;
  /** Fixed to the screen in the drawer's viewport (see above). */
  held?: boolean;
  /** A selector for the drawer's head, which it stays clear of. */
  head: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEdgeFade(ref, { head, held });
  // As the server draws it; then `useEdgeFade` says, and a render doesn't.
  const [drawn] = useState(shown);
  return (
    // Moved by the drawer's place; the blur in it, by the sheet's shape
    // (sheet-shape.ts), as it widens and its edge comes up off the screen's.
    <div
      ref={ref}
      data-scroll-fade={shown ? "" : undefined}
      className={cx(
        "pointer-events-none absolute inset-x-0 h-16 origin-bottom",
        held
          ? "bottom-0 z-[801]"
          : "z-10 [--sheet-bottom:inherit] bottom-(--sheet-bottom) [--drawer-visible-bottom:inherit] translate-y-[calc(-1*var(--drawer-visible-bottom))]",
        !drawn && "invisible",
      )}
    >
      <EdgeBlur edge="bottom" shown className="inset-y-0 [--edge-in:1]" />
    </div>
  );
}

// Panels sit a little lower than the explorer, so it shows behind them.
const panelDrawerHeight =
  "[--drawer-content-max-height:calc(100dvh_-_22px_-_env(safe-area-inset-top))]!";

// Lesemodus: a page under the search's bar (which stays), flat, not a sheet.
const readingDrawer =
  "rounded-t-none! [--drawer-content-max-height:calc(100dvh_-_60px_-_env(safe-area-inset-top))]!";

/** A panel drawer's content. */
const panelDrawerInnerClasses =
  "flex min-h-0 flex-1 flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]";

const gripBar = (
  <div
    aria-hidden="true"
    className={cx(
      gripStrip,
      // A project led by its photo: the grip is drawn white on the photo
      // until the bar's blur comes in over it.
      "group-data-photo-led/drawer-popup:[&>span>span]:transition-[background-color,box-shadow] group-data-photo-led/drawer-popup:[&>span>span]:duration-240 group-data-photo-led/drawer-popup:[&>span>span]:ease-out-soft",
      "group-data-over-photo/drawer-popup:[&>span>span]:bg-white/85 group-data-over-photo/drawer-popup:[&>span>span]:shadow-[0_0_3px_rgb(0_0_0/0.3)]",
    )}
  >
    <span className={gripTarget}>
      <DrawerGrip />
    </span>
  </div>
);

// Each panel drawer stacks above the one before it.
const stackLayers = ["z-[51]", "z-[52]", "z-[53]", "z-[54]", "z-[55]", "z-[56]"];

/** Phones: a panel's drawer. It keeps its content while it slides away. */
export function PanelDrawer({
  name,
  title,
  open,
  active,
  index,
  onDismiss,
  onOpened,
  onClosed,
  onEnter,
  snap,
  photoLed = false,
  edge,
  onMotion,
  children,
}: {
  name: string;
  /** For screen readers; the panel shows its own heading. */
  title: string;
  open: boolean;
  /** On top of the stack; those under it are inert. */
  active: boolean;
  /** Its place in the stack, from the bottom. */
  index: number;
  /** Swiped down. */
  onDismiss: () => void;
  onOpened?: () => void;
  onClosed: () => void;
  /**
   * The render it is let go to slide up in, or stands in place in. The
   * drawer starts the slide a frame on, about as long as another drawer
   * takes to start moving when told to in it.
   */
  onEnter?: () => void;
  /**
   * Heights it rests at, as on the explorer's drawer; without them it opens
   * at full height. Below the full height, a swipe on the content moves the
   * drawer instead of scrolling it, unless the content is scrolled already.
   */
  snap?: {
    points: DrawerSnapPoint[];
    point: DrawerSnapPoint;
    onChange: (point: DrawerSnapPoint) => void;
    /**
     * Folded down to its header, out of the map's way: no fade along the
     * bottom, and a tap on it (not on a control) unfolds it a step.
     */
    folded?: boolean;
    /** All it holds shows at its highest: nothing runs past the edge to fade. */
    whole?: boolean;
  };
  /**
   * As it opens, a photo leads what it holds, up to its top edge; from there
   * what it holds says so itself (`markPhoto`).
   */
  photoLed?: boolean;
  /** Rides the drawer's top edge; see `DrawerContent`. */
  edge?: ReactNode;
  onMotion?: (motion: DrawerMotion) => void;
  children: ReactNode;
}) {
  const reading = !!useReading()?.reading;
  // Mounted open, a drawer stands in place. One opened after the page
  // has loaded mounts closed and opens on the next frame, so it slides up;
  // one the page was opened on, rendered by the server, stands in place.
  const opensInPlace = useHydrating();
  const [entered, setEntered] = useState(opensInPlace);
  // Come to rest after sliding in; a page opened on it starts there.
  const [settled, setSettled] = useState(opensInPlace);
  const popupRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (entered) return;
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, [entered]);
  const enter = useEffectEvent(() => onEnter?.());
  // The point a wheel or a tap unfolds it to: the next one up.
  const unfold = snap
    ? (snap.points[snap.points.indexOf(snap.point) + 1] ?? 1)
    : null;
  // Where a press on the folded drawer began, to tell a tap from a drag.
  const press = useRef<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    if (open && entered) enter();
  }, [open, entered]);
  return (
    <Drawer
      open={open && entered}
      snapPoints={snap?.points}
      snapPoint={snap?.point}
      onSnapPointChange={(point) => {
        // Below the lowest point it closes, through onOpenChange.
        if (point !== null) snap?.onChange(point);
      }}
      onOpenChange={(next, details) => {
        if (next) return;
        // Escape belongs to the panel on top (see `Panel`).
        if (details.reason === "escape-key") return details.cancel();
        onDismiss();
      }}
      onOpenChangeComplete={(next) => {
        setSettled(next);
        if (next) onOpened?.();
        else onClosed();
      }}
    >
      <DrawerVirtualKeyboardProvider>
        <DrawerContent
          ref={(node) => {
            popupRef.current =
              node?.closest<HTMLElement>("[data-slot=drawer-popup]") ?? node;
          }}
          data-panel-drawer={name}
          data-project-drawer={name === "project" ? "" : undefined}
          data-photo-led={photoLed ? "" : undefined}
          data-over-photo={photoLed ? "" : undefined}
          data-settled={(open && settled) || undefined}
          data-snap={
            snap?.folded ? "folded" : snap && snap.point !== 1 ? "partial" : undefined
          }
          floating={snap ? snap.point !== 1 : undefined}
          className={cx(
            "z-[800]",
            drawerSheet,
            reading ? readingDrawer : panelDrawerHeight,
            drawerSurface,
            snap && visibleBottomClasses,
            snap &&
              snap.point !== 1 &&
              "[&_[data-drawer-scroll]:not([data-scrolled])]:overflow-y-hidden",
          )}
          onWheel={(event) => {
            if (
              !snap ||
              snap.point === 1 ||
              event.ctrlKey ||
              event.deltaY <= 4 ||
              Math.abs(event.deltaX) > Math.abs(event.deltaY) ||
              (event.target instanceof Element &&
                event.target.closest("[popover], dialog"))
            )
              return;
            snap.onChange(unfold ?? 1);
          }}
          onPointerDown={(event) => {
            press.current = snap?.folded
              ? { x: event.clientX, y: event.clientY }
              : null;
          }}
          onClick={(event) => {
            const start = press.current;
            press.current = null;
            if (
              !snap?.folded ||
              !start ||
              Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10 ||
              (event.target instanceof Element &&
                event.target.closest(
                  "button, a, input, select, textarea, [role=button], [popover], dialog",
                ))
            )
              return;
            snap.onChange(unfold ?? 1);
          }}
          layer={stackLayers[Math.min(index, stackLayers.length - 1)]}
          contentClassName={cx(panelDrawerInnerClasses, "select-text")}
          handle={reading ? undefined : gripBar}
          edge={
            <>
              {edge}
              {snap && !snap.whole && (
                // A photo that leads a project is its head: never washed
                // over, as it folds or folded.
                <ScrollFade
                  shown={snap.point !== 1 && !snap.folded}
                  head="[data-project-header], [data-panel-header], [data-lead-gallery]"
                />
              )}
            </>
          }
          onMotion={onMotion}
        >
          <DrawerTitle>{title}</DrawerTitle>
          <div className="contents" inert={!active}>
            <PanelExpandContext
              value={snap && snap.point !== 1 ? () => snap.onChange(1) : null}
            >
              {children}
            </PanelExpandContext>
          </div>
        </DrawerContent>
      </DrawerVirtualKeyboardProvider>
    </Drawer>
  );
}
