"use client";

/**
 * Phones' drawers: the explorer's own and each panel's (`PanelDrawer`).
 * Only phones draw them, so only phones load this, through drawer-part.tsx.
 */
import { memo, useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cx } from "../lib/cn";
import { underHeader } from "../lib/ui";
import { useReading } from "./reading-mode";
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerVirtualKeyboardProvider,
  useEdgeFade,
  useFoldAway,
  useHydrating,
  type DrawerMotion,
  type DrawerSnapPoint,
} from "./drawer";
import { EdgeBlur, edgeReach, floatingHeader, sheetEdgeCorners, useFloatingHeader } from "./edge-blur";
import {
  DrawerGrip,
  drawerSheet,
  drawerSurface,
  gripStrip,
  gripTarget,
  PanelExpandContext,
  PanelUnfoldContext,
  readingDrawer,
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
export { bringBack, putAwayUnder, showAgain, showsUnder } from "./sheets-under";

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
 * It sits on the popup, under what stands over the popup's
 * content (an editor's dock), held to the screen's edge against the
 * drawer's offset and drag. The drawer's variables don't inherit, so the
 * popup copies them into one this takes by `inherit`: passed down to all the
 * popup holds, each frame of a drag restyled it all.
 */
export function ScrollFade({
  shown,
  head,
}: {
  /** The drawer rests where it shows: at its middle height. */
  shown: boolean;
  /** A selector for the drawer's head, which it stays clear of. */
  head: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEdgeFade(ref, { head });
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
        "z-10 [--sheet-bottom:inherit] bottom-(--sheet-bottom) [--drawer-visible-bottom:inherit] translate-y-[calc(-1*var(--drawer-visible-bottom))]",
        !drawn && "invisible",
      )}
    >
      <EdgeBlur edge="bottom" shown className="inset-y-0 [--edge-in:1]" />
    </div>
  );
}

/**
 * Of the list's drawer, what shows as its rows have faded out over its dock,
 * as they are whole, and as its head (53px with the border) comes to the
 * dock's blur (which reaches 104px up the screen).
 */
const foldAway = { gone: 104, whole: 196, meet: 157 };

