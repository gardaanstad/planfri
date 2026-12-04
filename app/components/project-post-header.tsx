"use client";

import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  Bookmark,
  Check,
  ChevronLeft,
  Code,
  Ellipsis,
  History,
  Pencil,
  Share2,
  Trash2,
  X,
} from "lucide-react";
import type { ListProject } from "../lib/data";
import { cx } from "../lib/cn";
import { returnToOrigin, useCollectionOrigin } from "../lib/collection-origin";
import { clampRoom, panelTitle, panelTitleBottom, panelTitleTop, wrapTitle } from "../lib/ui";
import ActionSheet, { type SheetAction } from "./action-sheet";
import {
  EdgeBlur,
  edgeReach,
  floatingHeader,
  sheetEdgeCorners,
  useFloatingHeader,
} from "./edge-blur";
import { OverflowMenu } from "./header-overflow";
import { headerControl } from "./panel";
import { useProjectEdit } from "./project-edit";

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
  project: ListProject;
  actions: ProjectActionsProps;
  onClose: () => void;
  /** Phones: the actions gather in a sheet behind one button. */
  mobile?: boolean;
};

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
    onHistory,
    guest = false,
    onDelete,
    editing = false,
    onEmbed,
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
    {
      id: "share",
      label: copied ? "Lenke kopiert" : "Kopier lenke",
      icon: copied ? <Check size={size} /> : <Share2 size={size} />,
      onSelect: onShare,
    },
    onEmbed && {
      id: "embed",
      label: "Bygg inn",
      icon: <Code size={size} />,
      onSelect: onEmbed,
    },
    onHistory && {
      id: "history",
      label: "Endringer",
      icon: <History size={size} />,
      onSelect: onHistory,
    },
  ];
  return actions.filter((action): action is SheetAction => !!action);
}

/**
 * Desktop: saving as a cell of its own, then the actions in a menu,
 * beside the close button, so the title has the bar to itself. Signed out,
 * saving asks to log in, as the menu's rows do.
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
          className={headerControl(false)}
          aria-label={label}
          aria-pressed={props.saved}
          data-tooltip={label}
          data-project-save=""
          onClick={props.onSave}
        >
          <Bookmark size={20} fill={props.saved ? "currentColor" : "none"} />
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

/** Phones: one button opening a sheet with every action. */
function MobileActions(props: ProjectActionsProps) {
  const [open, setOpen] = useState(false);
  const actions = projectActions(props, 20);
  if (!actions.length) return null;
  return (
    <>
      <button
        type="button"
        className={headerControl(true)}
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

/**
 * Marks a line-clamped title `data-clamped` while it runs past its clamp.
 * Its room below (`clampRoom`'s, for a g's or a j's tail) would show the
 * top of the line after the clamp, an Å's ring, so it gives that room up.
 */
function useClamped(title: RefObject<HTMLElement | null>, text: string) {
  useLayoutEffect(() => {
    const element = title.current;
    if (!element) return;
    const measure = () => {
      element.removeAttribute("data-clamped");
      if (element.scrollHeight > element.clientHeight)
        element.setAttribute("data-clamped", "");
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
 */
export default function ProjectPostHeader({
  project,
  actions: given,
  onClose,
  mobile = false,
}: HeaderProps) {
  // "Bygg inn": the code to embed the project elsewhere, over the page.
  const [embedding, setEmbedding] = useState(false);
  const actions = { ...given, onEmbed: () => setEmbedding(true) };
  const embedCode =
    embedding &&
    createPortal(
      <EmbedCode project={project} mobile={mobile} onClose={() => setEmbedding(false)} />,
      document.body,
    );
  const edit = useProjectEdit();
  const editing = Boolean(edit);
  const origin = useCollectionOrigin(project.id);
  const header = useRef<HTMLElement>(null);
  useFloatingHeader(header);
  const title = useRef<HTMLHeadingElement>(null);
  useClamped(title, edit ? "" : project.title);
  return (
    <header
      ref={header}
      className={cx(
        floatingHeader,
        "flex shrink-0 items-start gap-2",
        mobile ? "px-4.5 pt-2 pb-1" : "pt-2.5 pr-3 pb-1 pl-6",
      )}
      data-project-header=""
    >
      <EdgeBlur
        edge="top"
        className="top-0 -z-1"
        corners={mobile ? sheetEdgeCorners : undefined}
        style={{ bottom: -edgeReach }}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        {origin && !editing && (
          <Link
            href={origin.href}
            className={cx(
              // The chevron's stroke on the title's edge.
              "-ml-1 flex min-h-8 w-fit max-w-full items-center gap-0.5 rounded-lg pr-2 text-ui font-medium text-muted",
              "hover:text-ink pointer-coarse:min-h-11",
              mobile ? "mt-1" : "mt-0.5",
            )}
            aria-label={`Tilbake til ${origin.title}`}
            data-project-origin=""
            onClick={(event) => {
              if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
                return;
              returnToOrigin(event, origin.href);
            }}
          >
            <ChevronLeft size={16} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">{origin.title}</span>
          </Link>
        )}
        <div
          className={cx(
            "flex min-w-0 items-center gap-2.5",
            !(origin && !editing) && (mobile ? panelTitleTop.mobile : panelTitleTop.desktop),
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
          <DesktopActions {...actions} editing={editing} />
        )}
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
      </div>
      {embedCode}
    </header>
  );
}
