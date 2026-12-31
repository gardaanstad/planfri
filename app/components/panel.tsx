"use client";

import {
  createContext,
  use,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type Ref,
} from "react";
import { ArrowLeft, X } from "lucide-react";
import { cx } from "../lib/cn";
import { mapFlying, useMapFlight } from "../lib/map-flight";
import { useReading } from "./reading-mode";
import { iconFrame, iconHover, panelTitle, panelTitleTop, wrapTitle } from "../lib/ui";
import { SheetGrip } from "./sheet-grip";
import { useFoldedFace } from "./drawer-follow";
import {
  EdgeBlur,
  edgeReach,
  floatingHeader,
  sheetEdgeCorners,
  useFloatingHeader,
} from "./edge-blur";
import { usePanelEscape } from "./sidebar-panel";
import { useTitleFit } from "./use-title-fit";

/**
 * Panels are pages over the explorer: a project, a profile, Lagret, Forslag.
 * Their content is written once. On desktop each is a layer in the sidebar
 * stack; on phones each is a drawer of its own, stacked
 * over the explorer's drawer, which stays where it was (`PanelDrawer`, in
 * phone-drawers.tsx, which only phones load).
 */

/**
 * A phone's drawer: `drawerSheet`, its surface (`drawerSurface`) and its
 * layer.
 */
export const drawerSheet = [
  // Rendered into the sheet layer, they cast its shadow; see `SheetLayer`.
  "rounded-t-sheet border-border text-ink",
  "[--drawer-content-height:100dvh] [--drawer-bleed-background:var(--color-surface)]",
  "motion-reduce:transition-none motion-reduce:[&_*]:transition-none motion-reduce:[&_*]:animate-none",
].join(" ");
export const drawerSurface = cx(
  "border-t bg-surface",
  // A project led by its photo: no border, and its scroll carries the
  // surface, so the photo runs to the very edge with no rim of the sheet
  // round its corners. Behind the photo the sheet is dark rather than
  // clear, so a light rim can't show at its edges' half pixels; below the photo
  // (over 200px tall, 3:2 on the narrowest phone), the surface, past
  // the scroll's end and in the safe area under it.
  "data-photo-led:border-t-0 data-photo-led:bg-[linear-gradient(var(--color-scrim)_200px,var(--color-surface)_200px)]",
  // Folded, its title is over the photo, on the surface.
  "data-faced:bg-none!",
);
/**
 * What a project says of its photo to the sheet it is in (`element` anywhere
 * in it): `data-photo-led`, that the photo leads it, to its top edge, and
 * `data-over-photo`, that the photo is under its bar yet. Said on the sheet,
 * not asked with `:has()`: an element that asks what it has is restyled with
 * all it holds as anything in it takes focus or a press, each time.
 */
export function markPhoto(
  element: Element | null | undefined,
  name: "data-photo-led" | "data-over-photo",
  on: boolean,
) {
  const sheet = element?.closest("[data-slot=drawer-popup]");
  if (sheet && sheet.hasAttribute(name) !== on) sheet.toggleAttribute(name, on);
}
export const mobileDrawerClasses = cx("z-[800]", drawerSurface, drawerSheet);
// Lesemodus: a page over the dock (which stays, a bar along the screen's
// foot), flat, not a sheet: a hairline at its top, which a pull down parts it
// from the one under it by.
export const readingDrawer =
  "rounded-t-none! shadow-none! mb-[calc(56px+env(safe-area-inset-bottom))] [--drawer-content-max-height:calc(100dvh_-_56px_-_env(safe-area-inset-top)_-_env(safe-area-inset-bottom))]!";

/** Holds a drawer's `ScrollFade` (phone-drawers.tsx) to the screen's bottom edge. */
export const visibleBottomClasses =
  "[--drawer-visible-bottom:calc(var(--drawer-initial-offset,var(--drawer-snap-point-offset))+var(--drawer-swipe-movement-y))]";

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


/**
 * What panels cover: inert under them. Setting `inert` restyles all it
 * holds (the list: thousands of elements), so it waits until a covering
 * panel has drawn its first frame and started to slide, and until the map
 * has flown to what the panel shows; it lifts at once, so focus can return
 * as one closes. `aria-hidden` waits with it: set earlier, it would hide the
 * card that opened the panel while that card still has focus.
 */