/** What the list's drawer holds, gone as it folds down to its dock (`useFoldAway`). */
export function FoldAway({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useFoldAway(ref, foldAway);
  return (
    // Its own layer always, not only while a slide moves it: dropped as the
    // sheet lands, the list's scroll changes hands in Safari, and a flick
    // still going stops dead.
    <div ref={ref} className="flex min-h-0 flex-1 flex-col will-change-transform" data-fold-away="">
      {children}
    </div>
  );
}

/**
 * The blur the list's dock stands on, over its rows, at every height but
 * folded: from the drawer's bottom edge, the card's or below the screen's
 * (its height by shape in globals.css), as far past the dock as a header's
 * past it.
 */
export function DockBlur() {
  return (
    <div data-dock-blur="" className="pointer-events-none absolute inset-x-0 bottom-0 z-[801]">
      <EdgeBlur edge="bottom" shown flush className="inset-y-0 [--edge-in:1]" />
      {/* Under the dock's field, nothing of a row shows. */}
      <div className="absolute inset-x-0 bottom-0 h-[38%] bg-linear-to-b from-transparent to-surface to-40%" />
    </div>
  );
}

// Panels sit a little lower than the explorer, so it shows behind them.
const panelDrawerHeight =
  "[--drawer-content-max-height:calc(100dvh_-_22px_-_env(safe-area-inset-top))]!";

/** A panel drawer's content. */
const panelDrawerInnerClasses =
  "flex min-h-0 flex-1 flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]";

const gripClasses = cx(
  gripStrip,
  // A project led by its photo: the grip is drawn white on the photo
  // until the bar's blur comes in over it.
  "group-data-photo-led/drawer-popup:[&>*>span]:transition-[background-color,box-shadow] group-data-photo-led/drawer-popup:[&>*>span]:duration-240 group-data-photo-led/drawer-popup:[&>*>span]:ease-out-soft",
  "group-data-over-photo/drawer-popup:[&>*>span]:bg-white/85 group-data-over-photo/drawer-popup:[&>*>span]:shadow-[0_0_3px_rgb(0_0_0/0.3)]",
);
/** The grip of a drawer with one height: only a drag takes it anywhere. */
const plainGrip = (
  <div aria-hidden="true" className={gripClasses}>
    <span className={gripTarget}>
      <DrawerGrip />
    </span>
  </div>
);

// Each panel drawer stacks above the one before it.
const stackLayers = ["z-[51]", "z-[52]", "z-[53]", "z-[54]", "z-[55]", "z-[56]"];

/** Within a drawer folded to its header: under it, so out of sight. */
const outOfSight = (element: Element) =>
  !element.closest("[data-project-header], [data-panel-header], [data-drawer-grip]");
/** Written in, by a phone's keyboard. */
const writtenIn = (element: Element) => element.matches("input, textarea, [contenteditable]");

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
  // One opened after the page has loaded slides up; one the page was opened
  // on, rendered by the server, stands in place.
  const opensInPlace = useHydrating();
  // Come to rest after sliding in; a page opened on it starts there.
  const [settled, setSettled] = useState(opensInPlace);
  const popupRef = useRef<HTMLElement | null>(null);
  const enter = useEffectEvent(() => onEnter?.());
  // The point a wheel or a tap unfolds it to: the next one up.
  const unfold = snap
    ? (snap.points[snap.points.indexOf(snap.point) + 1] ?? 1)
    : null;
  const folded = !!snap?.folded;
  // The same for as long as they do anything: what the panel holds reads
  // them, and a project's whole page drew again with each that was new.
  const rise = useRef<(to: "full" | "next") => void>(() => {});
  useLayoutEffect(() => {
    rise.current = (to) => snap?.onChange(to === "full" ? 1 : (unfold ?? 1));
  });
  const riseFully = useCallback(() => rise.current("full"), []);
  const riseAStep = useCallback(() => rise.current("next"), []);
  // Folded, what it holds under its header is out of sight: focus in there
  // comes up to the grip, and from a field in the header too, whose keyboard
  // would cover it.
  const grip = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const [popup, active] = [popupRef.current, document.activeElement];
    if (
      folded &&
      active &&
      active !== popup &&
      popup?.contains(active) &&
      (outOfSight(active) || writtenIn(active))
    )
      grip.current?.focus({ preventScroll: true });
  }, [folded]);
  // Where a press on the folded drawer began, to tell a tap from a drag.
  const press = useRef<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    if (open) enter();
  }, [open]);
  return (
    <Drawer
      open={open}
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
              !snap ||
              !folded ||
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
          enters={!opensInPlace}
          onFocus={(event) => {
            // Reached from the keyboard, what it holds comes into sight; to
            // write in, all of it, clear of a phone's keyboard. Not as it
            // comes in, when a panel takes focus itself.
            const { target, currentTarget } = event;
            if (!snap || !folded || target === currentTarget || !currentTarget.hasAttribute("data-settled"))
              return;
            const writes = writtenIn(target);
            if (writes || outOfSight(target)) snap.onChange(writes ? 1 : (unfold ?? 1));
          }}
          layer={stackLayers[Math.min(index, stackLayers.length - 1)]}
          contentClassName={cx(panelDrawerInnerClasses, "select-text")}
          handle={
            reading ? undefined : snap ? (
              // As the list's: a step up at a time, and from its highest
              // down to its lowest.
              <div className={gripClasses} inert={!active}>
                <button
                  ref={grip}
                  type="button"
                  className={cx(gripTarget, "group/handle p-0")}
                  aria-label={snap.point === snap.points.at(-1) ? "Vis mer av kartet" : "Utvid"}
                  data-drawer-grip=""
                  onClick={() =>
                    snap.onChange(snap.point === snap.points.at(-1) ? snap.points[0] : (unfold ?? 1))
                  }
                >
                  <DrawerGrip />
                </button>
              </div>
            ) : (
              plainGrip
            )
          }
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
          {/* Under another it's inert. Not as it leaves: that restyled all it
              holds, in the frame it sets off; a cover takes presses then. */}
          {!open && <div aria-hidden="true" className="absolute inset-0 z-50" />}
          <div className="contents" inert={!active && open} data-leaving={open ? undefined : ""}>
            <PanelExpandContext
              value={snap && snap.point !== 1 ? riseFully : null}
            >
              <PanelUnfoldContext
                value={snap && folded ? riseAStep : null}
              >
                {children}
              </PanelUnfoldContext>
            </PanelExpandContext>
          </div>
        </DrawerContent>
      </DrawerVirtualKeyboardProvider>
    </Drawer>
  );
}

