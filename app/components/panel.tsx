"use client";

import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type Ref,
  Children,
  isValidElement,
} from "react";
import { ArrowLeftIcon, CloseIcon } from "./icons";
import { cn } from "../lib/cn";
import { sheetMotion } from "../lib/media";
import {
  headerBar,
  headerCell,
  headerGroupCell,
  headerTitleCell,
  panelTitle,
} from "../lib/ui";
import { SheetGrip } from "./action-sheet";
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerVirtualKeyboardProvider,
  sheetShadowClasses,
  type DrawerMotion,
  type DrawerSnapPoint,
} from "./drawer";
import {
  EdgeBlur,
} from "./edge-blur";
import {
  SidebarPanel,
  usePanelEscape,
} from "./sidebar-panel";

/**
 * Panels are pages over the explorer: a project, a profile, Lagret, Forslag.
 * Their content is written once. On desktop each is a layer in the sidebar
 * stack (`SidebarPanel`); on phones each is a drawer of its own, stacked
 * over the explorer's drawer, which stays where it was (`PanelDrawer`).
 */

export const mobileDrawerClasses = [
  // Rendered into the sheet layer, they stand on its ring of paper; see
  // `SheetLayer`.
  "z-[800] rounded-t-sheet border-t border-ink bg-surface text-ink",
  // A sheet of paper laid across the map, edge to edge at every height:
  // framed in ink along its top alone (see `floatingGap` in drawer.tsx).
  "[--drawer-content-height:100dvh] [--drawer-bleed-background:var(--color-surface)]",
  // The sheet glides; what it holds stays still, but for the sheets it
  // opens (see `sheet-motion`). Under reduced motion, nothing moves.
  "sheet-still:transition-none sheet-still:[&_*]:transition-none sheet-still:[&_*]:animate-none",
].join(" ");
// Panels sit a little lower than the explorer, so it shows behind them.
export const panelDrawerClasses = cn(
  mobileDrawerClasses,
  "[--drawer-content-max-height:calc(100dvh_-_22px_-_env(safe-area-inset-top))]!",
);
/**
 * A drawer whose content frames its own parts (a project's header tiles
 * and its sheet, `mobileSheet`): the popup is bare, the map showing
 * between them. Its ring of paper is theirs. At full height there's no map
 * left to see: paper fills behind the tiles, the gap under them and the
 * strip above them, so they read as a header on the page, not torn edges.
 * Dragged, it is bare again, so the map shows as it comes down.
 */
export const detachedDrawerClasses = cn(
  "border-t-0 border-x-0 bg-transparent shadow-none! data-[swipe-direction=down]:border-t-0",
  "not-data-snap:not-data-swiping:bg-surface",
  "not-data-snap:not-data-swiping:before:absolute not-data-snap:not-data-swiping:before:inset-x-0 not-data-snap:not-data-swiping:before:bottom-full not-data-snap:not-data-swiping:before:h-[calc(22px+env(safe-area-inset-top))] not-data-snap:not-data-swiping:before:bg-surface not-data-snap:not-data-swiping:before:content-['']",
);
/** Holds a drawer's `ScrollFade` to the screen's bottom edge. */
export const visibleBottomClasses =
  "[--drawer-visible-bottom:calc(var(--drawer-snap-point-offset)+var(--drawer-swipe-movement-y))]";
export const panelDrawerInnerClasses =
  "flex min-h-0 flex-1 flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]";

/** The same grip as every other sheet's. */
export const DrawerGrip = SheetGrip;

/**
 * The strip a sheet's grip hangs in, from its top edge. It takes no room:
 * a panel's header stands below it (`headerBar`), the explorer's header
 * runs under it, the grip between the mark and the header's cells. Only
 * the grip's middle takes a press; beside it, presses go to the header.
 */
export const gripStrip =
  "pointer-events-none relative z-30 -mb-5 flex h-5 w-full shrink-0 justify-center";
/** The part of `gripStrip` that takes a press or a drag. */
export const gripTarget =
  "pointer-events-auto flex h-full w-24 touch-none cursor-grab items-start justify-center active:cursor-grabbing";

const gripBar = (
  <div aria-hidden="true" className={gripStrip}>
    <span className={gripTarget}>
      <DrawerGrip />
    </span>
  </div>
);

