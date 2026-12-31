"use client";

import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import {
  ArrowLeft,
  BookOpen,
  Bookmark,
  Check,
  Code,
  Ellipsis,
  History,
  Pencil,
  Share,
  Share2,
  Trash2,
  X,
} from "lucide-react";
import type { ListProject } from "../lib/data";
import { cx } from "../lib/cn";
import { whenSheetRests } from "../lib/sheet-rest";
import { clampRoom, keptButton, lockedCursor, panelTitle, panelTitleBottom, panelTitleTop, wrapTitle } from "../lib/ui";
import ActionSheet, { type SheetAction } from "./action-sheet";
import { readingLabel, useReading } from "./reading-mode";
import {
  EdgeBlur,
  edgeReach,
  floatingHeader,
  setEdgeIn,
  sheetEdgeCorners,
  useFloatingHeader,
} from "./edge-blur";
import { useFoldedFace } from "./drawer-follow";
import { OverflowMenu } from "./header-overflow";
import { FoldedSurface, headerControl, markPhoto } from "./panel";
import { useProjectEdit } from "./project-edit-context";

const EmbedCode = dynamic(() => import("./embed-code"));
// Only in edit mode (see project-post.tsx's ProjectFields).
const TitleField = dynamic(() => import("./project-fields").then((m) => m.TitleField));

export type ProjectActionsProps = {
  /** Enters edit mode; members suggest their changes. */
  onEdit?: () => void;
  suggest?: boolean;
  copied: boolean;
  saved: boolean;
  onSave: () => void;
  onShare: () => void;
  /**
   * Phones with a share sheet: the system's, to send the link on (Messages,
   * WhatsApp …); copying it stays beside it.
   */
  onSend?: () => void;
  /** Opens "Historikk", the project's changes. */
  onHistory?: () => void;
  /** Signed out: saving and suggesting ask to log in first. */
  guest?: boolean;
  /** Moderators: deletes the project, after asking. In edit mode's menu. */
  onDelete?: () => void;
  /** Edit mode: the menu holds only deleting, for moderators. */
  editing?: boolean;
  /** Shows the code to embed the project on another site. */
  onEmbed?: () => void;
  /** Lesemodus: the project across the window. The sidebar's foot has it too, while it shows. */
  onRead?: () => void;
};

type HeaderProps = {
  project: ListProject;
  actions: ProjectActionsProps;
  onClose: () => void;
  /** Phones: the actions gather in a sheet behind one button. */
  mobile?: boolean;
  /** The post's scroll, which the title under a lead photo docks from. */
  scrollRootRef?: RefObject<HTMLElement | null>;
  /**
   * Phones: the photos lead the post, its title under them. The actions
   * float over the photo, and the bar blurs in, with the title, once
   * that has scrolled under it.
   */
  photos?: boolean;
  /** Out of sight under a view of its own (Historikk), which no photo leads. */
  covered?: boolean;
};

/**
 * Phones, over the photo: each button on a soft disc that reads on any image
 * (`Disc`), the gallery's own arrows' look. The buttons stand where a
 * photo-less post's header has them, and never move or resize.
 */
const floatingButton = (solid: boolean) =>
  cx(
    "group/floating isolate transition-[color,background-color] duration-240 ease-out-soft",
    // A press darkens the disc rather than washing the square behind it.
    !solid && [
      "text-ink hover:bg-transparent",
      "pointer-coarse:active:bg-transparent dark:pointer-coarse:active:bg-transparent",
    ],
  );
/**
 * Its disc, in the button: it fades as the bar's blur comes in (`--bar-in`,
 * set by the scroll), and as the sheet folds (`useFoldedFace`).
 */
const Disc = ({ solid }: { solid: boolean }) => (
  <span
    aria-hidden="true"
    data-disc=""
    className={cx(
      // No backdrop blur: this close to the sheet's edge, Chrome's spills
      // past it as dark smudges while the sheet floats in its clip.
      "pointer-events-none absolute inset-0.5 -z-1 rounded-full bg-surface/92 shadow-control",
      "opacity-[calc(1-var(--bar-in,0))] scale-[calc(1-var(--bar-in,0)*0.1)]",
      !solid && "group-hover/floating:bg-surface pointer-coarse:group-active/floating:bg-surface-muted",
    )}
  />
);

/**
 * Phones: a project's title under its lead photo, at the top of its
 * scroll. It docks into the bar over the photo as it scrolls up (see
 * `ProjectPostHeader`).
 */