/** The search's field, floating over what it finds, which passes under its blur. */
function SearchHead({ reading, children }: { reading: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useFloatingHeader(ref);
  return (
    <div
      ref={ref}
      // The field 18px down with the sheet's border, as the dock's in the folded list.
      className={cx(floatingHeader, "flex shrink-0 items-center pr-1 pl-4 pb-1", reading ? "pt-1.5" : "pt-[15px]")}
      role="search"
      data-search-head=""
    >
      <EdgeBlur edge="top" className="top-0 -z-1" corners={sheetEdgeCorners} style={{ bottom: -edgeReach }} />
      {children}
    </div>
  );
}

/** Keeps what it last showed `live`: closing, a drawer shows what it held. */
const Kept = memo(
  function Kept({ children }: { live: boolean; children: ReactNode }) {
    return children;
  },
  (_, next) => !next.live,
);

/** What of the search's sheet shows over the keyboard: its field and some four rows. */
const searchShows = 288;
/** An iPhone's keyboard with its bars, until this phone's own has been seen. */
const usualKeyboard = 336;
const keyboardKey = "planfri-keyboard";

/** The keyboard's height on this phone as last seen, for the sheet to rise to its place at once. */
function lastKeyboard() {
  try {
    return Number(localStorage.getItem(keyboardKey)) || usualKeyboard;
  } catch {
    return usualKeyboard;
  }
}

/**
 * The keyboard's height as the search opens, and once it is up, if it's
 * another. It holds as the keyboard goes down again, or changes its height
 * for a row of suggestions: the sheet stands still meanwhile.
 */
function useKeyboardHeight(open: boolean) {
  const [height, setHeight] = useState(usualKeyboard);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setHeight(lastKeyboard());
  }
  useEffect(() => {
    const view = window.visualViewport;
    if (!open || !view) return;
    let timer = 0;
    // Once it stands still: some browsers tell of it as it rises.
    const look = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const covered = Math.round(window.innerHeight - view.height - Math.max(0, view.offsetTop));
        // Less is the browser's bars; zoomed in, it can't be told.
        if (view.scale !== 1 || covered < 120) return;
        view.removeEventListener("resize", look);
        setHeight(covered);
        try {
          localStorage.setItem(keyboardKey, String(covered));
        } catch {}
      }, 80);
    };
    view.addEventListener("resize", look);
    look();
    return () => {
      window.clearTimeout(timer);
      view.removeEventListener("resize", look);
    };
  }, [open]);
  return height;
}

/**
 * Phones: the search, a sheet of its own over the list's. It rises from the
 * dock: as it sets off, its field lies exactly where the dock's does (74px
 * show, as of the folded list; both 16px in from the screen's sides and the
 * field 56px up from its foot), so the field pressed is the one that lifts
 * off. It rises only as far as its field and some rows show over the
 * keyboard, the map in sight above it, where a tap closes it. Closed, or
 * swiped down, it goes off the screen as the other sheets do, the dock there
 * as it passes.
 */
export function SearchDrawer({
  open,
  field,
  onClose,
  children,
}: {
  open: boolean;
  /** The field and what stands beside it. */
  field: ReactNode;
  onClose: () => void;
  /** What it finds. */
  children: ReactNode;
}) {
  const reading = !!useReading()?.reading;
  // At rest at its top. Until then its field hides the caret, which iOS draws
  // over the page itself, off the field while that moves (`sheetCaret`).
  const [settled, setSettled] = useState(false);
  const keyboard = useKeyboardHeight(open);
  return (
    <Drawer
      open={open}
      onOpenChangeComplete={setSettled}
      onOpenChange={(next, details) => {
        if (next) return;
        // Escape is the search's own: it empties the field first.
        if (details.reason === "escape-key") return details.cancel();
        onClose();
      }}
    >
      {/* The map and the list over it: a tap there closes the search, and does nothing else. */}
      {open && !reading && (
        <div
          aria-hidden="true"
          className="pointer-events-auto fixed inset-0 z-50 touch-none"
          data-search-outside=""
          onClick={onClose}
        />
      )}
      <DrawerVirtualKeyboardProvider>
        <DrawerContent
          data-search-drawer=""
          style={
            reading
              ? undefined
              : ({ "--drawer-content-height": `${keyboard + searchShows}px` } as CSSProperties)
          }
          data-settled={(open && settled) || undefined}
          className={cx(
            "z-[800]",
            drawerSheet,
            drawerSurface,
            reading
              ? // Over the dock too, which has nothing to do meanwhile.
                "rounded-t-none! border-t-0! [--drawer-content-max-height:calc(100dvh_-_env(safe-area-inset-top))]!"
              : cx(
                  panelDrawerHeight,
                  // Up from the dock; down off the screen, as any sheet, the
                  // dock standing where it was under it, a tap there its own.
                  "data-starting-style:[--closed-transform:translate3d(0,calc(100%_-_74px),0)]! data-ending-style:pointer-events-none!",
                ),
          )}
          // Over the list's; panels opened from it come over it. In
          // Lesemodus the search is over whatever is open.
          layer={reading ? "z-[58]" : "z-50"}
          contentClassName={cx(panelDrawerInnerClasses, "select-text")}
          handle={reading ? undefined : plainGrip}
        >
          <DrawerTitle>Søk</DrawerTitle>
          <Kept live={open}>
            <SearchHead reading={reading}>{field}</SearchHead>
            <div
              // Clear of the keyboard, which lies over its foot.
              className={cx("min-h-0 flex-1 overflow-y-auto overscroll-contain", underHeader, "pb-(--drawer-keyboard-inset,0px)")}
              data-drawer-scroll=""
            >
              {children}
            </div>
          </Kept>
        </DrawerContent>
      </DrawerVirtualKeyboardProvider>
    </Drawer>
  );
}