/**
 * Below its full height, a drawer runs past the screen's bottom edge; a
 * break line along that edge says there is more of it. Floating, it is
 * the sheet's frame along its bottom, on the edge its clip cuts; folded to
 * its header (`ruled`), a plain rule closes the frame instead. It sits on
 * the popup, held to the screen edge against the drawer's offset and drag.
 * Base UI's variables don't inherit, so the popup copies them into one this
 * takes by `inherit`: passed down to all the popup holds, each frame of a
 * drag restyled it all.
 */
export function ScrollFade({
  shown,
  ruled = false,
}: {
  shown: boolean;
  /** Not shown, still closes a floating sheet's frame with a rule. */
  ruled?: boolean;
}) {
  // Its line the last row of the sheet the clip leaves: the line is
  // centred in its 12px strip, 6px down.
  const place = cn(
    "[--sheet-gap:inherit] bottom-[calc(var(--sheet-gap,0px)-5px)]",
    "[--drawer-visible-bottom:inherit] translate-y-[calc(-1*var(--drawer-visible-bottom))]",
  );
  return (
    <>
      <EdgeBlur
        edge="bottom"
        cut
        shown
        data-scroll-fade={shown ? "" : undefined}
        className={cn(place, "z-10 h-3", shown ? "[--edge-in:1]" : "[--edge-in:0]")}
      />
      {ruled && !shown && (
        // Empty, so nothing for assistive tech to skip (as `EdgeBlur`).
        <span
          data-sheet-rule=""
          className={cn(place, "pointer-events-none absolute inset-x-0 z-10 h-3")}
        >
          <span className="absolute inset-x-0 top-1/2 h-px bg-ink" />
        </span>
      )}
    </>
  );
}

/**
 * What panels cover: inert under them. Setting `inert` restyles all it
 * holds, so it waits until a covering panel has drawn its first frame and
 * started to slide; it lifts at once, so focus can return as one closes.
 * `aria-hidden` waits with it: set earlier, it would hide the card that
 * opened the panel while that card still has focus.
 */
export function CoveredLayer({
  covered,
  "aria-hidden": hidden,
  ...props
}: ComponentProps<"div"> & { covered: boolean }) {
  const [inert, setInert] = useState(covered);
  if (inert && !covered) setInert(false);
  useEffect(() => {
    if (!covered || inert) return;
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => setInert(true));
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [covered, inert]);
  return (
    <div {...props} inert={inert} aria-hidden={(inert && hidden) || undefined} />
  );
}

// Each panel drawer stacks above the one before it.
/**
 * Takes the panel's drawer to its full height when it rests lower, so
 * content that grows on request, like a project's "Les mer", has room.
 */
const PanelExpandContext = createContext<(() => void) | null>(null);

export function usePanelExpand() {
  return use(PanelExpandContext);
}

const stackLayers = ["z-[51]", "z-[52]", "z-[53]", "z-[54]", "z-[55]", "z-[56]"];

