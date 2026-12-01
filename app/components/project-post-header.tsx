"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import {
  Bookmark,
  Check,
  Code,
  Ellipsis,
  History,
  Pencil,
  Share2,
  Trash2,
  X,
} from "lucide-react";
import type { Project } from "../lib/data";
import { cn } from "../lib/cn";
import {
  iconButton,
  panelTitle,
  panelTitleBottom,
  panelTitleTop,
  wrapTitle,
} from "../lib/ui";
import ActionSheet, { type SheetAction } from "./action-sheet";
import {
  EdgeBlur,
  edgeReach,
  floatingHeader,
  setEdgeIn,
  sheetEdgeCorners,
  useFloatingHeader,
} from "./edge-blur";
import { OverflowMenu, type OverflowAction } from "./header-overflow";
import { useProjectEdit } from "./project-edit";
import { TitleField } from "./project-fields";

const EmbedCode = dynamic(() => import("./embed-code"));

const headerIconButton = cn(
  iconButton,
  "rounded-lg max-md:size-10",
  // Phones: 40px as drawn, 44px to touch: 2px above and below, and the 4px
  // across on the run's outer sides (see each button), none between them.
  "relative max-md:after:absolute max-md:after:-inset-y-0.5 max-md:after:inset-x-0",
  "pointer-coarse:active:bg-ink/[0.05] dark:pointer-coarse:active:bg-surface-muted/65",
);

const titleType = panelTitle;

/**
 * Phones, over the photo: a soft disc that reads on any image, the gallery's
 * own arrows' look. The buttons stand where a photo-less post's header has
 * them, which puts the discs 11px below the sheet's top and 12px in from its
 * side: circles there stay all but concentric with its 21px inner corner.
 * The disc fades as the bar's blur comes in (`--bar-in`, set by the
 * scroll); the button never moves or resizes.
 */
const floatingButton = (solid: boolean) =>
  cn(
    "relative isolate transition-[color,background-color] duration-240 ease-out-soft",
    // No backdrop blur: this close to the sheet's edge, Chrome's spills
    // past it as dark smudges while the sheet floats in its clip.
    "before:absolute before:inset-0.5 before:-z-1 before:rounded-full before:bg-surface/92 before:shadow-control",
    "before:opacity-[calc(1-var(--bar-in,0))] before:scale-[calc(1-var(--bar-in,0)*0.1)]",
    // A press darkens the disc rather than washing the square behind it.
    !solid && [
      "text-ink hover:bg-transparent hover:before:bg-surface",
      "pointer-coarse:active:bg-transparent dark:pointer-coarse:active:bg-transparent",
      "pointer-coarse:active:before:bg-surface-muted",
    ],
  );

/**
 * A project's title under its photos, at the top of its scroll: the meta
 * row follows it as it does the bar's.
 */
export function ProjectTitle({ title }: { title: string }) {
  return (
    <h1
      id="project-card-title"
      tabIndex={-1}
      className={cn(
        "m-0 text-balance text-ink outline-none",
        wrapTitle,
        titleType,
        // As far above the meta row as the bar's title, which has the bar's
        // bottom padding and the scroll's top padding below it too.
        "mb-3",
        // Docking into the bar over the photo (see `ProjectPostHeader`):
        // over the bar's backdrop, letting presses through to its buttons.
        "data-dock:pointer-events-none data-dock:sticky data-dock:z-30",
      )}
    >
      {title}
    </h1>
  );
}

export type ProjectActionsProps = {
  /** Enters edit mode; members suggest their changes. */
  onEdit?: () => void;
  suggest?: boolean;
  copied: boolean;
  saved: boolean;
  onSave: () => void;
  onShare: () => void;
  /** Opens "Endringer", the project's history. */
  onHistory?: () => void;
  /** Signed out: saving and suggesting ask to log in first. */
  guest?: boolean;
  /** Moderators: deletes the project, after asking. In edit mode's menu. */
  onDelete?: () => void;
  /** Edit mode: the menu holds only deleting, for moderators. */
  editing?: boolean;
  /** Shows the code to embed the project on another site. */
  onEmbed?: () => void;
};

type HeaderProps = {
  project: Project;
  actions: ProjectActionsProps;
  scrollRootRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  /** Phones: the actions gather in a sheet behind one button. */
  mobile?: boolean;
  /**
   * Phones: the photos lead the post, its title under them. The actions
   * float over the photo, and the bar blurs in, with the title, once
   * that has scrolled under it.
   */
  photos?: boolean;
};

