"use client";
import {
  createContext,
  use,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import EmptyState, { LoadingState } from "./empty-state";
import {
  ArrowRight,
  ArrowUpRight,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  CircleSlash,
  Ellipsis,
  History,
  Inbox,
  Lightbulb,
  Pencil,
  Plus,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import { apiRequest, errorMessage } from "../lib/api-client";
import { cx } from "../lib/cn";
import { DropdownMenu, DropdownPopup, DropdownTrigger } from "./dropdown";
import {
  diffLists,
  diffOrder,
  diffParagraphs,
  diffWords,
  formatDistance,
  geometryChange,
  overlayPaths,
  type DiffPart,
  timelineChanges,
} from "../lib/diff";
import {
  blankProject,
  categoryLabels,
  type Estimate,
  formatBudget,
  formatEventDate,
  formatPhaseDate,
  ownPhotos,
  projectHref,
  projectPhotos,
  type Project,
} from "../lib/data";
import { sourceHost } from "../lib/drift";
import { consultationSummary } from "../lib/consultations";
import { timelineEvents } from "../lib/project-draft";
import { nowIndex, standing, standingLabel, stepLabels } from "../lib/timeline";
import {
  type AgentData,
  type AgentDrawingInfo,
  applyChanges,
  type CorrectionChanges,
  correctionValue,
  type CorrectionKey,
  kindLabels,
  statusLabels,
  type Suggestion,
  type SuggestionKind,
  type SuggestionLists,
  type SuggestionMutation,
  type SuggestionStatus,
  tipTitle,
  unpublished,
} from "../lib/suggestions";
import {
  button,
  filledButton,
  dangerTone,
  primaryTone,
  fieldFrame,
  fieldTone,
  hostLink,
  hostLinkFrame,
  menuItem,
  secondaryTone,
  textTone,
  underHeaderGap,
  panelScroll,
} from "../lib/ui";
import { Menu } from "./menu";
import { PanelHeader } from "./panel";
import ProfileAvatar from "./profile-avatar";
import {
  fields,
  finalize,
  useProjectTitle,
  type FieldId,
} from "./project-edit";
import { useCommunity } from "./community-provider";
import {
  type AgentChange,
  type AgentProject,
  appliedAgentChange,
  asListed,
  readAgentChange,
  readAgentProject,
} from "../lib/agent-project";
import RelativeTime from "./relative-time";
import { notify } from "./toast";
import ReviewSection from "./review-section";
import type { CheckQueueRow } from "../lib/project-checks";
import {
  joinNames,
  rawFieldNames,
  type RawInputField,
  readRawInput,
} from "../lib/raw-input";

// The map's own renderer, MapLibre where it can't draw (map-shell.tsx).
const ProjectMap = dynamic(() => import("./map-shell"), { ssr: false });
const CheckQueue = dynamic(() => import("./check-queue"));
// A street's sections and its map drawing bring their drawings.
const SectionsDiff = dynamic(() => import("./street-review").then((review) => review.SectionsDiff));
const DrawingDiff = dynamic(() => import("./street-review").then((review) => review.DrawingDiff));
/** What a map drawing lies among, for its picture. */
const drawnFor = ({ title, status, geometryType, geometry, crossSections }: Project) => ({ title, status, line: geometryType === "line" ? geometry : [], sections: crossSections ?? [] });
const StreetShown = dynamic(() => import("./street-review").then((review) => review.StreetShown));
const openLink =
  "relative inline-flex min-h-8 items-center gap-1 text-ui font-medium text-accent hover:underline hover:underline-offset-4 after:absolute after:inset-x-0 after:-inset-y-1.5";
/** 36px buttons reaching 44px to touch, above and below. */
const tallReach = "relative after:absolute after:inset-x-0 after:-inset-y-1";
// Loading marks reviews as seen, so a remount mid-load (as in development's
// strict mode) shares the one request rather than finding nothing new.
let loading: Promise<SuggestionLists> | null = null;
function loadSuggestions() {
  loading ??= apiRequest<SuggestionLists>("/api/suggestions?seen").finally(
    () => {
      loading = null;
    },
  );
  return loading;
}
/** In the explorer's sidebar, projects open in place instead of by link. */
const OpenProject = createContext<((projectId: string) => void) | null>(null);
/** An agent's research, opened in the editor to be drawn and saved. */
type OpenResearchFn = (suggestionId: string, raw: string, projectId?: string) => void;
const OpenResearch = createContext<OpenResearchFn | null>(null);

/**
 * Which group a row is in: what waits, what the agent published without
 * review, what has been handled, one's own.
 */
type Section = "queue" | "published" | "handled";
/** Reviews a suggestion; `before` runs first (an agent's change, saved). */
type Review = (
  mutation: SuggestionMutation,
  /** What the row holds, for it to come back with should the review fail. */
  held: RowEdits,
  before?: () => Promise<void>,
) => Promise<void>;
/** Edit-then-approve values a moderator can change before approving. */
type Overrides = { title?: string; description?: string; text?: string };
/** What a moderator has done to a row before reviewing it. */
type RowEdits = {
  editing: boolean;
  overrides: Overrides;
  excluded: FieldId[];
  reason: string;
};

const fieldOrder = Object.keys(fields) as FieldId[];
const inputSize = "rounded-lg px-2.5 text-ui max-md:text-base";
const input = cx(fieldFrame, fieldTone, inputSize, "min-h-10");
const textarea = cx(fieldFrame, fieldTone, inputSize, "min-h-28 resize-y py-2");
const fieldLabel = "block text-xs font-medium text-muted";
/** Removed and added text, styled like a code review. */
const removedTone =
  "rounded-[3px] bg-diff-remove text-diff-remove-ink line-through decoration-diff-remove-ink/45 box-decoration-clone";
const addedTone =
  "rounded-[3px] bg-diff-add text-diff-add-ink no-underline box-decoration-clone";
const removed = cx(removedTone, "px-px");
const added = cx(addedTone, "px-px");
const chipFrame = "inline-flex min-h-6 items-center px-1.75 text-ui";
const chip = cx(chipFrame, "rounded-md");
/** A whole item removed or added, as a chip. */
const removedChip = cx(chipFrame, removedTone.replace("rounded-[3px]", "rounded-md"));
const addedChip = cx(chipFrame, addedTone.replace("rounded-[3px]", "rounded-md"));

/**
 * A row of the review lists (Forslag, Ettersyn): no frame of its own, the
 * rows parted by hairlines. Its head (the whole row while closed) washes
 * under the pointer, bleeding 12px past the text (8px on phones) and
 * standing 4px off the hairlines, open or closed.
 */
const listRow = "my-1";
const rowToggle = cx(
  "-mx-3 flex w-[calc(100%+24px)] items-center gap-3 rounded-xl px-3 py-2 text-left outline-offset-[-2px] max-md:-mx-2 max-md:w-[calc(100%+16px)] max-md:px-2",
  "hover:bg-ink/[0.05] pointer-coarse:active:bg-ink/[0.05]",
  "dark:hover:bg-surface-muted/65 dark:pointer-coarse:active:bg-surface-muted/65",
);

const kindIcons: Record<SuggestionKind, typeof Plus> = {
  project: Plus,
  correction: Pencil,
  update: Lightbulb,
  agent: Bot,
};
/** The row's leading icon; the kind's name is read out, not shown. */
function KindIcon({ kind }: { kind: SuggestionKind }) {
  const Icon = kindIcons[kind];
  return (
    <span
      className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-muted text-ink-soft"
      data-kind={kind}
      data-tooltip={kindLabels[kind]}
    >
      <Icon size={16} aria-hidden="true" />
      <span className="sr-only">{kindLabels[kind]}</span>
    </span>
  );
}

/** "1 endring", "3 endringer". */
export function changeCount(count: number) {
  return `${count} ${count === 1 ? "endring" : "endringer"}`;
}

/** A status as everywhere else: its mark in colour, its name muted. */
const statusChip: Record<SuggestionStatus, string> = {
  pending: "[&>i]:bg-status-construction",
  approved: "[&>i]:bg-status-completed",
  rejected: "[&>i]:bg-danger",
};
function StatusBadge({ status }: { status: SuggestionStatus }) {
  return (
    <span
      className={cx(
        "inline-flex h-6 shrink-0 items-center gap-1.5 text-xs text-muted",
        statusChip[status],
      )}
    >
      <i className="size-2 rounded-full" aria-hidden="true" />
      {statusLabels[status]}
    </span>
  );
}

/** Text with its changes marked inline. */
function Parts({ parts }: { parts: DiffPart[] }) {
  return parts.map((part, index) =>
    part.type === "same" ? (
      <span key={index}>{part.text}</span>
    ) : part.type === "remove" ? (
      <del key={index} className={removed}>
        {part.text}
      </del>
    ) : (
      <ins key={index} className={added}>
        {part.text}
      </ins>
    ),
  );
}

type DiffLine = { marker: "+" | "−" | ""; parts: DiffPart[] };

/**
 * A unified text diff, every paragraph shown. Changed paragraphs get a + or
 * − in the gutter; an edited one shows its old and new form, each with its
 * own words marked. Unchanged ones keep the same indent.
 */
function TextDiff({ before, after }: { before: string; after: string }) {
  const lines = useMemo(() => {
    const out: DiffLine[] = [];
    for (const paragraph of diffParagraphs(before, after)) {
      if (paragraph.type === "same") {
        out.push({ marker: "", parts: [{ type: "same", text: paragraph.text }] });
        continue;
      }
      const kinds = new Set(paragraph.parts.map((part) => part.type));
      if (kinds.has("remove"))
        out.push({
          marker: "−",
          parts: paragraph.parts.filter((part) => part.type !== "add"),
        });
      if (kinds.has("add"))
        out.push({
          marker: "+",
          parts: paragraph.parts.filter((part) => part.type !== "remove"),
        });
    }
    return out;
  }, [before, after]);
  return (
    <div className="space-y-1.5" data-text-diff="">
      {lines.map((line, index) => (
        <div
          key={index}
          className="grid grid-cols-[14px_minmax(0,1fr)] gap-x-1.5"
          data-marker={line.marker || undefined}
        >
          <span
            className={cx(
              "text-center font-mono text-ui leading-[1.65] font-semibold select-none",
              line.marker === "+" ? "text-diff-add-ink" : "text-diff-remove-ink",
            )}
            aria-hidden="true"
          >
            {line.marker}
          </span>
          <p
            className={cx(
              "text-ui leading-[1.65] whitespace-pre-wrap wrap-anywhere",
              line.marker ? "text-ink" : "text-ink-soft",
            )}
          >
            {line.marker && (
              <span className="sr-only">
                {line.marker === "+" ? "Lagt til: " : "Fjernet: "}
              </span>
            )}
            <Parts parts={line.parts} />
          </p>
        </div>
      ))}
    </div>
  );
}

/** An old and a new drawing overlaid at one scale, with what changed. */
function GeometryDiff({ before, after }: { before: Project; after: Project }) {
  const change = geometryChange(before, after);
  const [oldPath, newPath] = overlayPaths([before, after], 320, 168);
  const kind = (type: "area" | "line") => (type === "area" ? "Område" : "Trasé");
  return (
    <div className="space-y-2">
      <svg
        viewBox="0 0 320 168"
        className="h-42 w-full max-w-110 rounded-lg border border-border bg-surface-subtle"
        role="img"
        aria-label="Kartendring"
      >
        <path
          d={oldPath}
          className={cx(
            "stroke-diff-remove-ink/80 [stroke-dasharray:5_4]",
            before.geometryType === "area" ? "fill-diff-remove/70" : "fill-none",
          )}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <path
          d={newPath}
          className={cx(
            "stroke-diff-add-ink",
            after.geometryType === "area" ? "fill-diff-add/70" : "fill-none",
          )}
          strokeWidth={2.5}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <i className="h-0.5 w-3.5 border-t-2 border-dashed border-diff-remove-ink/80" />
          Før
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="h-0.5 w-3.5 rounded bg-diff-add-ink" />
          Etter
        </span>
        <span className="tabular-nums text-ink-soft">
          {change.type[0] === change.type[1]
            ? kind(change.type[0])
            : `${kind(change.type[0])} → ${kind(change.type[1])}`}
          {" · "}
          {change.points[0]} → {change.points[1]} punkter
          {change.moved >= 10 && ` · flyttet ${formatDistance(change.moved)}`}
        </span>
      </p>
    </div>
  );
}

/** Old → new; a value left as it was (its source changed) stands plain. */
function ValueChange({
  before,
  after,
  children,
}: {
  before: string;
  after: string;
  /** After it: the source's change. */
  children?: ReactNode;
}) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1.5 wrap-anywhere">
      {before === after ? (
        <span className={cx(chip, "bg-surface-subtle text-ink-soft")}>{after}</span>
      ) : (
        <>
          {before !== "–" && (
            <>
              <del className={removedChip}>{before}</del>
              <ArrowRight
                size={14}
                className="shrink-0 text-muted"
                aria-label="til"
              />
            </>
          )}
          <ins className={addedChip}>{after}</ins>
        </>
      )}
      {children}
    </span>
  );
}

