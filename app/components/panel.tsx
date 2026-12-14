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
} from "react";
import { ArrowLeft, X } from "lucide-react";
import { cx } from "../lib/cn";
import { useReading } from "./reading-mode";
import { iconFrame, iconHover, panelTitle, panelTitleTop } from "../lib/ui";
import { SheetGrip } from "./action-sheet";
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerVirtualKeyboardProvider,
  useHydrating,
  type DrawerMotion,
  type DrawerSnapPoint,
} from "./drawer";
import {
  EdgeBlur,
  edgeReach,
  floatingHeader,
  sheetEdgeCorners,
  useFloatingHeader,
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

/**
 * A phone's drawer: `drawerSheet`, its surface (`drawerSurface`) and its
 * layer.
 */
const drawerSheet = [
  // Rendered into the sheet layer, they cast its shadow; see `SheetLayer`.
  "rounded-t-sheet border-border text-ink",
  "[--drawer-content-height:100dvh] [--drawer-bleed-background:var(--color-surface)]",
  "motion-reduce:transition-none motion-reduce:[&_*]:transition-none motion-reduce:[&_*]:animate-none",
].join(" ");
const drawerSurface = cx(
  "border-t bg-surface",
  // A project led by its photo: no border, and its scroll carries the
  // surface, so the photo runs to the very edge with no rim of the sheet
  // round its corners.
  "has-[[data-lead-gallery]]:border-t-0 has-[[data-lead-gallery]]:bg-transparent",
);
export const mobileDrawerClasses = cx("z-[800]", drawerSurface, drawerSheet);
// Panels sit a little lower than the explorer, so it shows behind them.
const panelDrawerHeight =
  "[--drawer-content-max-height:calc(100dvh_-_22px_-_env(safe-area-inset-top))]!";
// Lesemodus: a page under the search's bar (which stays), flat, not a sheet.
const readingDrawer =
  "rounded-t-none! [--drawer-content-max-height:calc(100dvh_-_60px_-_env(safe-area-inset-top))]!";
/** Holds a drawer's `ScrollFade` to the screen's bottom edge. */
export const visibleBottomClasses =
  "[--drawer-visible-bottom:calc(var(--drawer-initial-offset,var(--drawer-snap-point-offset))+var(--drawer-swipe-movement-y))]";
/** A panel drawer's content. */
const panelDrawerInnerClasses =
  "flex min-h-0 flex-1 flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]";

/** The same grip as every other sheet's. */
export const DrawerGrip = SheetGrip;

/**
 * The strip a sheet's grip is centred in. The content rises under all of
 * it, to the sheet's top edge, so what scrolls passes under the header's
 * blur right up to that edge; the header pads its title and buttons down
 * (`pt-2` more) so they stand as far below the edge as they are in from its
 * sides, the grip drawn over them. Only the grip's middle takes a press;
 * beside it, presses go to the header.
 */
export const gripStrip =
  "pointer-events-none relative z-30 -mb-5 flex h-5 w-full shrink-0 justify-center";
/** The part of `gripStrip` that takes a press or a drag. */
export const gripTarget =
  "pointer-events-auto flex h-full w-24 touch-none cursor-grab items-center justify-center active:cursor-grabbing";

const gripBar = (
  <div
    aria-hidden="true"
    className={cx(
      gripStrip,
      // A project led by its photo: the grip is drawn white on the photo
      // until the bar's blur comes in over it.
      "group-has-[[data-lead-gallery]]/drawer-popup:[&>span>span]:transition-[background-color,box-shadow] group-has-[[data-lead-gallery]]/drawer-popup:[&>span>span]:duration-240 group-has-[[data-lead-gallery]]/drawer-popup:[&>span>span]:ease-out-soft",
      "group-has-[[data-over-photo]]/drawer-popup:[&>span>span]:bg-white/85 group-has-[[data-over-photo]]/drawer-popup:[&>span>span]:shadow-[0_0_3px_rgb(0_0_0/0.3)]",
    )}
  >
    <span className={gripTarget}>
      <DrawerGrip />
    </span>
  </div>
);

/**
 * Below its full height, a drawer runs past the screen's bottom edge; a
 * blur along that edge says there is more of it.
 *
 * `held`: it stands in the drawer's viewport, fixed to the screen, and the
 * popup moves under it (`screenEdge` on DrawerContent). Only for a drawer
 * that never slides in or out, such as the list's, as it would stay behind
 * over the map.
 *
 * Otherwise it sits on the popup, held to the screen edge against the
 * drawer's offset and drag. Base UI's variables don't inherit, so the popup
 * copies them into one this takes by `inherit`: passed down to all the popup
 * holds, each frame of a drag restyled it all. The offset changes at once
 * while the popup eases to it, so the blur eases back by it in the popup's
 * own time and curve; should the two ever fall out of step, the blur shows
 * up the sheet, well clear of the edge.
 *
 * It comes and goes by its strength (`--edge-in`), not its opacity, under
 * which it would blur nothing.
 */
export function ScrollFade({
  shown,
  held = false,
}: {
  shown: boolean;
  /** No longer drawn: the sheet's own edge closes it. Kept for callers. */
  ruled?: boolean;
  /** Fixed to the screen in the drawer's viewport (see above). */
  held?: boolean;
}) {
  return (
    <EdgeBlur
      edge="bottom"
      shown
      data-scroll-fade={shown ? "" : undefined}
      className={cx(
        // Held, over its popup (`mobileDrawerClasses`), its sibling.
        held ? "bottom-0 z-[801] h-16" : "bottom-0 z-10 h-16",
        "ease-[cubic-bezier(0.22,1,0.36,1)] duration-450 motion-reduce:transition-none",
        held
          ? "transition-[--edge-in]"
          : [
              "[--drawer-visible-bottom:inherit] translate-y-[calc(-1*var(--drawer-visible-bottom))]",
              "transition-[--edge-in,translate] group-data-swiping/drawer-popup:transition-[--edge-in]",
            ],
        shown ? "[--edge-in:1]" : "[--edge-in:0]",
      )}
    />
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
  onDismiss,
  onOpened,
  onClosed,
  onEnter,
  snap,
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
  children: ReactNode;
}) {
  const reading = !!useReading()?.reading;
  // Mounted open, Base UI shows a drawer in place. One opened after the page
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
          }}
          data-panel-drawer={name}
          data-project-drawer={name === "project" ? "" : undefined}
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
          initialFocus={false}
          finalFocus={false}
          handle={reading ? undefined : gripBar}
          edge={
            <>
              {edge}
              {snap && <ScrollFade shown={snap.point !== 1 && !snap.folded} />}
            </>
          }
          onMotion={onMotion}
        >
          <DrawerTitle className="sr-only">{title}</DrawerTitle>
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