/**
 * Desktop: save, suggest a change and share in a menu beside the close
 * button, so the title has the bar to itself. Editing, the menu holds
 * deleting the project instead, for moderators.
 */
function DesktopActions({
  onEdit,
  suggest = false,
  copied,
  saved,
  onSave,
  onShare,
  onHistory,
  onDelete,
  editing = false,
  onEmbed,
}: ProjectActionsProps) {
  if (editing) {
    if (!onDelete) return null;
    return (
      <OverflowMenu
        actions={[
          {
            id: "delete",
            label: "Slett prosjekt",
            icon: <Trash2 size={16} />,
            danger: true,
            onSelect: onDelete,
          },
        ]}
      />
    );
  }
  const menu: OverflowAction[] = [
    {
      id: "save",
      label: saved ? "Fjern fra lagrede" : "Lagre",
      icon: <Bookmark size={16} fill={saved ? "currentColor" : "none"} />,
      pressed: saved,
      onSelect: onSave,
    },
    ...(onEdit
      ? [
          {
            id: "edit",
            label: suggest ? "Foreslå endring" : "Rediger prosjekt",
            icon: <Pencil size={16} />,
            onSelect: onEdit,
          },
        ]
      : []),
    {
      id: "share",
      label: copied ? "Lenke kopiert" : "Kopier lenke",
      icon: copied ? <Check size={16} /> : <Share2 size={16} />,
      onSelect: onShare,
    },
    ...(onEmbed
      ? [{ id: "embed", label: "Bygg inn", icon: <Code size={16} />, onSelect: onEmbed }]
      : []),
    ...(onHistory
      ? [
          {
            id: "history",
            label: "Endringer",
            icon: <History size={16} />,
            onSelect: onHistory,
          },
        ]
      : []),
  ];
  return <OverflowMenu actions={menu} />;
}

/**
 * Phones: one button opening a sheet with every action; editing, with
 * deleting the project, for moderators.
 */