/**
 * A fact's source as a review shows it: its page's site, opening the page
 * (the whole address in its tooltip). In a diff's chip, the chip's colour.
 */
function SourceLink({
  href,
  fact,
  inChip = false,
}: {
  href: string;
  /** What it backs, as read out: "budsjett", "byggestart". */
  fact?: string;
  inChip?: boolean;
}) {
  const host = sourceHost(href);
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={inChip ? hostLinkFrame : hostLink}
      aria-label={fact ? `Kilde for ${fact}: ${host}` : `Kilde: ${host}`}
      data-tooltip={href}
      data-source-link=""
    >
      {host}
      <ArrowUpRight size={12} className="shrink-0" aria-hidden="true" />
    </a>
  );
}

/**
 * A source beside the value it backs: as it is when it stayed, else the
 * old one struck and the new one added.
 */
function SourceChange({
  before,
  after,
  fact,
}: {
  before?: string;
  after?: string;
  fact?: string;
}) {
  if (before === after)
    return after ? <SourceLink href={after} fact={fact} /> : null;
  return (
    <>
      {before && (
        <del className={removedChip}>
          <span className="sr-only">Kilde fjernet: </span>
          <SourceLink href={before} fact={fact} inChip />
        </del>
      )}
      {after && (
        <ins className={addedChip}>
          <span className="sr-only">Ny kilde: </span>
          <SourceLink href={after} fact={fact} inChip />
        </ins>
      )}
    </>
  );
}

/** Projects linked or unlinked, by title: those added, then those removed. */
function ListChange({ before, after }: { before: string[]; after: string[] }) {
  const { added: gained, removed: lost } = diffLists(before, after);
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1.5 wrap-anywhere">
      {gained.map((item) => (
        <ins key={`+${item}`} className={addedChip}>
          {item}
        </ins>
      ))}
      {lost.map((item) => (
        <del key={`-${item}`} className={removedChip}>
          {item}
        </del>
      ))}
    </span>
  );
}

/**
 * A programme's sections, by title: those added, those taken out, and those
 * moved, each with where it now stands.
 */