// Built from `iconButton`'s parts: `cx` doesn't merge, so a size or a
// radius given over `iconButton`'s own wouldn't reliably win.
const mobileTone = cx(
  iconFrame,
  iconHover,
  "rounded-lg pointer-coarse:active:bg-ink/[0.05] dark:pointer-coarse:active:bg-surface-muted/65",
);
const mobileControl = cx(mobileTone, "size-11");
/**
 * A phone header's buttons: drawn at 40px, which the title's line is set
 * by, and reaching 44px.
 */
const mobileHeaderControl = cx(
  mobileTone,
  "relative size-10 after:absolute after:-inset-0.5",
);
/** A desktop header's buttons. */
const desktopHeaderControl = cx(iconFrame, iconHover, "size-11 rounded-lg");
/** A panel header's buttons, for a header built apart from `PanelHeader` (a project's). */
export const headerControl = (mobile: boolean) =>
  mobile ? mobileHeaderControl : desktopHeaderControl;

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
 * like a project's header. Render it above the content's scroller
 * (`underHeader`): it floats over it, a blur coming in under it as the
 * content scrolls.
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
  // Lesemodus: a page, not a sheet over the map: closing it is going back,
  // an arrow before the title in place of the ✕ (a panel with a back of its
  // own keeps both).
  const backCloses = !!useReading()?.reading && !onBack;
  const control = mobile ? mobileHeaderControl : desktopHeaderControl;
  const header = useRef<HTMLElement>(null);
  useFloatingHeader(header);
  return (
    <header
      ref={header}
      className={cx(
        // Over the content's scroll (`underHeader`), which passes under its
        // blur; no surface or border of its own. On phones it rises under
        // the grip into the sheet's rounded corners (see `gripStrip`).
        floatingHeader,
        "flex shrink-0 items-start gap-2",
        mobile ? "px-4.5 pt-2 pb-1" : "pt-2.5 pr-3 pb-1 pl-6",
      )}
      data-panel-header=""
    >
      <EdgeBlur
        edge="top"
        className="top-0 -z-1"
        corners={mobile ? sheetEdgeCorners : undefined}
        style={{ bottom: -edgeReach }}
      />
      <div
        className={cx(
          "flex min-w-0 flex-1 items-center gap-2.5",
          mobile ? panelTitleTop.mobile : panelTitleTop.desktop,
        )}
      >
        {(onBack || backCloses) && (
          <button
            type="button"
            // In the title's row, centred on it (and on a mark before it),
            // its hit area reaching past the row; the arrow's glyph, not
            // its hit area, on the content's edge.
            className={cx(control, "-my-2 -mr-1", mobile ? "-ml-2.5" : "-ml-3")}
            onClick={onBack ?? onClose}
            aria-label="Tilbake"
            data-tooltip={mobile ? undefined : "Tilbake"}
            data-sidebar-close={backCloses ? "" : undefined}
          >
            <ArrowLeft size={20} />
          </button>
        )}
        {icon}
        <h1
          id={id}
          ref={headingRef}
          tabIndex={headingRef ? -1 : undefined}
          className={cx("m-0 min-w-0 truncate text-ink outline-none", panelTitle)}
        >
          {title}
        </h1>
      </div>
      {/* The close glyph stands as far in from the side as it is below the top. */}
      <div
        className={cx(
          "flex shrink-0 items-center",
          mobile ? "-mr-2.25" : "gap-0.5",
        )}
      >
        {actions && (
          <div className={cx("flex items-center", mobile ? "mr-1" : "mr-1.5")}>
            {actions}
          </div>
        )}
        {!backCloses && (
        <button
          type="button"
          className={control}
          onClick={onClose}
          aria-label={closeLabel}
          data-tooltip={mobile || closeUntipped ? undefined : closeLabel}
          data-sidebar-close=""
        >
          <X size={20} />
        </button>
        )}
      </div>
    </header>
  );
}

/** A button among a `PanelHeader`'s actions, sized like its controls. */
export function PanelHeaderButton({
  className,
  ...props
}: ComponentProps<"button">) {
  const frame = use(PanelFrameContext);
  return (
    <button
      type="button"
      className={cx(
        frame?.mobile ? mobileHeaderControl : desktopHeaderControl,
        className,
      )}
      {...props}
    />
  );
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
      <div className="mt-1 flex h-11 shrink-0 items-center px-1.5">
        {onBack && (
          <button
            type="button"
            className={mobileControl}
            onClick={onBack}
            aria-label="Tilbake"
          >
            <ArrowLeft size={20} />
          </button>
        )}
        <button
          type="button"
          className={cx(mobileControl, "ml-auto")}
          onClick={onClose}
          aria-label={closeLabel}
          data-sidebar-close=""
        >
          <X size={20} />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