/** Phones: a panel's drawer. It keeps its content while it slides away. */
export function PanelDrawer({
  name,
  title,
  open,
  active,
  index,
  ready,
  onReady,
  onDismiss,
  onOpened,
  onClosed,
  onEnter,
  snap,
  edge,
  onMotion,
  detached = false,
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
  /** Whether the content renders; until then a static copy stands in. */
  ready: boolean;
  onReady: () => void;
  /** Swiped down. */
  onDismiss: () => void;
  onOpened?: () => void;
  onClosed: () => void;
  /**
   * The render it is let go to slide up in, or stands in place in. Base UI
   * starts the slide a few frames on, about as long as another drawer takes
   * to start moving when told to in it.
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
  };
  /** Rides the drawer's top edge; see `DrawerContent`. */
  edge?: ReactNode;
  onMotion?: (motion: DrawerMotion) => void;
  /**
   * Its content frames its own parts apart (see `detachedDrawerClasses`).
   * Once it has slid in, the drawers under it hide (see globals.css), so
   * the map shows between its parts and above it as it's dragged; they
   * show again as it leaves.
   */
  detached?: boolean;
  children: ReactNode;
}) {
  // Mounted open, Base UI shows a drawer in place. One opened after the page
  // has loaded mounts closed and opens on the next frame, so it slides up;
  // one the page was opened on stands where its static copy was.
  const [entered, setEntered] = useState(!ready);
  // Come to rest after sliding in; a page opened on it starts there.
  const [settled, setSettled] = useState(!ready);
  const popupRef = useRef<HTMLElement | null>(null);
  // Detached, it hid the sheets under it (see globals.css). As it leaves
  // they come back, rising quickly into place rather than there at once.
  const hidUnder = useRef(false);
  useLayoutEffect(() => {
    const hiding = detached && open && settled;
    if (hiding) {
      hidUnder.current = true;
      return;
    }
    if (open || !hidUnder.current) return;
    hidUnder.current = false;
    if (!sheetMotion()) return;
    let portal = popupRef.current?.closest("[data-slot=drawer-portal]")
      ?.previousElementSibling;
    for (; portal; portal = portal.previousElementSibling) {
      const under = portal.querySelector<HTMLElement>("[data-slot=drawer-popup]");
      // `translate` and opacity, apart from the transform Base UI moves it by.
      under?.animate(
        [
          { translate: "0 48px", opacity: 0 },
          { translate: "0 0", opacity: 1 },
        ],
        { duration: 280, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
    }
  }, [detached, open, settled]);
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
      modal={false}
      disablePointerDismissal
      snapPoints={snap?.points}
      snapToSequentialPoints={snap ? true : undefined}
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
            if (node) onReady();
          }}
          data-panel-drawer={name}
          data-project-drawer={name === "project" ? "" : undefined}
          data-detached={detached || undefined}
          data-settled={(open && settled) || undefined}
          data-snap={
            snap?.folded ? "folded" : snap && snap.point !== 1 ? "partial" : undefined
          }
          floating={snap ? snap.point !== 1 : undefined}
          className={cn(
            panelDrawerClasses,
            detached && detachedDrawerClasses,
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
          viewportClassName={stackLayers[Math.min(index, stackLayers.length - 1)]}
          // Detached, its parts' rings of paper stand past its edges.
          contentClassName={cn(panelDrawerInnerClasses, detached && "overflow-visible")}
          initialFocus={false}
          finalFocus={false}
          handle={gripBar}
          edge={
            <>
              {edge}
              {snap && (
                <ScrollFade
                  shown={snap.point !== 1 && !snap.folded}
                  // Folded, a detached drawer shows its tiles alone, framed
                  // all round already.
                  ruled={snap.point !== 1 && !(detached && snap.folded)}
                />
              )}
            </>
          }
          onMotion={onMotion}
        >
          <DrawerTitle className="sr-only">{title}</DrawerTitle>
          {ready && (
            <div className="contents" inert={!active}>
              <PanelExpandContext
                value={
                  snap && snap.point !== 1 ? () => snap.onChange(1) : null
                }
              >
                {children}
              </PanelExpandContext>
            </div>
          )}
        </DrawerContent>
      </DrawerVirtualKeyboardProvider>
    </Drawer>
  );
}

/**
 * Before the drawers mount in the browser, a static copy of the panel on
 * top stands where its drawer will be, so a page opened on a panel shows it
 * from the first paint.
 */
export function PanelShell({
  detached = false,
  children,
}: {
  detached?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        panelDrawerClasses,
        detached ? detachedDrawerClasses : sheetShadowClasses,
        "fixed inset-x-0 bottom-0 z-[900] flex h-[calc(100dvh-22px-env(safe-area-inset-top))] flex-col",
      )}
    >
      {gripBar}
      <div
        data-slot="drawer-content"
        className={cn(panelDrawerInnerClasses, detached && "overflow-visible")}
      >
        {children}
      </div>
    </div>
  );
}

export type PanelFrame = {
  mobile: boolean;
  onClose: () => void;
  onBack?: () => void;
  closeLabel: string;
  /** Leaves the close button without a tooltip, as a project's has none. */
  closeUntipped?: boolean;
};
export const PanelFrameContext = createContext<PanelFrame | null>(null);

/**
 * The header of a panel whose content names itself (Lagret, Forslag, a new
 * project): back, the title, and the panel's controls on one row, laid out
 * like a project's header. Render it above the content's scroller.
 */