export function ProjectTitle({ project }: { project: ListProject }) {
  return (
    <>
      <h1
        id="project-card-title"
        tabIndex={-1}
        className={cx(
          "m-0 text-balance text-ink outline-none",
          wrapTitle,
          panelTitle,
          // As far above the meta row as the bar's title.
          "mb-3",
          // Docking into the bar over the photo: over the bar's backdrop,
          // letting presses through to its buttons.
          "data-dock:pointer-events-none data-dock:sticky data-dock:z-30",
          // Folded, the sheet's own title is over all it holds.
          "group-data-[snap=folded]/drawer-popup:z-0!",
        )}
      >
        {project.title}
      </h1>
    </>
  );
}

/**
 * The project's actions at `size`: save, suggest a change or edit, share,
 * embed and its history. Editing, only deleting the project, for
 * moderators.
 */
function projectActions(
  {
    onEdit,
    suggest = false,
    copied,
    saved,
    onSave,
    onShare,
    onSend,
    onHistory,
    guest = false,
    onDelete,
    editing = false,
    onEmbed,
    onRead,
  }: ProjectActionsProps,
  size: number,
): SheetAction[] {
  if (editing)
    return onDelete
      ? [
          {
            id: "delete",
            label: "Slett prosjekt",
            icon: <Trash2 size={size} />,
            danger: true,
            onSelect: onDelete,
          },
        ]
      : [];
  const actions: (SheetAction | false | undefined)[] = [
    {
      id: "save",
      label: saved ? "Fjern fra lagrede" : "Lagre",
      icon: <Bookmark size={size} fill={saved ? "currentColor" : "none"} />,
      onSelect: onSave,
      locked: guest,
      pressed: saved,
    },
    onEdit && {
      id: "edit",
      label: suggest ? "Foreslå endring" : "Rediger prosjekt",
      icon: <Pencil size={size} />,
      onSelect: onEdit,
      locked: guest && suggest,
    },
    onSend && {
      id: "send",
      label: "Del …",
      icon: <Share size={size} />,
      onSelect: onSend,
    },
    {
      id: "share",
      label: copied ? "Lenke kopiert" : "Kopier lenke",
      icon: copied ? <Check size={size} /> : <Share2 size={size} />,
      onSelect: onShare,
      // Its label says it's copied: the menu stays to show it.
      keepsOpen: true,
    },
    onRead && {
      id: "read",
      label: readingLabel(false),
      icon: <BookOpen size={size} />,
      onSelect: onRead,
    },
    onEmbed && {
      id: "embed",
      label: "Bygg inn",
      icon: <Code size={size} />,
      onSelect: onEmbed,
    },
    onHistory && {
      id: "history",
      label: "Historikk",
      icon: <History size={size} />,
      onSelect: onHistory,
    },
  ];
  return actions.filter((action): action is SheetAction => !!action);
}

/** What saving does, as its tooltip says it: more than its label. */
const saveTip = (saved: boolean) => (saved ? "Fjern fra lagrede" : "Lagre, og få varsel når noe endrer seg");

/** Its label, as wide saved as not, so the title beside it never wraps anew. */
function SaveLabel({ saved }: { saved: boolean }) {
  return (
    <span className="inline-grid narrow:hidden" aria-hidden="true">
      <span className="invisible col-start-1 row-start-1">Lagret</span>
      <span className="col-start-1 row-start-1">{saved ? "Lagret" : "Lagre"}</span>
    </span>
  );
}

/**
 * Desktop: saving by its name, as what brings one back, then the other
 * actions in a menu, beside the close button, so the title has the rest of
 * the bar to itself. Signed out, saving asks to log in, as the menu's rows do.
 */
function DesktopActions(props: ProjectActionsProps) {
  const actions = projectActions(props, 16);
  const save = actions.find((action) => action.id === "save");
  const label = props.saved ? "Fjern fra lagrede" : "Lagre";
  return (
    <>
      {save && (
        <button
          type="button"
          className={cx(keptButton, lockedCursor, "mr-1")}
          aria-label={label}
          aria-pressed={props.saved}
          data-locked={save.locked || undefined}
          data-tooltip={saveTip(props.saved)}
          data-project-save=""
          onClick={props.onSave}
        >
          <Bookmark size={16} fill={props.saved ? "currentColor" : "none"} />
          <SaveLabel saved={props.saved} />
        </button>
      )}
      {/* Saving has its cell: the menu holds the rest. */}
      {actions.some((action) => action.id !== "save") && (
        <OverflowMenu
          actions={actions.filter((action) => action.id !== "save")}
          className={headerControl(false)}
        />
      )}
    </>
  );
}

