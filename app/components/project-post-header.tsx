"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  BookmarkFilledIcon,
  BookmarkIcon,
  CheckmarkIcon,
  ChevronLeftIcon,
  CloseIcon,
  CodeIcon,
  EditIcon,
  OverflowMenuHorizontalIcon,
  RecentlyViewedIcon,
  ShareIcon,
  TrashCanIcon,
} from "./icons";
import type { Project } from "../lib/data";
import { cn } from "../lib/cn";
import { returnToOrigin, useCollectionOrigin } from "../lib/collection-origin";
import {
  headerBar,
  headerCell,
  headerTitleCell,
  mapTile,
  panelTitle,
  tileButton,
  wrapTitle,
} from "../lib/ui";
import ActionSheet, { type SheetAction } from "./action-sheet";
import { OverflowMenu } from "./header-overflow";
import { useProjectEdit } from "./project-edit";
import { TitleField } from "./project-fields";

const EmbedCode = dynamic(() => import("./embed-code"));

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
            icon: <TrashCanIcon size={size} />,
            danger: true,
            onSelect: onDelete,
          },
        ]
      : [];
  const actions: (SheetAction | false | undefined)[] = [
    {
      id: "save",
      label: saved ? "Fjern fra lagrede" : "Lagre",
      icon: saved ? <BookmarkFilledIcon size={size} /> : <BookmarkIcon size={size} />,
      onSelect: onSave,
      locked: guest,
      pressed: saved,
    },
    onEdit && {
      id: "edit",
      label: suggest ? "Foreslå endring" : "Rediger prosjekt",
      icon: <EditIcon size={size} />,
      onSelect: onEdit,
      locked: guest && suggest,
    },
    {
      id: "share",
      label: copied ? "Lenke kopiert" : "Kopier lenke",
      icon: copied ? <CheckmarkIcon size={size} /> : <ShareIcon size={size} />,
      onSelect: onShare,
    },
    onEmbed && {
      id: "embed",
      label: "Bygg inn",
      icon: <CodeIcon size={size} />,
      onSelect: onEmbed,
    },
    onHistory && {
      id: "history",
      label: "Endringer",
      icon: <RecentlyViewedIcon size={size} />,
      onSelect: onHistory,
    },
  ];
  return actions.filter((action): action is SheetAction => !!action);
}

/**
 * Desktop: the actions in a menu beside the close button, so the title has
 * the bar to itself.
 */
function DesktopActions(props: ProjectActionsProps) {
  const actions = projectActions(props, 16);
  return actions.length ? <OverflowMenu actions={actions} className={tileButton} /> : null;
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
        className={headerCell}
        aria-label="Handlinger"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-project-menu=""
        onClick={() => setOpen(true)}
      >
        <OverflowMenuHorizontalIcon size={20} />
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
 * A project's header, as every panel's (`headerBar`): its title in a cell
 * of its own, as much room above as below, then its actions (a menu on
 * desktop, a sheet's button on phones) and close, each a ruled cell.
 * Always drawn, ruled off below in ink; editing, the title is its field.
 * Opened from a place's or a category's page, a row above the title leads
 * back to it, ruled off from the title, the actions and close standing the
 * full height of both. On desktop the title and the controls are tiles over
 * the map instead, apart from each other and from the sheet below; the
 * controls stay square, at the top, however many lines the title takes.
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
  const title = (
    // Desktop: one line fills the 44px tile, as the sidebar's bar is tall,
    // the title 12px in from its frame, as the search is in its box.
    <div className={cn(headerTitleCell, !mobile && "py-2 pl-3")}>
        {edit ? (
          <TitleField className="min-w-0 flex-1" titleClassName={panelTitle} />
        ) : (
          <h1
            id="project-card-title"
            tabIndex={-1}
            className={cn(
              "m-0 min-w-0 flex-1 line-clamp-3 text-balance text-ink outline-none",
              wrapTitle,
              panelTitle,
            )}
          >
            {project.title}
          </h1>
        )}
    </div>
  );
  // Desktop: the title is a tile of its own over the map, its controls
  // another beside it, square whatever the title's lines; each of them as
  // the sidebar's bar of tiles, set apart from the sheet below.
  return (
    <header
      className={mobile ? headerBar : "flex shrink-0 items-start gap-2"}
      data-project-header=""
    >
      {origin && !editing ? (
        <div className={cn("flex min-w-0 flex-1 flex-col", !mobile && mapTile)}>
          <Link
            href={origin.href}
            className={cn(
              // The chevron's stroke lines up with the title under it.
              "flex min-h-9 items-center gap-1 border-b border-ink pr-4 font-condensed text-ui font-semibold text-ink",
              mobile ? "pl-[13px]" : "pl-[7px]",
              "hover:bg-surface-muted pointer-coarse:min-h-11 pointer-coarse:active:bg-surface-muted",
            )}
            aria-label={`Tilbake til ${origin.title}`}
            data-project-origin=""
            onClick={(event) => {
              if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
                return;
              returnToOrigin(event, origin.href);
            }}
          >
            <ChevronLeftIcon size={16} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">{origin.title}</span>
          </Link>
          {title}
        </div>
      ) : mobile ? (
        title
      ) : (
        <div className={cn("flex min-w-0 flex-1", mapTile)}>{title}</div>
      )}
      <div
        className={
          mobile
            ? "flex shrink-0 items-stretch"
            : cn(mapTile, "flex h-11 shrink-0 items-stretch")
        }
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
          className={mobile ? headerCell : tileButton}
          onClick={onClose}
          aria-label="Lukk prosjekt"
          data-tooltip={mobile ? undefined : "Lukk prosjekt"}
        >
          <CloseIcon size={20} />
        </button>
      </div>
      {embedCode}
    </header>
  );
}