function OrderChange({ before, after }: { before: string[]; after: string[] }) {
  const { added: gained, removed: lost, moved } = diffOrder(before, after);
  const place = (item: string) => `${after.indexOf(item) + 1}. ${item}`;
  return (
    <span className="flex min-w-0 flex-col gap-1.5 wrap-anywhere" data-order-change="">
      {gained.length > 0 && (
        <span className="flex flex-wrap items-center gap-1.5" data-added="">
          {gained.map((item) => (
            <ins key={item} className={addedChip}>
              {place(item)}
            </ins>
          ))}
        </span>
      )}
      {lost.length > 0 && (
        <span className="flex flex-wrap items-center gap-1.5" data-removed="">
          {lost.map((item) => (
            <del key={item} className={removedChip}>
              {item}
            </del>
          ))}
        </span>
      )}
      {moved.length > 0 && (
        <span className="flex flex-wrap items-center gap-1.5" data-moved="">
          <span className="text-xs text-muted">Flyttet</span>
          {moved.map((item) => (
            <span key={item} className={cx(chip, "bg-surface-muted px-1.75 text-ink")}>
              {place(item)}
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

/** Pending photos are private, so they bypass the image optimizer. */
function Photos({ srcs }: { srcs: string[] }) {
  if (!srcs.length) return null;
  return (
    <ul className="grid list-none grid-cols-4 gap-2 p-0 max-sm:grid-cols-3">
      {srcs.map((src, index) => (
        <li
          key={src}
          className="relative aspect-4/3 overflow-hidden rounded-lg bg-surface-muted"
        >
          <Image
            src={src}
            alt={`Bilde ${index + 1}`}
            fill
            sizes="180px"
            unoptimized
            className="object-cover"
          />
        </li>
      ))}
    </ul>
  );
}

/** The photos after a correction, cover first; new and removed ones marked. */
function PhotoDiff({ before, after }: { before: Project; after: Project }) {
  const was = ownPhotos(before).map((photo) => photo.src);
  const now = ownPhotos(after).map((photo) => photo.src);
  const tiles = [
    ...now.map((src) => ({ src, state: was.includes(src) ? "kept" : "added" })),
    ...was
      .filter((src) => !now.includes(src))
      .map((src) => ({ src, state: "removed" })),
  ];
  const marks: Record<string, string | undefined> = {
    added: "Ny",
    removed: "Fjernet",
  };
  const badge = (index: number, state: string) =>
    [index === 0 && state !== "removed" && "Forside", marks[state]]
      .filter(Boolean)
      .join(" · ");
  return (
    <ul className="grid list-none grid-cols-4 gap-2 p-0 max-sm:grid-cols-3">
      {tiles.map(({ src, state }, index) => (
        <li
          key={src}
          className={cx(
            "relative aspect-4/3 overflow-hidden rounded-lg bg-surface-muted",
            state === "added" && "ring-2 ring-diff-add-ink",
            state === "removed" && "opacity-50 ring-2 ring-diff-remove-ink",
          )}
          data-photo={state}
        >
          <Image
            src={src}
            alt={`Bilde ${index + 1}`}
            fill
            sizes="180px"
            unoptimized
            className="object-cover"
          />
          {badge(index, state) && (
            <span className="absolute bottom-1 left-1 rounded-full bg-scrim/60 px-1.5 text-2xs font-semibold text-white">
              {badge(index, state)}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * A line of a timeline's change: new as a chip, gone struck, else its words
 * marked; its page after it.
 */
function LineChange({
  before,
  after,
  sourceBefore,
  sourceAfter,
}: {
  before?: string;
  after?: string;
  sourceBefore?: string;
  sourceAfter?: string;
}) {
  if (!after)
    return (
      <span className="flex min-w-0 flex-wrap items-center gap-1.5 wrap-anywhere">
        <del className={removedChip}>{before}</del>
        <span className="text-xs text-muted">fjernet</span>
      </span>
    );
  if (!before)
    return (
      <span className="flex min-w-0 flex-wrap items-center gap-1.5 wrap-anywhere">
        <ins className={cx(addedChip, "wrap-anywhere")}>{after}</ins>
        {sourceAfter && <SourceLink href={sourceAfter} />}
      </span>
    );
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5">
      {before !== after && (
        <span className="min-w-0 pt-0.5 text-ui leading-relaxed wrap-anywhere">
          <Parts parts={diffWords(before, after)} />
        </span>
      )}
      {before === after && (
        <span className="min-w-0 text-ui leading-relaxed text-ink-soft wrap-anywhere">
          {after}
        </span>
      )}
      <SourceChange before={sourceBefore} after={sourceAfter} />
    </span>
  );
}

/**
 * The timeline's change, only what changed: where the project stands; its
 * steps in order, those added, removed or redated marked and the one it's
 * in named; then each event, consultation, source and estimate changed,
 * on a line of its own with its words marked.
 */
function TimelineDiff({ before, after }: { before: Project; after: Project }) {
  const change = useMemo(() => timelineChanges(before, after), [before, after]);
  const rows: { key: string; label: string; body: ReactNode; consultation?: string }[] = [];
  if (change.standing)
    rows.push({
      key: "standing",
      label: "Status",
      body: <ValueChange before={change.standing[0]} after={change.standing[1]} />,
    });
  if (change.steps)
    rows.push({
      key: "steps",
      label: "Faser",
      body: (
        <ol className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1.5" data-timeline-steps="">
          {change.steps.map((step, index) => (
            <li key={index} className="flex items-center gap-1" data-step={step.state}>
              {index > 0 && (
                <ChevronRight size={12} className="shrink-0 text-muted" aria-hidden="true" />
              )}
              {step.state === "added" ? (
                <ins className={addedChip}>{step.text}</ins>
              ) : step.state === "removed" ? (
                <del className={removedChip}>{step.text}</del>
              ) : (
                <span
                  className={cx(
                    chip,
                    "bg-surface-subtle",
                    step.state === "changed" || step.now ? "text-ink" : "text-ink-soft",
                  )}
                >
                  {step.was ? (
                    <span>
                      <Parts parts={diffWords(step.was, step.text)} />
                    </span>
                  ) : (
                    step.text
                  )}
                </span>
              )}
              {step.now && <span className="text-xs font-medium text-muted">nå</span>}
              {step.sourceChanged ? (
                <SourceChange
                  before={step.sourceWas}
                  after={step.source}
                  fact={step.text.toLowerCase()}
                />
              ) : (
                step.source &&
                (step.state === "added" || step.state === "changed") && (
                  <SourceLink href={step.source} fact={step.text.toLowerCase()} />
                )
              )}
            </li>
          ))}
        </ol>
      ),
    });
  for (const line of change.lines)
    rows.push({
      key: `${line.kind} ${line.id}`,
      label: line.kind,
      body: (
        <LineChange
          before={line.before}
          after={line.after}
          sourceBefore={line.sourceBefore}
          sourceAfter={line.sourceAfter}
        />
      ),
      consultation:
        line.kind === "Høring"
          ? !line.before
            ? "added"
            : !line.after
              ? "removed"
              : "changed"
          : undefined,
    });
  if (!rows.length)
    return (
      <ValueChange
        before={fields.timeline.show(before)}
        after={fields.timeline.show(after)}
      />
    );
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2">
      {rows.map((row) => (
        <div key={row.key} className="contents" data-consultation-diff={row.consultation}>
          <dt className="pt-1 text-xs font-medium text-muted">{row.label}</dt>
          <dd className="min-w-0">{row.body}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The fields with a source of their own, by the key that holds it. */
const sourceKeys: Partial<
  Record<FieldId, "developerSource" | "budgetSource" | "plansSource">
> = {
  developer: "developerSource",
  budget: "budgetSource",
  plans: "plansSource",
};

const budgetValue = (project: Project) =>
  project.budget === undefined || Number.isNaN(project.budget)
    ? "–"
    : formatBudget(project.budget);

/** An earlier figure, as a review lists it. */
const budgetEstimate = (estimate: Estimate<number>) =>
  `${Number.isNaN(estimate.value) ? "?" : formatBudget(estimate.value)} i ${formatPhaseDate(estimate.date)}`;

/**
 * The budget's change: the figure with its source; then each earlier
 * estimate added, removed or given another source, with its own.
 */
function BudgetDiff({ before, after }: { before: Project; after: Project }) {
  const keyed = (project: Project) =>
    new Map(
      (project.budgetEstimates ?? []).map((estimate) => [
        `${estimate.date} ${estimate.value}`,
        { text: budgetEstimate(estimate), source: estimate.source || undefined },
      ]),
    );
  const was = keyed(before);
  const is = keyed(after);
  const estimates = [...new Set([...is.keys(), ...was.keys()])].filter(
    (key) =>
      was.get(key)?.text !== is.get(key)?.text ||
      was.get(key)?.source !== is.get(key)?.source,
  );
  const figure = (
    <ValueChange before={budgetValue(before)} after={budgetValue(after)}>
      <SourceChange
        before={before.budgetSource}
        after={after.budgetSource}
        fact="budsjett"
      />
    </ValueChange>
  );
  if (!estimates.length) return figure;
  const figureChanged =
    budgetValue(before) !== budgetValue(after) ||
    before.budgetSource !== after.budgetSource;
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2">
      {figureChanged && (
        <>
          <dt className="pt-1 text-xs font-medium text-muted">Nå</dt>
          <dd className="min-w-0">{figure}</dd>
        </>
      )}
      {estimates.map((key) => (
        <div key={key} className="contents">
          <dt className="pt-1 text-xs font-medium text-muted">Anslag</dt>
          <dd className="min-w-0">
            <LineChange
              before={was.get(key)?.text}
              after={is.get(key)?.text}
              sourceBefore={was.get(key)?.source}
              sourceAfter={is.get(key)?.source}
            />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * One field's change, as the queue shows it: long text as a diff, a
 * drawing as an overlay, photos marked, consultations one by one, a
 * programme's sections in order, the rest as old → new.
 */
export function FieldDiff({
  field,
  before,
  after,
}: {
  field: FieldId;
  before: Project;
  after: Project;
}) {
  const title = useProjectTitle();
  if (field === "description")
    return (
      <div className="space-y-1.5">
        <TextDiff before={before.description} after={after.description} />
        {(before.descriptionSource || after.descriptionSource) && (
          <p className="flex flex-wrap items-center gap-1.5 pl-5 text-xs text-muted">
            Kilde
            <SourceChange
              before={before.descriptionSource}
              after={after.descriptionSource}
              fact="beskrivelse"
            />
          </p>
        )}
      </div>
    );
  if (field === "budget") return <BudgetDiff before={before} after={after} />;
  const sourced = sourceKeys[field];
  if (sourced)
    return (
      <ValueChange
        before={fields[field].show({ ...before, [sourced]: undefined }, title)}
        after={fields[field].show({ ...after, [sourced]: undefined }, title)}
      >
        <SourceChange
          before={before[sourced]}
          after={after[sourced]}
          fact={fields[field].label.toLowerCase()}
        />
      </ValueChange>
    );
  if (field === "title")
    return (
      <p className="text-ui leading-relaxed wrap-anywhere">
        <Parts parts={diffWords(before.title, after.title)} />
      </p>
    );
  if (field === "geometry") return <GeometryDiff before={before} after={after} />;
  if (field === "images") return <PhotoDiff before={before} after={after} />;
  if (field === "crossSections")
    return (
      <SectionsDiff before={before.crossSections} after={after.crossSections} value={(old, next) => <ValueChange before={old} after={next} />} />
    );
  if (field === "mapDrawing")
    return <DrawingDiff before={before.mapDrawing} after={after.mapDrawing} was={drawnFor(before)} is={drawnFor(after)} value={(old, next) => <ValueChange before={old} after={next} />} />;
  if (field === "timeline") return <TimelineDiff before={before} after={after} />;
  if (field === "sections")
    return (
      <OrderChange
        before={(before.sections ?? []).map(title)}
        after={(after.sections ?? []).map(title)}
      />
    );
  if (field === "related")
    return (
      <ListChange
        before={(before.related ?? []).map(title)}
        after={(after.related ?? []).map(title)}
      />
    );
  return (
    <ValueChange
      before={fields[field].show(before, title)}
      after={fields[field].show(after, title)}
    />
  );
}

const changedIds = (changes: CorrectionChanges) =>
  fieldOrder.filter((id) =>
    fields[id].keys.some((key) => key !== "center" && key in changes),
  );

/** Where each fact's value is kept, beside its source's key. */
const sourcedValues = {
  description: ["description", "descriptionSource"],
  developer: ["developer", "developerSource"],
  budget: ["budget", "budgetSource"],
  plans: ["plans", "plansSource"],
} as const satisfies Partial<Record<RawInputField, readonly [keyof Project, keyof Project]>>;

/**
 * What an agent's research fills in, by name: "kilde for budsjett" where
 * it gives a fact's source and not the fact.
 */
function filledNames(read: { filled: RawInputField[]; patch: Partial<Project> }) {
  return joinNames(
    read.filled.map((field) => {
      const keys = field in sourcedValues ? sourcedValues[field as keyof typeof sourcedValues] : undefined;
      return keys && read.patch[keys[0]] === undefined && read.patch[keys[1]]
        ? `kilde for ${rawFieldNames[field]}`
        : rawFieldNames[field];
    }),
  );
}

/** The second line, before the date: what the suggestion is about. */
function summary(suggestion: Suggestion): string {
  if (suggestion.kind === "agent") {
    // Published by the agent: a change to a project, or a new project.
    if (suggestion.selfPublished) {
      const changed = suggestion.data.published;
      if (!changed) return categoryLabels(suggestion.project?.categories ?? []).join(", ") || "Nytt prosjekt";
      const ids: FieldId[] = changed.fields ?? ["geometry"];
      return ids.length === 1 && ids[0] === "geometry"
        ? "Tegning lagt til"
        : `Endret ${joinNames(ids.map((id) => fields[id].label.toLowerCase()))}`;
    }
    const read = readRawInput(suggestion.data.raw, blankProject);
    if ("error" in read) return read.error;
    return suggestion.projectId
      ? `Fyller ut ${filledNames(read)}`
      : categoryLabels(read.patch.categories ?? []).join(", ") || "Nytt prosjekt";
  }
  if (suggestion.kind === "update")
    return tipTitle(suggestion.data.text) || suggestion.data.text;
  if (suggestion.kind === "project") return categoryLabels(suggestion.data.project.categories).join(", ");
  const ids = changedIds(suggestion.data.changes);
  const applied = suggestion.data.applied;
  const appliedIds = applied
    ? ids.filter((id) =>
        fields[id].keys.some((key) => applied.includes(key as CorrectionKey)),
      )
    : undefined;
  return appliedIds && appliedIds.length !== ids.length
    ? `${appliedIds.length} av ${changeCount(ids.length)}`
    : changeCount(ids.length);
}

/** Per field: leave this change out of the approval, or take it back in. */
function FieldMenu({
  label,
  excluded,
  onExclude,
}: {
  label: string;
  excluded: boolean;
  onExclude: (excluded: boolean) => void;
}) {
  if (excluded)
    return (
      <button
        type="button"
        className={button(textTone, "-my-1 -mr-2 min-h-7 rounded-lg px-2 text-xs")}
        onClick={() => onExclude(false)}
      >
        <RotateCcw size={12} aria-hidden="true" />
        Ta med igjen
      </button>
    );
  return (
    <DropdownMenu>
      <DropdownTrigger
        className={cx(
          "-my-1 -mr-1.5 grid size-7 place-items-center rounded-md text-muted",
          "opacity-0 transition-opacity duration-150 group-hover/field:opacity-100 focus-visible:opacity-100",
          "hover:bg-ink/[0.05] hover:text-ink data-popup-open:bg-ink/[0.05] data-popup-open:opacity-100",
          "pointer-coarse:opacity-100 motion-reduce:transition-none",
        )}
        aria-label={`Valg for ${label.toLowerCase()}`}
      >
        <Ellipsis size={16} aria-hidden="true" />
      </DropdownTrigger>
      <DropdownPopup>
        <Menu.Item
          className={menuItem}
          onClick={() => onExclude(true)}
        >
          <CircleSlash size={16} aria-hidden="true" />
          Ikke ta med denne endringen
        </Menu.Item>
      </DropdownPopup>
    </DropdownMenu>
  );
}

/**
 * Fields changed, each as the queue shows it; in the queue each can be left
 * out of the approval from its menu.
 */
function ChangeList({
  ids,
  before,
  after,
  queue,
  excluded,
  onExclude,
  stale = () => false,
}: {
  ids: FieldId[];
  before: Project;
  after: Project;
  queue: boolean;
  excluded: FieldId[];
  onExclude: (field: FieldId, excluded: boolean) => void;
  /** Changed on the project since the suggestion was sent. */
  stale?: (field: FieldId) => boolean;
}) {
  return (
    <ul className="divide-y divide-border" aria-label="Endringer">
      {ids.map((field) => {
        const out = excluded.includes(field);
        return (
          <li
            key={field}
            className="group/field py-3 first:pt-1"
            data-field={field}
            data-excluded={out || undefined}
          >
            <div className="mb-1.5 flex min-h-6 items-center gap-2">
              <h3
                className={cx(
                  "text-xs font-medium",
                  out ? "text-muted line-through decoration-muted/60" : "text-ink",
                )}
              >
                {fields[field].label}
              </h3>
              {out && (
                <span className="text-2xs font-medium text-muted">Ikke med</span>
              )}
              {stale(field) && (
                <span
                  className="inline-flex items-center gap-1 text-2xs font-medium text-warning"
                  data-tooltip="Endret etter at forslaget ble sendt"
                >
                  <TriangleAlert size={12} aria-hidden="true" />
                  Endret siden
                </span>
              )}
              {queue && (
                <span className="ml-auto">
                  <FieldMenu
                    label={fields[field].label}
                    excluded={out}
                    onExclude={(next) => onExclude(field, next)}
                  />
                </span>
              )}
            </div>
            <div
              className={cx(
                "min-w-0 transition-opacity duration-150 motion-reduce:transition-none",
                out && "opacity-40 grayscale",
              )}
            >
              <FieldDiff field={field} before={before} after={after} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function CorrectionBody({
  suggestion,
  queue,
  excluded,
  onExclude,
}: {
  suggestion: Extract<Suggestion, { kind: "correction" }>;
  queue: boolean;
  excluded: FieldId[];
  onExclude: (field: FieldId, excluded: boolean) => void;
}) {
  const { data } = suggestion;
  // As read in the explorer, with the programme it's in.
  const { projects } = useCommunity();
  if (!suggestion.project) return null;
  const project = asListed(suggestion.project, projects);
  // The queue compares with the project as it is now; elsewhere, with how it
  // was when the suggestion was sent.
  const before = queue ? project : { ...project, ...data.base };
  const after = applyChanges(before, data.changes);
  return (
    <ChangeList
      ids={changedIds(data.changes)}
      before={before}
      after={after}
      queue={queue}
      excluded={excluded}
      onExclude={onExclude}
      stale={(field) =>
        queue &&
        fields[field].keys.some(
          (key) =>
            key in data.base &&
            JSON.stringify(data.base[key as CorrectionKey] ?? "") !==
              JSON.stringify(
                correctionValue(project, key as CorrectionKey) ?? "",
              ),
        )
      }
    />
  );
}

function PreviewMap({ project }: { project: Project }) {
  // A programme has no drawing of its own.
  if (project.programme || !project.geometry.length) return null;
  return (
    <div className="h-52 overflow-hidden rounded-lg border border-border max-md:h-44">
      <ProjectMap projects={[project]} city={project.city} compact frame />
    </div>
  );
}

function ProjectBody({
  project,
  address,
  editing,
  overrides,
  onChange,
}: {
  project: Project;
  /** Where its dot is, said in place of the drawing. */
  address?: string;
  editing: boolean;
  overrides: Overrides;
  onChange: (overrides: Overrides) => void;
}) {
  const title = useProjectTitle();
  // A programme has no timeline or drawing of its own, and is part of none.
  const facts: FieldId[] = project.programme
    ? ["place", "developer", "budget", "plans", "website", "sections", "related"]
    : [
        "timeline",
        "place",
        "developer",
        "budget",
        "plans",
        "website",
        "partOf",
        "related",
        "geometry",
      ];
  return (
    <div className="space-y-4">
      {editing ? (
        <>
          <label className={fieldLabel}>
            Prosjektnavn
            <input
              className={cx(input, "mt-1")}
              maxLength={160}
              value={overrides.title ?? project.title}
              onChange={(event) =>
                onChange({ ...overrides, title: event.target.value })
              }
            />
          </label>
          <label className={fieldLabel}>
            Beskrivelse
            <textarea
              className={cx(textarea, "mt-1")}
              maxLength={10_000}
              value={overrides.description ?? project.description}
              onChange={(event) =>
                onChange({ ...overrides, description: event.target.value })
              }
            />
          </label>
        </>
      ) : (
        <p className="text-ui leading-[1.65] whitespace-pre-wrap wrap-anywhere text-ink-soft">
          {project.description}
        </p>
      )}
      {project.descriptionSource && (
        <p className="-mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted">
          Kilde
          <SourceLink href={project.descriptionSource} fact="beskrivelse" />
        </p>
      )}
      <PreviewMap project={project} />
      <dl className="grid grid-cols-[104px_minmax(0,1fr)] text-ui leading-5 max-md:grid-cols-[88px_minmax(0,1fr)]">
        {facts
          // Links to other projects only when there are some.
          .filter(
            (id) =>
              ((id !== "partOf" &&
                id !== "related" &&
                id !== "sections" &&
                id !== "plans") ||
                fields[id].show(project) !== "–") &&
              // An agent's project, to be drawn by the moderator.
              (id !== "geometry" || project.geometry.length > 0),
          )
          .map((id) => (
          <div key={id} className="contents">
            <dt className="border-t border-border py-1.5 text-muted">
              {id === "geometry" && address ? "Adresse" : fields[id].label}
            </dt>
            <dd className="border-t border-border py-1.5 pl-3 font-medium wrap-anywhere">
              {id === "geometry" && address ? (
                address
              ) : (
                <FactValue id={id} project={project} title={title} />
              )}
            </dd>
          </div>
        ))}
      </dl>
      {project.crossSections?.length || project.mapDrawing ? <StreetShown sections={project.crossSections} drawing={project.mapDrawing} where={drawnFor(project)} /> : null}
      <Photos srcs={projectPhotos(project).map((photo) => photo.src)} />
    </div>
  );
}

/**
 * A fact of a project as a review reads it, each value with its source
 * beside it to open; the timeline step by step.
 */
function FactValue({
  id,
  project,
  title,
}: {
  id: FieldId;
  project: Project;
  title: (id: string) => string;
}) {
  if (id === "timeline") return <TimelineFacts project={project} />;
  if (id === "website" && project.website)
    return <SourceLink href={project.website} fact="nettside" />;
  if (id === "budget")
    return (
      <span className="block space-y-0.5">
        <span className="flex flex-wrap items-center gap-x-2">
          {budgetValue(project)}
          {project.budgetSource && (
            <SourceLink href={project.budgetSource} fact="budsjett" />
          )}
        </span>
        {(project.budgetEstimates ?? []).map((estimate) => (
          <span
            key={`${estimate.date} ${estimate.value}`}
            className="flex flex-wrap items-center gap-x-2 font-normal text-ink-soft"
          >
            {budgetEstimate(estimate)}
            {estimate.source && <SourceLink href={estimate.source} />}
          </span>
        ))}
      </span>
    );
  const sourced = sourceKeys[id];
  if (sourced && project[sourced])
    return (
      <span className="flex flex-wrap items-center gap-x-2">
        {fields[id].show({ ...project, [sourced]: undefined }, title)}
        <SourceLink href={project[sourced]} fact={fields[id].label.toLowerCase()} />
      </span>
    );
  return fields[id].show(project, title);
}

/**
 * A timeline as a review reads it: where the project stands, then each
 * step on a line of its own with the page that dates it, then the events,
 * consultations and earlier completion years, each with its page.
 */
function TimelineFacts({ project }: { project: Project }) {
  const labels = stepLabels(project.timeline);
  const now = nowIndex(project.timeline);
  const events = timelineEvents(project);
  const line = "flex flex-wrap items-center gap-x-2";
  return (
    <span className="block space-y-0.5" data-timeline-facts="">
      <span className="block">{standingLabel(standing(project.timeline))}</span>
      <ol className="list-none p-0 font-normal text-ink-soft">
        {project.timeline.map((step, index) => (
          <li key={step.id} className={line} data-step={step.phase}>
            <span className={cx(index === now && "font-medium text-ink")}>
              {[labels[index], step.date && formatPhaseDate(step.date)]
                .filter(Boolean)
                .join(" ")}
            </span>
            {index === now && (
              <span className="text-xs font-medium text-muted">nå</span>
            )}
            {step.source && (
              <SourceLink href={step.source} fact={labels[index].toLowerCase()} />
            )}
          </li>
        ))}
      </ol>
      {events.length > 0 && (
        <ul className="list-none p-0 font-normal text-ink-soft">
          {events.map((event) => (
            <li key={event.id} className={line} data-event="">
              <span>
                {event.consultation
                  ? `${consultationSummary(event)}, åpnet ${formatEventDate(event.date)}`
                  : `${event.title} ${formatPhaseDate(event.date)}`}
              </span>
              {event.sourceUrl && (
                <SourceLink href={event.sourceUrl} fact={event.title.toLowerCase()} />
              )}
            </li>
          ))}
        </ul>
      )}
      {(project.yearEstimates ?? []).map((estimate) => (
        <span
          key={`${estimate.date} ${estimate.value}`}
          className={cx(line, "font-normal text-ink-soft")}
        >
          Ferdig {estimate.value} ifølge anslag fra {formatPhaseDate(estimate.date)}
          {estimate.source && <SourceLink href={estimate.source} />}
        </span>
      ))}
    </span>
  );
}

function Warnings({ warnings }: { warnings: string[] }) {
  return warnings.map((warning) => (
    <p key={warning} className="flex items-start gap-1.5 text-xs text-warning">
      <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
      {warning}
    </p>
  ));
}

/**
 * An agent's research: a change as what it changes of the project, to be
 * approved here; a new project as it reads, without a drawing, for "Åpne i
 * editor" to take from there.
 */
function AgentBody({
  suggestion,
  change,
  placed,
  queue,
  excluded,
  onExclude,
}: {
  suggestion: Extract<Suggestion, { kind: "agent" }>;
  change: AgentChange | { error: string } | null;
  placed: AgentProject | null;
  queue: boolean;
  excluded: FieldId[];
  onExclude: (field: FieldId, excluded: boolean) => void;
}) {
  const { projects } = useCommunity();
  const drawing = <DrawingNote data={suggestion.data} />;
  if (change) {
    if ("error" in change)
      return <p className="text-ui text-danger">{change.error}</p>;
    const { project: after } = appliedAgentChange(change, change.ids);
    return (
      <div className="space-y-3">
        {drawing}
        {change.ids.length ? (
          <ChangeList
            ids={change.ids}
            before={change.before}
            after={after}
            queue={queue}
            excluded={excluded}
            onExclude={onExclude}
          />
        ) : (
          <p className="text-ui text-ink-soft">
            Prosjektet har allerede det agenten fant.
          </p>
        )}
        {change.invalid.length > 0 && (
          <Warnings
            warnings={[
              `Må rettes i editoren: ${joinNames(change.invalid.map((id) => fields[id].label.toLowerCase()))}`,
            ]}
          />
        )}
        <Warnings warnings={change.warnings} />
      </div>
    );
  }
  if (placed)
    return (
      <div className="space-y-3">
        {drawing}
        <ProjectBody
          project={placed.project}
          address={placed.address}
          editing={false}
          overrides={{}}
          onChange={() => {}}
        />
        {queue && placed.invalid.length > 0 && (
          <Warnings
            warnings={[
              `Må rettes i editoren: ${joinNames(placed.invalid.map((id) => fields[id].label.toLowerCase()))}`,
            ]}
          />
        )}
        <Warnings warnings={placed.warnings} />
      </div>
    );
  const read = readRawInput(suggestion.data.raw, blankProject, projects);
  if ("error" in read)
    return <p className="text-ui text-danger">{read.error}</p>;
  return (
    <div className="space-y-3">
      {drawing}
      {suggestion.projectId ? (
        <p className="text-ui text-ink-soft">
          Fyller ut {filledNames(read)}.
        </p>
      ) : (
        <ProjectBody
          project={finalize({ ...blankProject, ...read.patch } as Project)}
          editing={false}
          overrides={{}}
          onChange={() => {}}
        />
      )}
      <Warnings warnings={read.warnings} />
    </div>
  );
}

const gradeLabels: Record<AgentDrawingInfo["grade"], string> = {
  sure: "Sikker",
  likely: "Sannsynlig",
  rough: "Skisse",
};

/**
 * How an agent's drawing was made, and how far the research script trusted
 * it; why it wasn't published at once, if it was meant to be.
 */
function DrawingNote({ data }: { data: AgentData }) {
  const { drawing, held } = data;
  if (!drawing && !held?.length) return null;
  return (
    <div className="space-y-1.5" data-drawing-note="">
      {drawing && (
        <p className="text-ui leading-5 text-ink-soft">
          <span className="font-medium text-ink">Tegning · {gradeLabels[drawing.grade]}:</span>{" "}
          {drawing.how}
        </p>
      )}
      <Warnings
        warnings={[
          ...(drawing?.grade === "rough" ? ["En skisse: tegn prosjektet i editoren"] : []),
          ...(drawing?.issues ?? []),
          ...(held?.length ? [`Ble ikke publisert: ${held.join("; ")}`] : []),
        ]}
      />
    </div>
  );
}

/**
 * What the agent published without review, as it stands now: the project
 * and its drawing, for a moderator to look over.
 */
function PublishedBody({
  suggestion,
}: {
  suggestion: Extract<Suggestion, { kind: "agent" }>;
}) {
  const { projects } = useCommunity();
  const current = suggestion.project;
  const changed = suggestion.data.published;
  // A change: what it replaced, and the project as it stands.
  const ids = changed?.fields?.filter((id) => id !== "geometry") ?? [];
  return (
    <div className="space-y-3">
      <DrawingNote data={suggestion.data} />
      {current && changed && ids.length ? (
        <ChangeList
          ids={changed.fields ?? ids}
          before={asListed(unpublished(current, changed.base), projects)}
          after={asListed(current, projects)}
          queue={false}
          excluded={[]}
          onExclude={() => {}}
        />
      ) : current ? (
        <ProjectBody
          project={asListed(current, projects)}
          editing={false}
          overrides={{}}
          onChange={() => {}}
        />
      ) : (
        <p className="text-ui text-ink-soft">Prosjektet finnes ikke lenger.</p>
      )}
    </div>
  );
}

function TipBody({
  suggestion,
  queue,
  editing,
  overrides,
  onChange,
}: {
  suggestion: Extract<Suggestion, { kind: "update" }>;
  queue: boolean;
  editing: boolean;
  overrides: Overrides;
  onChange: (overrides: Overrides) => void;
}) {
  const { data } = suggestion;
  let host = data.sourceUrl;
  try {
    host = new URL(data.sourceUrl).hostname.replace(/^www\./, "");
  } catch {}
  return (
    <div className="space-y-3">
      {queue && (
        <label className={fieldLabel}>
          Overskrift
          <input
            className={cx(input, "mt-1 font-medium")}
            maxLength={200}
            value={overrides.title ?? tipTitle(data.text)}
            onChange={(event) =>
              onChange({ ...overrides, title: event.target.value })
            }
          />
        </label>
      )}
      {editing ? (
        <label className={fieldLabel}>
          Tekst
          <textarea
            className={cx(textarea, "mt-1")}
            maxLength={10_000}
            value={overrides.text ?? data.text}
            onChange={(event) =>
              onChange({ ...overrides, text: event.target.value })
            }
          />
        </label>
      ) : (
        <p className="text-ui leading-[1.65] whitespace-pre-wrap wrap-anywhere text-ink-soft">
          {data.text}
        </p>
      )}
      <a
        href={data.sourceUrl}
        target="_blank"
        rel="noreferrer"
        className="inline-flex min-h-7 items-center gap-1 text-ui font-medium text-accent hover:underline hover:underline-offset-4"
      >
        {host}
        <ArrowUpRight size={14} aria-hidden="true" />
      </a>
      {data.image && <Photos srcs={[data.image]} />}
    </div>
  );
}

/** Who sent it, and their note quoted quietly under the name. */
function Byline({
  author,
  note,
  agent = false,
}: {
  author: string;
  note: string;
  agent?: boolean;
}) {
  const by = agent ? author : `@${author}`;
  const avatar = agent ? (
    <span className="grid size-5 shrink-0 place-items-center rounded-full bg-surface-muted text-ink-soft">
      <Bot size={12} aria-hidden="true" />
    </span>
  ) : (
    <ProfileAvatar name={author} className="size-5 text-2xs" />
  );
  if (!note)
    return (
      <p className="flex items-center gap-2 text-xs text-muted">
        {avatar}
        {by}
      </p>
    );
  return (
    <figure className="space-y-1">
      <figcaption className="flex items-center gap-2 text-xs text-muted">
        {avatar}
        <span>
          {by} <span className="sr-only">skriver</span>
        </span>
      </figcaption>
      <blockquote className="border-l-2 border-border-strong pl-2.5 text-ui leading-relaxed whitespace-pre-wrap wrap-anywhere text-ink-soft">
        {note}
      </blockquote>
    </figure>
  );
}

/**
 * What an agent made of a suggestion waiting: what it filled in of a
 * member's new project, and its assessment, quoted as its note is.
 */
function AgentMarksNote({ suggestion }: { suggestion: Suggestion }) {
  const { agentReview, agentEdited } = suggestion;
  if (!agentReview && !agentEdited) return null;
  const note = [
    agentEdited &&
      `Fylte ut ${joinNames(agentEdited.fields)}.${agentEdited.how ? ` Tegning: ${agentEdited.how}` : ""}`,
    agentReview?.text,
  ]
    .filter(Boolean)
    .join("\n\n");
  return (
    <div data-agent-marks="">
      <Byline author="Agent" note={note} agent />
    </div>
  );
}

/** The row's actions: 36px as drawn, 44px to touch. */
const actionSize = "min-h-9 rounded-lg px-3 text-ui";
const quietAction = cx(
  button(textTone, "min-h-8 rounded-lg px-1.5 text-ui"),
  "relative after:absolute after:inset-x-0 after:-inset-y-1.5",
);

function SuggestionRow({
  suggestion,
  section,
  expanded,
  held,
  onToggle,
  onReview,
}: {
  suggestion: Suggestion;
  section: Section;
  expanded: boolean;
  /** Come back from a review that failed: as it was left. */
  held?: RowEdits;
  onToggle: () => void;
  onReview: Review;
}) {
  const bodyId = useId();
  const openProject = use(OpenProject);
  const openResearch = use(OpenResearch);
  const agent = suggestion.kind === "agent";
  const { projects, mutate, editProject } = useCommunity();
  const queue = section === "queue";
  // Published by the agent: looked over, or taken back.
  const published = section === "published";
  // The body mounts on first open and stays, so closing can animate.
  const [mounted, setMounted] = useState(expanded);
  if (expanded && !mounted) setMounted(true);
  const [editing, setEditing] = useState(held?.editing ?? false);
  const [overrides, setOverrides] = useState<Overrides>(held?.overrides ?? {});
  const [excluded, setExcluded] = useState<FieldId[]>(held?.excluded ?? []);
  const [reason, setReason] = useState(held?.reason ?? "");
  const [rejecting, setRejecting] = useState(Boolean(held?.reason));
  const edits: RowEdits = { editing, overrides, excluded, reason };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const reasonRef = useRef<HTMLInputElement>(null);
  const linked =
    suggestion.projectId &&
    (suggestion.kind !== "project" || suggestion.status === "approved");
  // An agent's change to a project waiting: approved here, as the editor
  // would save it. A new project needs drawing, in the editor.
  const record = suggestion.kind === "agent" && queue ? suggestion.project : undefined;
  const raw = suggestion.kind === "agent" ? suggestion.data.raw : "";
  const agentChange = useMemo(
    () => (mounted && record ? readAgentChange(raw, record, projects) : null),
    [mounted, record, raw, projects],
  );
  // A new project an agent placed on its address, or drew: approved here
  // as it is, but a sketch, which is drawn in the editor.
  const sketch = suggestion.kind === "agent" && suggestion.data.drawing?.grade === "rough";
  const placed = useMemo(
    () =>
      mounted && suggestion.kind === "agent" && !suggestion.projectId && !sketch
        ? readAgentProject(raw, projects)
        : null,
    [mounted, suggestion, raw, projects, sketch],
  );
  const changeIds =
    suggestion.kind === "correction"
      ? changedIds(suggestion.data.changes)
      : agentChange && !("error" in agentChange)
        ? agentChange.ids
        : [];
  const included = changeIds.filter((id) => !excluded.includes(id));
  const blocked = placed
    ? placed.invalid.length > 0
    : agentChange && !("error" in agentChange)
      ? included.some((id) => agentChange.invalid.includes(id))
      : Boolean(agentChange);
  const onExclude = (field: FieldId, out: boolean) =>
    setExcluded((current) =>
      out ? [...current, field] : current.filter((item) => item !== field),
    );

  useEffect(() => {
    if (rejecting) reasonRef.current?.focus();
  }, [rejecting]);

  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (failure) {
      setError(errorMessage(failure, "Kunne ikke behandle forslaget."));
      setBusy(false);
    }
  }
  function approve() {
    if (placed) {
      const { project } = placed;
      return void run(() =>
        onReview(
          { action: "approve", id: suggestion.id, projectId: project.id },
          edits,
          () =>
            mutate({
              action: "project",
              project,
              create: true,
              membership: Boolean(project.partOf),
            }),
        ),
      );
    }
    if (agentChange && !("error" in agentChange)) {
      const { project, membership } = appliedAgentChange(agentChange, included);
      return void run(() =>
        onReview(
          { action: "approve", id: suggestion.id, projectId: project.id },
          edits,
          () =>
            // Read into the project as it is now, which may have moved on
            // since the list was: only what the agent found changes.
            editProject(
              project.id,
              (current) => {
                const change = readAgentChange(raw, current, projects);
                if ("error" in change) throw new Error(change.error);
                return appliedAgentChange(change, included).project;
              },
              membership,
            ),
        ),
      );
    }
    const edited = Object.fromEntries(
      Object.entries(overrides).filter(([, value]) => value?.trim()),
    );
    void run(() =>
      onReview({
        action: "approve",
        id: suggestion.id,
        ...edited,
        ...(suggestion.kind === "update" && {
          title: overrides.title?.trim() || tipTitle(suggestion.data.text),
        }),
        ...(suggestion.kind === "correction" && {
          keys: included.flatMap((id) => fields[id].keys) as CorrectionKey[],
        }),
      }, edits),
    );
  }
  const reject = () =>
    void run(() =>
      onReview({ action: published ? "unpublish" : "reject", id: suggestion.id, reason }, edits),
    );
  const confirm = () => void run(() => onReview({ action: "confirm", id: suggestion.id }, edits));
  // Approved here, or (a new project from an agent) drawn in the editor.
  const inEditor = agent && !record && !placed;
  const canEdit = queue && (suggestion.kind === "project" || suggestion.kind === "update");

  return (
    <article
      aria-labelledby={`${bodyId}-title`}
      data-suggestion={suggestion.kind}
      data-expanded={expanded || undefined}
      className={listRow}
    >
      <button
        type="button"
        className={rowToggle}
        aria-expanded={expanded}
        aria-controls={bodyId}
        onClick={onToggle}
        data-row-toggle=""
      >
        <KindIcon kind={suggestion.kind} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span
              id={`${bodyId}-title`}
              className="min-w-0 truncate text-item text-ink"
            >
              {suggestion.title}
            </span>
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
            <span className="min-w-0 truncate" data-summary="">
              {summary(suggestion)}
            </span>
            <span aria-hidden="true">·</span>
            <RelativeTime date={suggestion.createdAt} className="shrink-0" />
          </span>
          {suggestion.status === "rejected" && suggestion.reason && (
            <span className="truncate text-xs text-danger">
              {suggestion.byAgent ? `Agent: ${suggestion.reason}` : suggestion.reason}
            </span>
          )}
        </span>
        {!queue && !published && <StatusBadge status={suggestion.status} />}
        <ChevronDown
          size={16}
          aria-hidden="true"
          className={cx(
            "shrink-0 text-muted transition-transform duration-280 ease-out-soft motion-reduce:transition-none",
            expanded && "rotate-180",
          )}
        />
      </button>
      {/* Height animates through the grid track, so nothing is measured. */}
      <div
        id={bodyId}
        className={cx(
          "grid transition-[grid-template-rows,opacity,visibility] duration-280 ease-out-soft motion-reduce:transition-none",
          expanded
            ? "visible grid-rows-[1fr] opacity-100"
            : "invisible grid-rows-[0fr] opacity-0",
        )}
        inert={!expanded}
        data-row-body=""
      >
        <div className="min-h-0 overflow-hidden">
          {mounted && (
            <div className="space-y-4 pt-1 pb-3 pl-11 max-md:pl-0">
              <Byline
                author={suggestion.author}
                note={suggestion.note}
                agent={agent}
              />
              <AgentMarksNote suggestion={suggestion} />
              {suggestion.kind === "project" && (
                <ProjectBody
                  project={suggestion.data.project}
                  editing={queue && editing}
                  overrides={overrides}
                  onChange={setOverrides}
                />
              )}
              {suggestion.kind === "correction" && (
                <CorrectionBody
                  suggestion={suggestion}
                  queue={queue}
                  excluded={excluded}
                  onExclude={onExclude}
                />
              )}
              {suggestion.kind === "agent" &&
                (suggestion.selfPublished ? (
                  <PublishedBody suggestion={suggestion} />
                ) : (
                  <AgentBody
                    suggestion={suggestion}
                    change={agentChange}
                    placed={placed}
                    queue={queue}
                    excluded={excluded}
                    onExclude={onExclude}
                  />
                ))}
              {suggestion.kind === "update" && (
                <TipBody
                  suggestion={suggestion}
                  queue={queue}
                  editing={queue && editing}
                  overrides={overrides}
                  onChange={setOverrides}
                />
              )}
              {error && (
                <p role="alert" className="text-ui text-danger">
                  {error}
                </p>
              )}
              {(queue || published) && rejecting ? (
                <div className="flex flex-wrap items-center gap-2" data-reject="">
                  <input
                    ref={reasonRef}
                    className={cx(input, "min-w-0 flex-1 basis-60")}
                    aria-label="Begrunnelse"
                    placeholder="Begrunnelse (valgfritt)"
                    maxLength={300}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") reject();
                      // Out of the reason, not of the whole panel.
                      if (event.key === "Escape") {
                        event.preventDefault();
                        event.stopPropagation();
                        setRejecting(false);
                      }
                    }}
                  />
                  <div className="ml-auto flex gap-2">
                    <button
                      type="button"
                      className={cx(button(secondaryTone, actionSize), tallReach)}
                      onClick={() => setRejecting(false)}
                    >
                      Avbryt
                    </button>
                    <button
                      type="button"
                      className={cx(filledButton(dangerTone, actionSize), tallReach)}
                      disabled={busy}
                      onClick={reject}
                    >
                      {!published
                        ? "Avvis forslag"
                        : suggestion.kind === "agent" && suggestion.data.published
                          ? "Angre endringen"
                          : "Avpubliser prosjektet"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="-ml-1.5 flex flex-wrap items-center gap-1">
                  {canEdit && (
                    <button
                      type="button"
                      className={quietAction}
                      aria-pressed={editing}
                      onClick={() => setEditing(!editing)}
                    >
                      <Pencil size={14} aria-hidden="true" />
                      {editing ? "Ferdig" : "Rediger"}
                    </button>
                  )}
                  {queue && agent && (record || placed) && openResearch && (
                    // To draw or adjust it before saving, which approves it.
                    <button
                      type="button"
                      className={quietAction}
                      onClick={() =>
                        openResearch(suggestion.id, raw, suggestion.projectId)
                      }
                    >
                      <Pencil size={14} aria-hidden="true" />
                      Åpne i editor
                    </button>
                  )}
                  {linked &&
                    (openProject ? (
                      <button
                        type="button"
                        className={cx(openLink, "px-1.5")}
                        data-press=""
                        onClick={() => openProject(suggestion.projectId!)}
                      >
                        Åpne prosjekt
                        <ArrowRight size={14} aria-hidden="true" />
                      </button>
                    ) : (
                      // A full load: the explorer opens projects from their URL.
                      <a
                        href={projectHref(
                          suggestion.projectId!,
                          projects.find((item) => item.id === suggestion.projectId)?.slug,
                        )}
                        className={cx(openLink, "px-1.5")}
                      >
                        Åpne prosjekt
                        <ArrowRight size={14} aria-hidden="true" />
                      </a>
                    ))}
                  {published && (
                    <div className="ml-auto flex items-center gap-2">
                      <button
                        type="button"
                        className={cx(button(secondaryTone, actionSize), tallReach)}
                        disabled={busy}
                        onClick={() => setRejecting(true)}
                      >
                        Avpubliser
                      </button>
                      <button
                        type="button"
                        className={cx(filledButton(primaryTone, actionSize), tallReach)}
                        disabled={busy}
                        onClick={confirm}
                      >
                        <Check size={16} aria-hidden="true" />
                        Ser bra ut
                      </button>
                    </div>
                  )}
                  {queue && (
                    <div className="ml-auto flex items-center gap-2">
                      <button
                        type="button"
                        className={cx(button(secondaryTone, actionSize), tallReach)}
                        disabled={busy}
                        onClick={() => setRejecting(true)}
                      >
                        Avvis
                      </button>
                      {inEditor ? (
                        // Drawn and saved in the editor, which approves it.
                        <button
                          type="button"
                          className={cx(filledButton(primaryTone, actionSize), tallReach)}
                          disabled={busy || !openResearch}
                          onClick={() =>
                            openResearch?.(suggestion.id, raw, suggestion.projectId)
                          }
                        >
                          <Pencil size={14} aria-hidden="true" />
                          Åpne i editor
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={cx(filledButton(primaryTone, actionSize), tallReach)}
                          disabled={
                            busy ||
                            blocked ||
                            ((suggestion.kind === "correction" ||
                              (agent && !placed)) &&
                              !included.length)
                          }
                          onClick={approve}
                        >
                          <Check size={16} aria-hidden="true" />
                          Godkjenn
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

/** j / k (or arrow keys) move between rows; Enter opens one. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const target = event.target as HTMLElement;
  if (!target.matches("[data-row-toggle]")) return;
  const step =
    event.key === "j" || event.key === "ArrowDown"
      ? 1
      : event.key === "k" || event.key === "ArrowUp"
        ? -1
        : 0;
  if (!step) return;
  const toggles = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>("[data-row-toggle]"),
  );
  const next = toggles[toggles.indexOf(target) + step];
  if (!next) return;
  event.preventDefault();
  next.focus();
}

/**
 * Forslag, the moderators' panel in the explorer's sidebar: what waits, what
 * agents published, Ettersyn's projects, then what's been handled. It loads
 * itself.
 */
export default function SuggestionList({
  onOpenProject,
  onEditProject,
  onOpenResearch,
  onChange,
}: {
  onOpenProject?: (projectId: string) => void;
  /** Opens a project in edit mode, from Ettersyn. */
  onEditProject?: (projectId: string) => void;
  /** Opens an agent's research in the editor (see `OpenResearch`). */
  onOpenResearch?: OpenResearchFn;
  /** After a review, which changes what the explorer shows. */
  onChange?: () => void;
}) {
  const [lists, setLists] = useState<SuggestionLists | null>(null);
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    let current = true;
    loadSuggestions()
      .then((next) => {
        if (!current) return;
        setLists(next);
        onChange?.();
      })
      .catch((error) => {
        if (current)
          setLoadError(errorMessage(error, "Kunne ikke hente forslagene."));
      });
    return () => {
      current = false;
    };
    // Loads once, when the panel opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Moderators: Ettersyn's projects, under the queue.
  const [checks, setChecks] = useState<CheckQueueRow[] | null>(null);
  const [checksError, setChecksError] = useState("");
  useEffect(() => {
    let current = true;
    apiRequest<CheckQueueRow[]>("/api/checks")
      .then((next) => {
        if (current) setChecks(next);
      })
      .catch((error) => {
        if (current)
          setChecksError(errorMessage(error, "Kunne ikke hente ettersynet."));
      });
    return () => {
      current = false;
    };
  }, []);
  // One row open at a time, across the list's groups.
  const [openId, setOpenId] = useState<string | null>(null);
  const toggle = (id: string) => setOpenId(openId === id ? null : id);
  const listRef = useRef<HTMLDivElement>(null);
  const queue = lists?.queue ?? [];
  const published = lists?.published ?? [];
  const handled = lists?.handled ?? [];

  // Reviews still on their way: the row has left the queue, and a list
  // the server sends back meanwhile doesn't bring it back.
  const reviewing = useRef(new Set<string>());

  // What rows held that a failed review brought back, by suggestion.
  const [held, setHeld] = useState<Record<string, RowEdits>>({});

  async function review(
    mutation: SuggestionMutation,
    edits: RowEdits,
    before?: () => Promise<void>,
  ) {
    const toggles = Array.from(
      listRef.current?.querySelectorAll<HTMLElement>("[data-row-toggle]") ?? [],
    );
    const index = toggles.findIndex((toggle) =>
      toggle.closest("article")?.contains(document.activeElement),
    );
    const id = "id" in mutation ? mutation.id : "";
    // The group it leaves: the queue, or what the agent published.
    const group: "queue" | "published" = published.some((item) => item.id === id)
      ? "published"
      : "queue";
    const list = group === "queue" ? queue : published;
    const at = list.findIndex((suggestion) => suggestion.id === id);
    const send = async () => {
      await before?.();
      return apiRequest<SuggestionLists>("/api/suggestions", {
        method: "POST",
        body: JSON.stringify(mutation),
      });
    };
    const done = {
      approve: "Forslaget er godkjent",
      reject: "Forslaget er avvist",
      confirm: "Merket som sett over",
      unpublish: "Prosjektet er avpublisert",
      submit: "",
    }[mutation.action];
    // Keyboard reviews carry on with the next suggestion.
    const refocus = () =>
      requestAnimationFrame(() => {
        const rows =
          listRef.current?.querySelectorAll<HTMLElement>("[data-row-toggle]");
        if (rows?.length && index >= 0)
          rows[Math.min(index, rows.length - 1)].focus();
      });
    if (at < 0) {
      setLists(await send());
      onChange?.();
      notify(done);
      refocus();
      return;
    }
    // From the queue: the row leaves at once and the next one opens, while
    // the review is sent.
    const suggestion = list[at];
    const following = list[at + 1] ?? list[at - 1];
    reviewing.current.add(id);
    setLists((current) =>
      current && {
        ...current,
        [group]: current[group]?.filter((item) => item.id !== id),
      },
    );
    setOpenId((open) => (open === id ? (following?.id ?? null) : open));
    refocus();
    try {
      const next = await send();
      reviewing.current.delete(id);
      setLists({
        ...next,
        queue: next.queue?.filter((item) => !reviewing.current.has(item.id)),
        published: next.published?.filter((item) => !reviewing.current.has(item.id)),
      });
      onChange?.();
      // Said once it is: a row that comes back wasn't.
      notify(done);
    } catch (failure) {
      reviewing.current.delete(id);
      setHeld((current) => ({ ...current, [id]: edits }));
      setLists((current) => {
        const items = current?.[group];
        if (!current || !items || items.some((item) => item.id === id))
          return current;
        const restored = [...items];
        restored.splice(Math.min(at, restored.length), 0, suggestion);
        return { ...current, [group]: restored };
      });
      setOpenId(id);
      notify(errorMessage(failure, "Kunne ikke behandle forslaget."), {
        error: true,
      });
    }
  }

  const rows = (items: Suggestion[], section: Section) => (
    <ul className="list-none divide-y divide-border p-0">
      {items.map((suggestion) => (
        <li key={suggestion.id}>
          <SuggestionRow
            suggestion={suggestion}
            section={section}
            expanded={openId === suggestion.id}
            held={held[suggestion.id]}
            onToggle={() => toggle(suggestion.id)}
            onReview={review}
          />
        </li>
      ))}
    </ul>
  );

  // One list, what waits first: the queue, then Ettersyn's
  // projects, then (folded) what's been handled. Empty groups leave out.
  const settled = checks !== null || Boolean(checksError);
  const clear = !queue.length && !published.length && checks?.length === 0;
  const body = !lists ? (
    <LoadingState className="min-h-40" error={loadError}>
      Henter forslag …
    </LoadingState>
  ) : (
    <div ref={listRef} onKeyDown={moveFocus}>
      {queue.length > 0 && (
        <ReviewSection
          id="queue"
          title="Til behandling"
          icon={Inbox}
          tone="text-accent"
          count={queue.length}
        >
          {rows(queue, "queue")}
        </ReviewSection>
      )}
      {published.length > 0 && (
        <ReviewSection
          id="published"
          title="Publisert av agent"
          icon={Bot}
          tone="text-accent"
          count={published.length}
        >
          {rows(published, "published")}
        </ReviewSection>
      )}
      {settled && !queue.length && !published.length && !clear && (
        <p className="pt-1 pb-3 text-ui text-muted" data-queue-empty="">
          Ingen forslag venter.
        </p>
      )}
      {checks ? (
        <CheckQueue
          rows={checks}
          onRows={setChecks}
          openId={openId?.startsWith("check:") ? openId.slice(6) : null}
          onToggle={(id) => toggle(`check:${id}`)}
          onOpenProject={onOpenProject}
          onEditProject={onEditProject}
          onChange={onChange}
        />
      ) : (
        <LoadingState className="min-h-24" error={checksError}>
          Henter ettersyn …
        </LoadingState>
      )}
      {clear && (
        <EmptyState
          level={2}
          className="py-14"
          icon={<Check size={24} />}
          title="Alt er gjennomgått"
          description="Ingen forslag venter, og ingen prosjekter må sjekkes."
        />
      )}
      {settled && handled.length > 0 && (
        <ReviewSection
          id="handled"
          title="Behandlet"
          icon={History}
          count={handled.length}
          defaultOpen={false}
        >
          {rows(handled, "handled")}
        </ReviewSection>
      )}
    </div>
  );
  return (
    <OpenProject value={onOpenProject ?? null}>
      <OpenResearch value={onOpenResearch ?? null}>
        <PanelHeader title="Forslag" />
        <div className={cx(panelScroll, underHeaderGap)} data-suggestion-list="" data-drawer-scroll="">
          <div className="mx-auto w-full max-w-200">{body}</div>
        </div>
      </OpenResearch>
    </OpenProject>
  );
}