function MobileActions({
  onEdit,
  suggest = false,
  copied,
  saved,
  onSave,
  onShare,
  onHistory,
  guest = false,
  onDelete,
  editing = false,
  onEmbed,
  buttonClassName = "text-muted",
}: ProjectActionsProps & { buttonClassName?: string }) {
  const [open, setOpen] = useState(false);
  const deleting: SheetAction[] = onDelete
    ? [
        {
          id: "delete",
          label: "Slett prosjekt",
          icon: <Trash2 size={20} />,
          danger: true,
          onSelect: onDelete,
        },
      ]
    : [];
  if (editing && !deleting.length) return null;
  const actions: SheetAction[] = editing
    ? deleting
    : [
        {
          id: "save",
          label: saved ? "Fjern fra lagrede" : "Lagre",
          icon: <Bookmark size={20} fill={saved ? "currentColor" : "none"} />,
          onSelect: onSave,
          locked: guest,
          pressed: saved,
        },
        ...(onEdit
          ? [
              {
                id: "edit",
                label: suggest ? "Foreslå endring" : "Rediger prosjekt",
                icon: <Pencil size={20} />,
                onSelect: onEdit,
                locked: guest && suggest,
              },
            ]
          : []),
        {
          id: "share",
          label: copied ? "Lenke kopiert" : "Kopier lenke",
          icon: copied ? <Check size={20} /> : <Share2 size={20} />,
          onSelect: onShare,
        },
        ...(onEmbed
          ? [{ id: "embed", label: "Bygg inn", icon: <Code size={20} />, onSelect: onEmbed }]
          : []),
        ...(onHistory
          ? [
              {
                id: "history",
                label: "Endringer",
                icon: <History size={20} />,
                onSelect: onHistory,
              },
            ]
          : []),
      ];
  return (
    <>
      <button
        type="button"
        className={cn(headerIconButton, "max-md:after:-left-1", buttonClassName)}
        aria-label="Handlinger"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-project-menu=""
        onClick={() => setOpen(true)}
      >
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

export default function ProjectPostHeader({
  project,
  actions: given,
  scrollRootRef,
  onClose,
  mobile = false,
  photos = false,
}: HeaderProps) {
  const [compact, setCompact] = useState(false);
  // "Bygg inn": the code to embed the project elsewhere, over the page.
  const [embedding, setEmbedding] = useState(false);
  const actions = { ...given, onEmbed: () => setEmbedding(true) };
  const embedCode =
    embedding &&
    createPortal(
      <EmbedCode project={project} mobile={mobile} onClose={() => setEmbedding(false)} />,
      document.body,
    );
  // Floating over the photo: whether it has scrolled from under the bar.
  const [solid, setSolid] = useState(false);
  const edit = useProjectEdit();
  const editing = Boolean(edit);
  // Edit mode has the title in the bar, its photos among the fields.
  const below = mobile && photos && !editing;
  const bar = useRef<HTMLElement>(null);
  const barTitle = useRef<HTMLParagraphElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  // Without the photo, the bar floats over the scroll as every panel's
  // header does; over it, it is placed over the photo (see below).
  useFloatingHeader(bar, !below && (mobile ? "mobile" : "desktop"));

  // Over the photo, the title under it scrolls up into the bar and docks
  // there rather than vanishing under it and reappearing. Wrapped as the
  // bar's is, it is the title itself that moves: sticky at the bar's title's
  // place and drawn over the bar's backdrop, so the browser moves it with the
  // scroll, never a frame behind. Once it is there the bar's own takes over,
  // the two on the same spot, before the end of the intro would carry it
  // off. Wrapped differently (a long title the buttons narrow), the two
  // cross-fade over its way through the backdrop instead.
  // The same scroll brings in the backdrop (`--bar-in`) as the photo leaves.
  // An effect, not a layout effect: the scroll after the header gets its ref
  // only after this runs.
  useEffect(() => {
    const root = scrollRootRef.current;
    const header = bar.current;
    const docked = barTitle.current;
    const source = root?.querySelector<HTMLElement>("#project-card-title");
    const gallery = root?.querySelector("[data-lead-gallery]");
    if (!below || !root || !header || !docked || !source) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const box = header.getBoundingClientRect();
      // From when the photo's bottom enters the backdrop to as far past the
      // bar's bottom.
      const photo = gallery?.getBoundingClientRect().bottom ?? -Infinity;
      const fade = Math.min(
        1,
        Math.max(0, (box.bottom + edgeReach - photo) / (2 * edgeReach)),
      );
      header.style.setProperty("--bar-in", String(fade));
      setEdgeIn(backdrop.current, fade);
      const inset = parseFloat(getComputedStyle(docked).paddingTop) || 0;
      // Where the bar's title's text rests.
      const rest = docked.offsetTop + inset;
      const text = source.getBoundingClientRect();
      const alike = Math.abs(text.height - (docked.clientHeight - inset)) < 2;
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
    const resize = new ResizeObserver(schedule);
    resize.observe(root);
    resize.observe(source);
    return () => {
      cancelAnimationFrame(frame);
      root.removeEventListener("scroll", schedule);
      resize.disconnect();
      delete source.dataset.dock;
      source.style.top = "";
      source.style.opacity = "";
    };
  }, [project.id, scrollRootRef, below]);

  useEffect(() => {
    const root = scrollRootRef.current;
    const details = root?.querySelector(
      below ? "#project-card-title" : "[data-project-header-hero]",
    );
    const gallery = below && root?.querySelector("[data-lead-gallery]");
    if (!root || !details) return;
    // Over the scroll, the bar hides what passes under it.
    const covered = bar.current?.offsetHeight ?? 0;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const rootTop =
            entry.rootBounds?.top ?? root.getBoundingClientRect().top + covered;
          const past =
            !entry.isIntersecting && entry.boundingClientRect.bottom <= rootTop;
          (entry.target === details ? setCompact : setSolid)(past);
        }
      },
      { root, threshold: 0, rootMargin: `-${covered}px 0px 0px 0px` },
    );

    observer.observe(details);
    if (gallery) observer.observe(gallery);
    return () => {
      observer.disconnect();
      setSolid(false);
    };
    // Edit mode swaps the intro, so watch the new one.
  }, [project.id, scrollRootRef, editing, below]);

  const title = below ? (
    // The title proper is under the photo; this one keeps it in view once
    // that has scrolled away, set as a photo-less post's title is once
    // scrolled past its intro.
    <p
      ref={barTitle}
      aria-hidden="true"
      className={cn(
        "m-0 min-w-0 flex-1 line-clamp-2 text-balance text-ink",
        wrapTitle,
        panelTitleTop.mobile,
        panelTitleBottom.mobile,
        titleType,
        // Placed by the scroll (see above); hidden until then.
        "invisible",
      )}
      data-bar-title=""
    >
      {project.title}
    </p>
  ) : edit ? (
    <TitleField
      className={cn(
        "min-w-0 flex-1 pb-1",
        mobile ? panelTitleTop.mobile : panelTitleTop.desktop,
      )}
      titleClassName={titleType}
    />
  ) : (
    <h1
      id="project-card-title"
      tabIndex={-1}
      className={cn(
        "m-0 min-w-0 flex-1 text-balance text-ink outline-none",
        wrapTitle,
        // In full at the top; two lines once scrolled past the intro, so the
        // bar stays small over the text.
        compact && "line-clamp-2",
        // The first line level with the buttons beside it; see panelTitleTop.
        // A margin, not padding, so a clamped third line stays hidden.
        mobile
          ? [panelTitleTop.mobile, panelTitleBottom.mobile]
          : [panelTitleTop.desktop, panelTitleBottom.desktop],
        titleType,
      )}
    >
      {project.title}
    </h1>
  );
  const close = (
    <button
      type="button"
      data-project-close=""
      className={cn(
        headerIconButton,
        // Alone, when there's no menu, on both sides.
        "max-md:after:-right-1 max-md:first:after:-left-1",
        below && floatingButton(solid),
      )}
      onClick={onClose}
      aria-label="Lukk prosjekt"
      data-tooltip={mobile ? undefined : "Lukk prosjekt"}
    >
      <X size={20} />
    </button>
  );

  if (below)
    return (
      <header
        ref={bar}
        className={cn(
          // Over the top of the scroll, which the photo runs to the sheet's
          // edges, laid out as a photo-less post's header under the grip. No
          // surface or border: a blur the scroll brings in
          // as the photo leaves (see above).
          "absolute inset-x-0 top-0 isolate z-20 flex items-start gap-2 px-4.5 pt-2 pb-1 [--bar-in:0]",
          !solid && "pointer-events-none",
        )}
        data-compact={compact}
        data-solid={solid}
        // The sheet's grip turns white over the photo; see panel.tsx.
        data-over-photo={solid ? undefined : ""}
      >
        {/* Past the bar's bottom, so the wash is still thick behind the
            title. */}
        <EdgeBlur
          ref={backdrop}
          edge="top"
          className="top-0 -z-1"
          corners={sheetEdgeCorners}
          style={{ bottom: -edgeReach }}
        />
        {title}
        <div
          className={cn(
            "pointer-events-auto -mr-2.25 flex shrink-0 items-center",
          )}
        >
          {!edit && (
            <MobileActions
              {...actions}
              buttonClassName={floatingButton(solid)}
            />
          )}
          {close}
        </div>
        {embedCode}
      </header>
    );

  if (mobile)
    return (
      <header
        ref={bar}
        className={cn(
          // Over the scroll, which passes under its blur; no surface of its
          // own: it rises into the sheet's rounded corners.
          floatingHeader,
          "flex shrink-0 items-start gap-2 px-4.5 pt-2 pb-1",
        )}
        data-compact={compact}
      >
        <EdgeBlur
          edge="top"
          className="top-0 -z-1"
          corners={sheetEdgeCorners}
          style={{ bottom: -edgeReach }}
        />
        {title}
        {/* The close glyph stands as far in from the side as it is below the top. */}
        <div className="-mr-2.25 flex shrink-0 items-center">
          <MobileActions {...actions} editing={editing} />
          {close}
        </div>
        {embedCode}
      </header>
    );

  // Desktop: a bar like every sidebar panel's, floating over the scroll, the
  // close control where the others have it, level with the title's first
  // line, and the project's menu before it.
  return (
    <header
      ref={bar}
      className={cn(floatingHeader, "shrink-0")}
      data-compact={compact}
    >
      <EdgeBlur
        edge="top"
        className="top-0 -z-1"
        style={{ bottom: -edgeReach }}
      />
      <div
        // Controls centred 32px down, as on the list's header and every panel's.
        className="flex items-start gap-2 pt-2.5 pr-3 pb-1 pl-6"
      >
        {title}
        <div
          className="flex shrink-0 items-center gap-0.5"
          data-project-actions=""
        >
          <DesktopActions {...actions} editing={editing} />
          {close}
        </div>
      </div>
      {embedCode}
    </header>
  );
}