/** Phones: one button opening a sheet with every action, saving first. */
function MobileActions({
  buttonClassName,
  disc,
  ...props
}: ProjectActionsProps & { buttonClassName?: string; disc?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const actions = projectActions(props, 20);
  if (!actions.length) return null;
  return (
    <>
      <button
        type="button"
        className={cx(headerControl(true), buttonClassName)}
        aria-label="Handlinger"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-project-menu=""
        onClick={() => setOpen(true)}
      >
        {disc}
        <Ellipsis size={20} />
      </button>
      {open && (
        <ActionSheet
          label="Handlinger"
          actions={actions}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/**
 * Fits a title that runs past its clamp: `data-long` sets it a size down,
 * with a line more, which holds the longest there are; past that too, it is
 * `data-clamped`, its whole name on hover. Its room below (`clampRoom`'s, for a g's or a j's tail) would show the
 * top of the line after the clamp, an Å's ring, so it gives that room up.
 */
function useClamped(title: RefObject<HTMLElement | null>, text: string) {
  useLayoutEffect(() => {
    const element = title.current;
    if (!element) return;
    const cut = () => element.scrollHeight > element.clientHeight;
    const measure = () => {
      element.removeAttribute("data-clamped");
      element.removeAttribute("data-long");
      element.removeAttribute("data-tooltip");
      if (!cut()) return;
      element.setAttribute("data-long", "");
      if (!cut()) return;
      element.setAttribute("data-clamped", "");
      element.setAttribute("data-tooltip", text);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [title, text]);
}

/**
 * A project's header, as every panel's (`PanelHeader`): floating over the
 * scroll, which passes under its blur. The title, wrapping to three lines;
 * editing, the title is its field. Beside it its actions (saving and a
 * menu on desktop, a sheet's button on phones) and close. Opened from a
 * place's or a category's page, a line above the title leads back to it.
 *
 * Phones, with photos: the photo leads the post to the sheet's top edge,
 * the actions floating over it and the title under it (`ProjectTitle`),
 * which docks into the bar as it scrolls up, the bar's blur coming in as
 * the photo leaves.
 */
export default function ProjectPostHeader({
  project,
  actions: given,
  onClose,
  mobile = false,
  scrollRootRef,
  photos = false,
  covered = false,
}: HeaderProps) {
  // "Bygg inn": the code to embed the project elsewhere, over the page.
  const [embedding, setEmbedding] = useState(false);
  const embedCode =
    embedding &&
    createPortal(
      <EmbedCode project={project} mobile={mobile} onClose={() => setEmbedding(false)} />,
      document.body,
    );
  const edit = useProjectEdit();
  const readingMode = useReading();
  const actions = {
    ...given,
    onEmbed: () => setEmbedding(true),
    onRead: !mobile && readingMode && !readingMode.reading ? readingMode.toggle : undefined,
  };
  const editing = Boolean(edit);
  // Lesemodus: a page, not a sheet: closing it is going back, an arrow
  // before the title in place of the ✕.
  const backCloses = !!readingMode?.reading;
  const back = (className: string, disc?: ReactNode) => (
    <button
      type="button"
      data-project-close=""
      className={className}
      onClick={onClose}
      aria-label="Tilbake"
      data-tooltip={mobile ? undefined : "Tilbake"}
    >
      {disc}
      <ArrowLeft size={20} />
    </button>
  );
  // Edit mode has the title in the bar, its photos among the fields.
  const below = mobile && photos && !editing;
  const header = useRef<HTMLElement>(null);
  // Over the photo, the header is placed over the top of the scroll instead.
  useFloatingHeader(header, !below);
  const title = useRef<HTMLHeadingElement>(null);
  useClamped(title, edit || below ? "" : project.title);
  // Floating over the photo: whether it has scrolled from under the bar.
  const [scrolled, setSolid] = useState(false);
  // The sheet folded down to the bar: its title over the photo, which is
  // but a strip then.
  const face = useRef<HTMLDivElement>(null);
  const [faced, setFaced] = useState(false);
  useFoldedFace(face, { off: "[data-disc]", on: below, onFaced: setFaced });
  const solid = scrolled || faced;
  // The sheet's grip turns white over the photo.
  const overPhoto = below && !solid && !covered;
  useLayoutEffect(() => markPhoto(header.current, "data-over-photo", overPhoto), [overPhoto]);
  const barTitle = useRef<HTMLParagraphElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);

  // Over the photo, the title under it scrolls up into the bar and docks
  // there rather than vanishing under it and reappearing. Wrapped as the
  // bar's is, it is the title itself that moves: sticky at the bar's title's
  // place and drawn over the bar's backdrop, so the browser moves it with the
  // scroll, never a frame behind. Once it is there the bar's own takes over,
  // the two on the same spot. Wrapped differently (a long title the buttons
  // narrow), the two cross-fade over its way through the backdrop instead.
  // The same scroll brings in the backdrop (`--bar-in`) as the photo leaves.
  useEffect(() => {
    const root = scrollRootRef?.current;
    const bar = header.current;
    const docked = barTitle.current;
    const source = root?.querySelector<HTMLElement>("#project-card-title");
    const gallery = root?.querySelector("[data-lead-gallery]");
    if (!below || !root || !bar || !docked || !source || !gallery) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      // Every read, then every write: read between them, the page was laid
      // out again on each frame of a scroll.
      const box = bar.getBoundingClientRect();
      // From when the photo's bottom enters the backdrop to as far past the
      // bar's bottom.
      const photo = gallery.getBoundingClientRect().bottom;
      const fade = Math.min(1, Math.max(0, (box.bottom + edgeReach - photo) / (2 * edgeReach)));
      const inset = parseFloat(getComputedStyle(docked).paddingTop) || 0;
      // Where the bar's title's text rests.
      const rest = docked.offsetTop + inset;
      const text = source.getBoundingClientRect();
      const alike = Math.abs(text.height - (docked.clientHeight - inset)) < 2;
      const into = String(fade);
      if (bar.style.getPropertyValue("--bar-in") !== into) bar.style.setProperty("--bar-in", into);
      setEdgeIn(backdrop.current, fade);
      setSolid(photo <= box.bottom);
      if (alike) {
        source.dataset.dock = "";
        source.style.top = `${rest}px`;
        const docks = text.top <= box.top + rest + 0.5;
        docked.style.opacity = "1";
        docked.style.visibility = docks ? "visible" : "hidden";
        source.style.opacity = docks ? "0" : "";
      } else {
        delete source.dataset.dock;
        source.style.top = "";
        const span = box.bottom + edgeReach - (box.top + rest);
        const offset = Math.max(0, text.top - (box.top + rest));
        const progress = Math.min(1, Math.max(0, 1 - offset / span));
        docked.style.opacity = String(progress);
        docked.style.visibility = progress > 0 ? "visible" : "hidden";
        source.style.opacity = String(1 - progress);
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    root.addEventListener("scroll", schedule, { passive: true });
    let waiting = () => {};
    const resize = new ResizeObserver(() => {
      waiting();
      waiting = whenSheetRests(root, schedule);
    });
    resize.observe(root);
    resize.observe(source);
    return () => {
      waiting();
      cancelAnimationFrame(frame);
      root.removeEventListener("scroll", schedule);
      resize.disconnect();
      delete source.dataset.dock;
      source.style.top = "";
      source.style.opacity = "";
      setSolid(false);
    };
  }, [project.id, scrollRootRef, below]);

  if (below)
    return (
      <header
        ref={header}
        className={cx(
          // Over the top of the scroll, which the photo runs to the sheet's
          // edges, laid out as a photo-less post's header under the grip. No
          // surface: a blur the scroll brings in as the photo leaves.
          "absolute inset-x-0 top-0 isolate z-20 flex items-start gap-2 px-4.5 pt-2 pb-1 [--bar-in:0]",
          !solid && "pointer-events-none",
        )}
        data-project-header=""
        data-blur-header=""
        data-solid={solid}
      >
        <EdgeBlur
          ref={backdrop}
          edge="top"
          className="top-0 -z-1"
          corners={sheetEdgeCorners}
          style={{ bottom: -edgeReach }}
        />
        {backCloses && (
          <div className="pointer-events-auto -ml-2.5 flex shrink-0">
            {back(cx(headerControl(true), floatingButton(solid)), <Disc solid={solid} />)}
          </div>
        )}
        {/* The title proper is under the photo; this one keeps it in view
            once that has scrolled away. */}
        <p
          ref={barTitle}
          aria-hidden="true"
          className={cx(
            "m-0 min-w-0 flex-1 line-clamp-2 text-balance text-ink",
            wrapTitle,
            panelTitleTop.mobile,
            panelTitleBottom.mobile,
            panelTitle,
            // Placed by the scroll (see above); hidden until then.
            "invisible",
          )}
          data-bar-title=""
        >
          {project.title}
        </p>
        {/* Folded, the sheet is its title and buttons on its own surface, as a
            project without photos is: laid out as the bar is, its foot
            blurring out over the photo as it comes in. */}
        <div
          ref={face}
          aria-hidden="true"
          className={cx(
            "absolute inset-x-0 top-0 hidden items-start gap-2 px-4.5 pt-2 pb-1 opacity-0",
            faced && "pointer-events-auto",
          )}
          data-folded-face=""
        >
          <div className="absolute inset-x-0 top-0 -bottom-9 rounded-t-sheet border-t border-border bg-[linear-gradient(var(--color-surface)_calc(100%-24px),transparent)]" />
          <p
            className={cx(
              "relative m-0 min-w-0 flex-1 line-clamp-2 text-balance text-ink",
              wrapTitle,
              panelTitleTop.mobile,
              panelTitleBottom.mobile,
              panelTitle,
            )}
          >
            {project.title}
          </p>
          {/* The buttons' room. */}
          <div className="-mr-2.25 w-20 shrink-0" />
        </div>
        <div
          className="pointer-events-auto relative -mr-2.25 flex shrink-0 items-center"
          data-project-actions=""
        >
          <MobileActions
            {...actions}
            buttonClassName={floatingButton(solid)}
            disc={<Disc solid={solid} />}
          />
          {!backCloses && (
            <button
              type="button"
              data-project-close=""
              className={cx(headerControl(true), floatingButton(solid))}
              onClick={onClose}
              aria-label="Lukk prosjekt"
            >
              <Disc solid={solid} />
              <X size={20} />
            </button>
          )}
        </div>
        {embedCode}
      </header>
    );

  return (
    <header
      ref={header}
      className={cx(
        floatingHeader,
        "flex shrink-0 items-start gap-2",
        mobile ? "px-4.5 pt-2 pb-1" : "pt-2.5 pr-3 pb-1 pl-6",
      )}
      data-project-header=""
      data-blur-header=""
    >
      <EdgeBlur
        edge="top"
        className="top-0 -z-1"
        corners={mobile ? sheetEdgeCorners : undefined}
        style={{ bottom: -edgeReach }}
      />
      <FoldedSurface on={mobile} />
      {/* The arrow's glyph, not its hit area, on the content's edge. */}
      {backCloses && back(cx(headerControl(mobile), "-mr-1.5", mobile ? "-ml-2.5" : "-ml-3"))}
      <div className="flex min-w-0 flex-1 flex-col">
        <div
          className={cx(
            "flex min-w-0 items-center gap-2.5",
            mobile ? panelTitleTop.mobile : panelTitleTop.desktop,
            // The room the buttons leave under one line, kept as it wraps.
            mobile ? panelTitleBottom.mobile : panelTitleBottom.desktop,
          )}
        >
          {edit ? (
            <TitleField className="min-w-0 flex-1" titleClassName={panelTitle} />
          ) : (
            <h1
              ref={title}
              id="project-card-title"
              tabIndex={-1}
              className={cx(
                "min-w-0 flex-1 line-clamp-3 text-balance text-ink outline-none",
                clampRoom,
                // Room for the last line's tails, given back outside the clip.
                "-mb-1 pb-1 data-clamped:mb-0 data-clamped:pb-0",
                "data-long:line-clamp-4 data-long:text-title!",
                wrapTitle,
                panelTitle,
              )}
            >
              {project.title}
            </h1>
          )}
        </div>
      </div>
      {/* The close glyph stands as far in from the side as it is below the top. */}
      <div
        className={cx("flex shrink-0 items-center", mobile ? "-mr-2.25" : "gap-0.5")}
        data-project-actions=""
      >
        {mobile ? (
          <MobileActions {...actions} editing={editing} />
        ) : (
          <>
            <DesktopActions {...actions} editing={editing} />
          </>
        )}
        {!backCloses && (
          <button
            type="button"
            data-project-close=""
            className={headerControl(mobile)}
            onClick={onClose}
            // Its ✕ says it, beside the title: no tooltip.
            aria-label="Lukk prosjekt"
          >
            <X size={20} />
          </button>
        )}
      </div>
      {embedCode}
    </header>
  );
}
