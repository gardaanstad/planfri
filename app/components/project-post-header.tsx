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
import type { ListProject } from "../lib/data";
import { cx } from "../lib/cn";
import { returnToOrigin, useCollectionOrigin } from "../lib/collection-origin";
import {
  headerTitleBase,
  mapTile,
  mobileTile,
  panelTitle,
  tileButton,
  tileButtonBase,
  wrapTitle,
} from "../lib/ui";
import ActionSheet, { type SheetAction } from "./action-sheet";
import { OverflowMenu } from "./header-overflow";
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
 * Desktop: saving as a cell of its own, then the actions in a menu,
 * beside the close button, so the title has the bar to itself. Signed out,
 * saving asks to log in, as the menu's rows do.
 */
function DesktopActions(props: ProjectActionsProps) {
  const actions = projectActions(props, 16);
  // Kept in the menu too, where it has always been.
  const save = actions.find((action) => action.id === "save");
  const label = props.saved ? "Fjern fra lagrede" : "Lagre";
  return (
    <>
      {save && (
        <button
          type="button"
          className={tileButton}
          aria-label={label}
          aria-pressed={props.saved}
          data-tooltip={label}
          data-project-save=""
          onClick={props.onSave}
        >
          {props.saved ? <BookmarkFilledIcon size={20} /> : <BookmarkIcon size={20} />}
        </button>
      )}
      {actions.length > 0 && (
        <OverflowMenu actions={actions} className={tileButton} />
      )}
    </>
  );
}

/**
 * Phones: a square cell of the header's 52px tile, as tall as a title
 * block's bar, its wash 4px clear of the frame.
 */
const mobileCell = cx(tileButtonBase, "w-[50px]");

/** Phones: one button opening a sheet with every action. */
function MobileActions(props: ProjectActionsProps) {
  const [open, setOpen] = useState(false);
  const actions = projectActions(props, 20);
  if (!actions.length) return null;
  return (
    <>
      <button
        type="button"
        className={mobileCell}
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
 * A project's header: tiles over the map, apart from each other and from
 * the sheet below, as the desktop sidebar's bar is. The title has a tile of
 * its own, as much room above as below; editing, the title is its field.
 * Beside it, a tile holding its actions (a menu on desktop, a sheet's
 * button on phones) and close, square cells at the top however many lines
 * the title takes. Opened from a place's or a category's page, a row above
 * the title leads back to it, ruled off from the title. On phones the tiles
 * are a title block's height, the sheet's grip hung from the title's, and
 * they ride the drawer: at full height they meet the screen's sides.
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
    // the title 12px in from its frame, as the search is in its box. Phones:
    // a title block's 52px, the grip clear above the words, the same 12px
    // over and under a line and in from the frame: a tile of its own, it
    // keeps to its frame, not to the gutter of the sheet below.
    <div
      className={cx(
        headerTitleBase,
        mobile ? "py-3 pl-6 max-md:pl-3" : "py-2 pl-3 max-md:pl-4.5",
      )}
    >
        {edit ? (
          <TitleField className="min-w-0 flex-1" titleClassName={panelTitle} />
        ) : (
          <h1
            id="project-card-title"
            tabIndex={-1}
            className={cx(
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
  const titleTile = mobile ? mobileTile("start") : mapTile;
  return (
    <header
      className="relative z-20 flex shrink-0 items-start gap-2"
      data-project-header=""
    >
      {origin && !editing ? (
        <div className={cx("flex min-w-0 flex-1 flex-col", titleTile)}>
          <Link
            href={origin.href}
            className={cx(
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
      ) : (
        <div className={cx("flex min-w-0 flex-1", titleTile)}>{title}</div>
      )}
      <div
        className={cx(
          mobile ? mobileTile("end") : mapTile,
          "flex shrink-0 items-stretch",
          mobile ? "h-13" : "h-11",
        )}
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
          className={mobile ? mobileCell : tileButton}
          onClick={onClose}
          // Its ✕ says it, beside the title: no tooltip.
          aria-label="Lukk prosjekt"
        >
          <CloseIcon size={20} />
        </button>
      </div>
      {embedCode}
    </header>
  );
}