export function CoveredLayer({
  covered,
  "aria-hidden": hidden,
  ...props
}: ComponentProps<"div"> & { covered: boolean }) {
  const [inert, setInert] = useState(covered);
  if (inert && !covered) setInert(false);
  const flying = useMapFlight();
  useEffect(() => {
    if (!covered || inert || flying) return;
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      // A flight may have begun in the meantime (the explorer frames a
      // project after the same frame).
      timer = window.setTimeout(() => mapFlying() || setInert(true));
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [covered, inert, flying]);
  return (
    <div {...props} inert={inert} aria-hidden={(inert && hidden) || undefined} />
  );
}

/**
 * Takes the panel's drawer to its full height when it rests lower, so
 * content that grows on request, like a project's "Les mer", has room.
 */
export const PanelExpandContext = createContext<(() => void) | null>(null);

export function usePanelExpand() {
  return use(PanelExpandContext);
}

/**
 * Unfolds the panel's drawer a step while it is folded to its header, for a
 * view of its own opened from there, like a project's Historikk.
 */
export const PanelUnfoldContext = createContext<(() => void) | null>(null);

export function usePanelUnfold() {
  return use(PanelUnfoldContext);
}


// Built from `iconButton`'s parts: `cx` doesn't merge, so a size or a
// radius given over `iconButton`'s own wouldn't reliably win.
const mobileTone = cx(
  iconFrame,
  iconHover,
  "rounded-lg pointer-coarse:active:bg-ink/[0.05] dark:pointer-coarse:active:bg-surface-muted/65",
);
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
  closeLabel: string;
  /** Leaves the close button without a tooltip, as a project's has none. */
  closeUntipped?: boolean;
};
export const PanelFrameContext = createContext<PanelFrame | null>(null);

/**
 * Phones: the sheet's own surface behind a header it is folded to, over
 * what has scrolled under it: a strip of a row, blurred, would be all that
 * showed of it. It comes in over the last of the way down (`useFoldedFace`).
 * In the header, before what it holds.
 */
export function FoldedSurface({ on = true }: { on?: boolean }) {
  const surface = useRef<HTMLDivElement>(null);
  useFoldedFace(surface, { on });
  return (
    on && (
      <div
        ref={surface}
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 -bottom-9 -z-1 hidden rounded-t-sheet bg-[linear-gradient(var(--color-surface)_calc(100%-24px),transparent)] opacity-0"
        data-folded-surface=""
      />
    )
  );
}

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
  onBack,
  headingRef,
  oneLine = false,
}: {
  title: string;
  /** Before the title, such as a profile's avatar. */
  icon?: ReactNode;
  /** The heading's id, for `aria-labelledby`. */
  id?: string;
  /** Before the panel's own controls, such as a sort menu. */
  actions?: ReactNode;
  /** Back within the panel, such as from editing. */
  onBack?: () => void;
  /** The heading, focusable, for focus to land on when a view opens. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** Never on more lines, for a sheet whose height is given. */
  oneLine?: boolean;
}) {
  const frame = use(PanelFrameContext);
  if (!frame) throw new Error("PanelHeader must be used within a Panel.");
  const { mobile, onClose, closeLabel, closeUntipped } = frame;
  // Lesemodus: a page, not a sheet over the map: closing it is going back,
  // an arrow before the title in place of the ✕ (a panel with a back of its
  // own keeps both).
  const backCloses = !!useReading()?.reading && !onBack;
  const control = mobile ? mobileHeaderControl : desktopHeaderControl;
  const header = useRef<HTMLElement>(null);
  useFloatingHeader(header);
  // Phones: one its line doesn't hold is set small, on up to three.
  const heading = useRef<HTMLHeadingElement>(null);
  useTitleFit(heading, mobile ? title : null);
  useImperativeHandle(headingRef, () => heading.current!);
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
      data-blur-header=""
    >
      <EdgeBlur
        edge="top"
        className="top-0 -z-1"
        corners={mobile ? sheetEdgeCorners : undefined}
        style={{ bottom: -edgeReach }}
      />
      <FoldedSurface on={mobile} />
      <div
        className={cx(
          "flex min-w-0 flex-1 items-center gap-2.5",
          // No lower than a title's line, a small one too.
          mobile && "min-h-8.5",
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
        {/* Centred on the title's line, as the buttons are, and no taller than it. */}
        {icon && <span className="-my-1 flex shrink-0">{icon}</span>}
        <h1
          id={id}
          ref={heading}
          tabIndex={headingRef ? -1 : undefined}
          className={cx(
            "m-0 min-w-0 truncate text-ink outline-none",
            panelTitle,
            mobile && "data-long:text-heading!",
            mobile && !oneLine && cx("data-long:line-clamp-3 data-long:pt-0.5 data-long:text-balance data-long:whitespace-normal", wrapTitle),
          )}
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
          <div className={cx("flex items-center", !mobile && "gap-0.5")}>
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
 * A panel's frame, on desktop a layer of the sidebar and on phones a
 * drawer's content. What's in it carries the controls in its header
 * (`PanelHeader`, or a project's own), over content that scrolls under it.
 * Escape closes the panel on top.
 */
export function Panel({
  mobile,
  name,
  active,
  onClose,
  closeLabel = "Lukk",
  children,
}: {
  mobile: boolean;
  /** Names the panel for tests and styling (`data-sidebar-panel`). */
  name: string;
  /** The top of the stack: the one Escape acts on. */
  active: boolean;
  onClose: () => void;
  closeLabel?: string;
  children: ReactNode;
}) {
  usePanelEscape(active, onClose);
  return (
    <div
      className={cx("flex h-full min-h-0 flex-col", mobile ? "flex-1" : "bg-surface")}
      data-sidebar-panel={name}
    >
      <PanelFrameContext value={{ mobile, onClose, closeLabel }}>
        <div className="flex min-h-0 flex-1 flex-col" data-panel-body="">
          {children}
        </div>
      </PanelFrameContext>
    </div>
  );
}