export function PanelHeader({
  title,
  id,
  icon,
  actions,
  onBack: back,
  headingRef,
}: {
  title: ReactNode;
  /** Before the title, such as a profile's avatar. */
  icon?: ReactNode;
  /** The heading's id, for `aria-labelledby`. */
  id?: string;
  /** Before the panel's own controls, such as a sort menu. */
  actions?: ReactNode;
  /** Back within the panel, such as from editing; else the panel's own. */
  onBack?: () => void;
  /** The heading, focusable, for focus to land on when a view opens. */
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const frame = use(PanelFrameContext);
  if (!frame) throw new Error("PanelHeader must be used within a Panel.");
  const { mobile, onClose, closeLabel, closeUntipped } = frame;
  const onBack = back ?? frame.onBack;
  return (
    // A title block (`headerBar`): back, the title, then the panel's own
    // controls and close, each in a square cell.
    <header className={headerBar} data-panel-header="">
      {onBack && (
        <button
          type="button"
          className={headerCell}
          onClick={onBack}
          aria-label="Tilbake"
          data-tooltip={mobile ? undefined : "Tilbake"}
        >
          <ArrowLeftIcon size={20} />
        </button>
      )}
      <div className={headerTitleCell}>
        {icon}
        <h1
          id={id}
          ref={headingRef}
          tabIndex={headingRef ? -1 : undefined}
          className={cn("m-0 min-w-0 truncate text-ink outline-none", panelTitle)}
        >
          {title}
        </h1>
      </div>
      {/* Its own buttons are cells (`PanelHeaderButton`); anything else,
          such as a sort menu, gets a cell around it. */}
      {actions && (
        <div className="flex shrink-0 items-stretch">
          {Children.map(actions, (action) =>
            isValidElement(action) && action.type === PanelHeaderButton ? (
              action
            ) : (
              <div className={headerGroupCell}>{action}</div>
            ),
          )}
        </div>
      )}
      <button
        type="button"
        className={headerCell}
        onClick={onClose}
        aria-label={closeLabel}
        data-tooltip={mobile || closeUntipped ? undefined : closeLabel}
        data-sidebar-close=""
      >
        <CloseIcon size={20} />
      </button>
    </header>
  );
}

/** A button among a `PanelHeader`'s actions: a cell of the bar's own. */
export function PanelHeaderButton({
  className,
  ...props
}: ComponentProps<"button">) {
  return <button type="button" className={cn(headerCell, className)} {...props} />;
}

/**
 * A panel's frame: back and close over its scrolling content. Escape
 * closes the panel on top.
 */
export function Panel({
  mobile,
  name,
  active,
  onClose,
  onBack,
  closeLabel = "Lukk",
  titled = false,
  children,
}: {
  mobile: boolean;
  /** Names the panel for tests and styling (`data-sidebar-panel`). */
  name: string;
  /** The top of the stack: the one Escape acts on. */
  active: boolean;
  onClose: () => void;
  /** Back to the panel this one was opened from. */
  onBack?: () => void;
  closeLabel?: string;
  /**
   * The content renders a `PanelHeader`, which carries the controls beside
   * its title, instead of a bar of controls above it.
   */
  titled?: boolean;
  children: ReactNode;
}) {
  usePanelEscape(active, onClose);
  const frame: PanelFrame = {
    mobile,
    onClose,
    onBack,
    closeLabel,
  };
  if (titled) {
    const content = (
      <PanelFrameContext value={frame}>
        <div
          className="flex min-h-0 flex-1 flex-col"
          data-panel-body=""
        >
          {children}
        </div>
      </PanelFrameContext>
    );
    if (!mobile)
      return (
        <SidebarPanel
          name={name}
          onClose={onClose}
          bar={false}
        >
          {content}
        </SidebarPanel>
      );
    return (
      <div
        className="flex h-full min-h-0 flex-1 flex-col"
        data-sidebar-panel={name}
      >
        {content}
      </div>
    );
  }
  if (!mobile)
    return (
      <SidebarPanel
        name={name}
        onClose={onClose}
        onBack={onBack}
        closeLabel={closeLabel}
      >
        {children}
      </SidebarPanel>
    );
  return (
    <div
      className="flex h-full min-h-0 flex-1 flex-col"
      data-sidebar-panel={name}
    >
      {/* A title block with no title: back and close in their cells. */}
      <div className={headerBar}>
        {onBack && (
          <button
            type="button"
            className={headerCell}
            onClick={onBack}
            aria-label="Tilbake"
          >
            <ArrowLeftIcon size={20} />
          </button>
        )}
        <span className="flex-1" />
        <button
          type="button"
          className={headerCell}
          onClick={onClose}
          aria-label={closeLabel}
          data-sidebar-close=""
        >
          <CloseIcon size={20} />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
