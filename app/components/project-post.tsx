"use client";
import {
  createContext,
  Fragment,
  memo,
  use,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import {
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  ImagePlus,
  Megaphone,
  MessageCircle,
  MessagesSquare,
  Pencil,
  Plus,
  TrainFront,
  Trash2,
} from "lucide-react";
import {
  arrangePhotos,
  creditPhoto,
  photoCredit,
  formatEventDate,
  isPost,
  type ListProject,
  type Project,
  projectEvents,
  projectHref,
  hasPhoto,
  projectPhotos,
  projectPlace,
  type ProjectUpdate,
  ownPhotos,
  unknownDeveloper,
} from "../lib/data";
import { osloDay } from "../lib/consultations";
import { projectLede } from "../lib/list-project";
import { type KeptEdit, keepEdit, takeEdit } from "../lib/kept-edits";
import { openProject } from "../lib/project-overlay";
import {
  budgetDrift,
  budgetDriftText,
  showBudget,
  showYear,
  yearDrift,
} from "../lib/drift";
import DriftNote, { FigureList } from "./drift-note";
import { type TimelineEntry, timelineEntries } from "../lib/project-timeline";
import {
  finishIndex,
  moveTo,
  type Standing,
  standingChoices,
  standingOf,
} from "../lib/timeline";
import { useAuth } from "./auth-provider";
import { useComments, useCommunity, useProjectRecord } from "./community-provider";
import type { readRawInput } from "../lib/raw-input";
import { projectComments } from "../lib/community";
import { errorMessage } from "../lib/api-client";
import { cx } from "../lib/cn";
import { reducedMotion } from "../lib/media";
import { withHttps } from "../lib/web-address";
import { useAfterPaint } from "./use-after-paint";
import { useMapFlight } from "../lib/map-flight";
import {
  addChip,
  tabLabel,
  composerField,
  composerFrame,
  composerMotion,
  composerText,
  composerSend,
  dangerButton,
  secondaryButton,
  statusTone,
  underHeader,
} from "../lib/ui";
import ProjectPostHeader, { ProjectTitle } from "./project-post-header";
import ProjectFreshness from "./project-freshness";
import ProjectQuestion from "./project-question";
import Dialog from "./dialog";
import ActionSheet from "./action-sheet";
import ProjectDiscussion, { DiscussionSortSelect } from "./project-discussion";
import {
  commentCounts,
  commentHome,
  type DiscussionSort,
} from "../lib/discussion";
import { joined } from "./prose";
import RelativeTime, { useNow } from "./relative-time";
import PhaseTimeline from "./phase-timeline";
import { ConsultationLine, ConsultationNotice } from "./consultation";
import ProjectRelations, {
  ProgrammeSections,
} from "./project-relations";
import { programmeBudget, sectionsOf } from "../lib/programmes";
import { markPhoto, PanelFrameContext, usePanelExpand, usePanelUnfold } from "./panel";

// The editor's fields, only in edit mode and with the composer's photos:
// loaded then, or ahead while the page is idle (explorer.tsx).
const ProjectFields = dynamic(() => import("./project-fields"));
const ImagePicker = dynamic(() => import("./image-picker"));
// The editor's own code (drafts, checks, the bar under it): loaded as
// editing starts, or ahead for anyone signed in, who may edit; viewing a
// project doesn't need it.
const editPart = lazyPart(() => import("./project-edit"));
const EditBar = editPart.component((edit) => edit.EditBar);
// A street's sections and map drawing: only projects that have them load the drawings.
const ProjectStreet = dynamic(() => import("./project-street"), { ssr: false });
// Loaded once opened: it brings the review's diffs with it.
const ProjectHistory = dynamic(() => import("./project-history"), {
  ssr: false,
  ahead: true,
});
import Link from "next/link";
import dynamic from "next/dynamic";
import { profileHref } from "../lib/profiles";
import { developerHref } from "../lib/developers";
import { planHref, projectPlans } from "../lib/plans";
import { categoryHref, placeHref, placesOf, primaryCategory } from "../lib/landing";
import SourceMark from "./source-mark";
import { openProfile } from "../lib/profile-overlay";
import {
  type EditStage,
  type FieldId,
  ProjectEditContext,
  useProjectEdit,
} from "./project-edit-context";
import { lazyPart } from "./lazy-part";
import EmptyState, { EmptyAction, LoadingState } from "./empty-state";
import { notify } from "./toast";
import { useSessionDraft } from "./use-session-draft";
import ImageGallery from "./image-gallery";
import ProjectPlate, { figureNames, type MissingFigure, missingFigures } from "./project-plate";
import { usePanelEscape } from "./sidebar-panel";
import { usePhotoCredits } from "./photo-credit";
import styles from "./project-post.module.css";
import { takeLoginIntent } from "../lib/login-intent";

/** The project's photos: 3:2, rounded unless they run to a phone's sheet edges. */
const cover = "photo-3-2 w-full";
/**
 * "Les mer" / "Skjul kommentarer": sticks to the bottom (when `sticky`) and
 * becomes a floating pill while stuck.
 */
// Its position, display and margins its users': `sticky` or in the flow,
// `flex` or `hidden`, and `mt-1 mb-0.5`, or `my-0.5` in the flow.
const stickyToggle = cx(
  "bottom-3 z-2 mx-auto min-h-9 items-center rounded-full border border-transparent pr-3 pl-3.5",
  // The hover tint comes and goes at once; sticking and unsticking fade the pill's edge.
  "text-ui font-medium text-ink transition-[border-color,box-shadow] duration-150 not-data-moving:hover:bg-ink/[0.05]",
  // While it slides into place, it turns into the pill over the same stretch, without the hover
  // tint left from the tap that moved it.
  "data-moving:transition-[background-color,border-color,box-shadow] data-moving:duration-320 data-moving:ease-out-soft",
  "data-[stuck=true]:border-border data-[stuck=true]:bg-surface data-[stuck=true]:shadow-float",
  "[&>span]:flex [&>span]:items-center [&>span]:gap-1",
  "[&_svg]:text-muted [&_svg]:transition-transform [&_svg]:duration-240 motion-reduce:[&_svg]:transition-none",
);
/**
 * A way into an update's comments, a full-width tile with a hairline: the
 * notice in Kommentarer and the toggle under each update look alike, icons
 * in ink.
 */
const commentsRow = cx(
  "flex min-h-12 w-full items-center gap-2.5 rounded-2xl border border-border px-4 text-left text-ui font-semibold text-ink",
  "bg-surface-subtle transition-colors duration-150 hover:bg-surface-muted dark:bg-surface-muted/70 dark:hover:bg-surface-muted",
  "pointer-coarse:active:bg-ink/[0.05] dark:pointer-coarse:active:bg-surface-muted",
  "[&>span]:flex-1",
  "[&>svg]:shrink-0",
);
/** An update's source, a link closing its text's last line. */
const sourceLink = cx(
  "relative inline-flex items-center gap-0.5 font-medium whitespace-nowrap text-ink underline decoration-border-strong decoration-1 underline-offset-3 transition-[text-decoration-color] duration-150 hover:decoration-current",
  // Taller to touch than the line it sits in.
  "after:absolute after:-inset-x-1 after:-inset-y-2",
  "[&>svg]:shrink-0 [&>svg]:text-muted",
);
/** The source link, for the end of an entry's text. */
function SourceLink({ href }: { href: string }) {
  return (
    <a className={sourceLink} href={href} target="_blank" rel="noreferrer">
      Kilde
      <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  );
}
const composerTool = cx(
  "relative inline-flex min-h-8 items-center gap-1.5 rounded-full px-2.5 text-xs leading-normal font-medium text-muted",
  // 44px tall to touch, and over half the gaps between them.
  "after:absolute after:-inset-y-1.5 after:-inset-x-0.5 first:after:left-0",
  "hover:bg-ink/[0.05] hover:text-ink focus-within:bg-ink/[0.05] focus-within:text-ink",
  "aria-expanded:bg-ink/[0.05] aria-expanded:text-ink",
);
/** A moderator's way into editing an update, at its top right. */
const editTrigger = cx(
  "absolute -top-1.5 right-0 grid size-8 place-items-center rounded-md p-0 text-muted max-md:size-9 max-md:-top-2",
  "hover:bg-ink/[0.05] hover:text-ink",
);
/** A link within reading text, its line quiet until pointed at. */
const inlineLink =
  "text-ink underline decoration-border-strong decoration-1 underline-offset-3 transition-[text-decoration-color] duration-150 hover:decoration-current";
/**
 * A stretch of track pressed on the map, which the project made: its page
 * tells of the stretch too.
 */
export type PressedTrack = {
  /** The stretch's own. */
  id: string;
  /** Stepped back to, not pressed: the page opens where it was left. */
  returned: boolean;
  /** How much track the project made in all, in metres: one of its figures. */
  length: number | null;
  /** What runs on the stretch, a tab of its own before the others. */
  trains: ReactNode;
};
/**
 * Where a pressed stretch's page was left, by the stretch: its tab, and how
 * far past the tabs it was scrolled (the text over them, unfolded then, has
 * folded back).
 */
const leftAt = new Map<string, { tab: string; past: number }>();
/** How far down a page its tabs lie. */
function tabsTop(root: HTMLElement) {
  const tabs = root.querySelector("#project-sections");
  return tabs ? tabs.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop : 0;
}

type Props = {
  /** As the list has it: its record loads as it opens. */
  project: ListProject;
  /** Opened by a press on track it made. */
  track?: PressedTrack;
  initialUpdateId?: string;
  /** Opens the discussion at this comment. */
  initialCommentId?: string;
  /** Opens scrolled to this tab, as from a card's comment or update count. */
  initialSection?: "discussion" | "updates";
  /** Opens as far down as it was left, come back to. */
  initialScroll?: number;
  /** Opens in edit mode, as from Ettersyn's "Rediger". */
  initialEdit?: boolean;
  /**
   * An agent's research, from Forslag: edit mode opens filled with it, and
   * `onSaved` follows once the changes are saved. `read` reads it, passed
   * along so a project's code doesn't carry the reader.
   */
  initialResearch?: { raw: string; read: typeof readRawInput; onSaved: () => void };
  /** Desktop panel: Escape closes it (the mobile drawer handles its own). */
  closeOnEscape?: boolean;
  /** What closes it while it holds unsaved edits: it asks first. Empty otherwise. */
  closeRef?: RefObject<(() => void) | null>;
  /** Edit mode begun, or ended. */
  onEditing?: (editing: boolean) => void;
  onClose: () => void;
  feedback?: ReactNode;
  saved: boolean;
  onSave: () => void;
  /** Phones: the header's actions sit in a sheet. */
  mobile?: boolean;
  onNotify: (message: string, options?: { error?: boolean }) => void;
};
/** A suggester's username, quietly linked to their profile. */
/**
 * An entry's date and name in Oppdateringer: a post's day, or how long ago
 * while recent, and an event's or a phase's month or year.
 */
function EntryHeading({
  entry,
  onEdit,
  action,
}: {
  entry: TimelineEntry;
  /** Moderators: opens the event's editor in its place. */
  onEdit?: () => void;
  /** A quiet word closing the date line: an update's way into comments. */
  action?: React.ReactNode;
}) {
  const update = entry.kind === "event" ? entry.event : undefined;
  const date = entry.kind === "event" ? entry.event.date : entry.date;
  // A phase passed is a milestone on the rail, a line of its own: its date
  // and its name, quieter than the news around it.
  if (entry.kind === "phase")
    return (
      <h3
        className="text-ui leading-[18px] text-muted first-letter:uppercase"
        data-phase-entry=""
      >
        {date && (
          <>
            <span className="tabular-nums">{formatEventDate(date)}</span>
            {" · "}
          </>
        )}
        {entry.label}
      </h3>
    );
  return (
    <>
      {onEdit && (
        <button
          type="button"
          className={editTrigger}
          aria-label="Rediger oppdatering"
          data-tooltip="Rediger oppdatering"
          data-edit-update=""
          onClick={onEdit}
        >
          <Pencil size={15} aria-hidden="true" />
        </button>
      )}
      <p
        className={cx(
          "text-xs leading-normal text-muted first-letter:uppercase",
          onEdit && "pr-9",
        )}
      >
        {/* A post's moment; an event's year or month, told in full or not. */}
        {update && isPost(update) ? (
          <RelativeTime date={update.date} withYear />
        ) : (
          date && formatEventDate(date)
        )}
        {update?.via && (
          <>
            {" · via "}
            <Credit username={update.via} />
          </>
        )}
        {action && (
          <>
            {" · "}
            {action}
          </>
        )}
      </p>
      <h3
        className={cx(
          "mt-1 text-heading max-md:mt-0.5 max-md:text-item",
          (update?.body || update?.sourceUrl || update?.consultation) &&
            "mb-2 max-md:mb-1.5",
          onEdit && "pr-9",
        )}
      >
        {entry.event.title}
      </h3>
    </>
  );
}

function Credit({ username }: { username: string }) {
  return (
    <Link
      href={profileHref(username)}
      className="text-muted underline-offset-3 hover:text-ink hover:underline"
      onClick={(event) => {
        // Plain clicks open the profile over the project, like comments do.
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button)
          return;
        event.preventDefault();
        openProfile(username);
      }}
    >
      @{username}
    </Link>
  );
}

/** Edit mode: every part but the title, which is edited in the header. */
function EditFields({ startAt }: { startAt?: MissingFigure }) {
  const edit = useProjectEdit();
  const { canModerate } = useAuth();
  if (!edit) return null;
  const { draft, original, change } = edit;
  const photos = ownPhotos(draft);
  return (
    <ProjectFields
      idPrefix={`edit-${draft.id}`}
      rawInput={canModerate}
      startAt={startAt}
      photos={{
        value: photos.map((photo) => photo.src),
        onChange: (update) =>
          change((draft) =>
            arrangePhotos(
              draft,
              update(ownPhotos(draft).map((photo) => photo.src)),
            ),
          ),
        max: 21,
        pasteScope: "[data-project-post]",
        credits: {
          of: (src) => {
            const photo = photos.find((photo) => photo.src === src);
            return photo && photoCredit(photo);
          },
          set: (src, credit) =>
            change((draft) => creditPhoto(draft, src, credit ?? {})),
          // A member credits the photos they add; the others are the project's.
          editable: (src) =>
            canModerate ||
            !ownPhotos(original).some((photo) => photo.src === src),
        },
      }}
    />
  );
}


const stickyGap = 12;

/** Whether a sticky toggle's own spot, marked by `marker`, is below the fold. */
function pastFold(marker: Element, scroller: Element) {
  return (
    marker.getBoundingClientRect().top >
    scroller.getBoundingClientRect().bottom - stickyGap
  );
}

/**
 * Runs `check` now and again once whatever animates `marker` into place
 * has finished. Measured mid-slide, it still sits where it started, which
 * would leave a sticky toggle unstuck until the next scroll. Returns a
 * cancel function.
 */
function whenSettled(marker: Element, check: () => void) {
  let cancelled = false;
  const frame = requestAnimationFrame(() => {
    const running = marker
      .getAnimations({ subtree: false })
      .concat(marker.parentElement?.getAnimations() ?? []);
    check();
    void Promise.allSettled(running.map((a) => a.finished)).then(() => {
      if (!cancelled) check();
    });
  });
  return () => {
    cancelled = true;
    cancelAnimationFrame(frame);
  };
}

const introMotion: KeyframeAnimationOptions = {
  duration: 320,
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
};

/** What is laid out after `node` within `root`, and so moves as it grows. */
function laterElements(node: Element, root: Element) {
  const later: HTMLElement[] = [];
  for (let el: Element | null = node; el && el !== root; el = el.parentElement)
    for (let next = el.nextElementSibling; next; next = next.nextElementSibling)
      if (next instanceof HTMLElement) later.push(next);
  return later;
}

/**
 * Plays a change in the size of `parts` without laying out every frame.
 * `change` applies the end layout in one go; then what it moved slides back
 * from where it was, and each part's clip eases from its old height to its
 * new one. Only transforms and clips animate, so the post below the intro
 * (images, updates, discussion) is laid out once rather than 20 times.
 * When `change` scrolls, `frame`, which holds the rest, slides back too, so
 * the scroll eases on the same timing rather than adding a second motion.
 */
function morph(
  parts: HTMLElement[],
  movers: HTMLElement[],
  change: () => void,
  frame?: HTMLElement,
): Animation[] {
  const all = [...parts, ...movers];
  // Whole-pixel offsetHeight would leave the clips a fraction off.
  const before = all.map((el) => el.getBoundingClientRect());
  const frameTop = frame?.getBoundingClientRect().top ?? 0;
  change();
  const animations: Animation[] = [];
  // Started first, so what the frame holds is measured from its start.
  const scrolled = frame ? frameTop - frame.getBoundingClientRect().top : 0;
  if (frame && Math.abs(scrolled) >= 0.5)
    animations.push(
      frame.animate(
        [
          { transform: `translateY(${scrolled}px)` },
          { transform: "translateY(0)" },
        ],
        introMotion,
      ),
    );
  all.forEach((el, i) => {
    const dy = before[i].top - el.getBoundingClientRect().top;
    // A part's clip runs from its old height to its new one: inside its new
    // box when it grows, past it (a negative inset) when it shrinks. A part
    // can keep its box and give up the space with a negative margin instead.
    const box = el.getBoundingClientRect().height;
    const height = box + (parseFloat(el.style.marginBottom) || 0);
    const inset = i < parts.length ? box - before[i].height : 0;
    const end = i < parts.length ? box - height : 0;
    if (Math.abs(dy) < 0.5 && Math.abs(inset - end) < 0.5) return;
    const from: Keyframe = { transform: `translateY(${dy}px)` };
    const to: Keyframe = { transform: "translateY(0)" };
    if (i < parts.length) {
      from.clipPath = `inset(0 0 ${inset}px 0)`;
      to.clipPath = `inset(0 0 ${end}px 0)`;
    }
    animations.push(el.animate([from, to], introMotion));
  });
  return animations;
}

/** Each fact with a source its footnote's number, in the order given. */
function sourceNumbers(facts: [key: "developer" | "plans" | "budget", source: string | undefined][]) {
  const numbers: Partial<Record<"developer" | "plans" | "budget", number>> = {};
  let n = 0;
  for (const [key, source] of facts) if (source) numbers[key] = ++n;
  return numbers;
}

/**
 * Where it is, what kind it is, who builds it and the plans it's in, each
 * a link to its entry beside the map (see `lib/entries.ts`), and its site,
 * on one muted line; under it its
 * figures (status, when it's done, budget) on another; then how far along it
 * is, at a glance under the title. A budget that has moved says by how much
 * beside it, pressed for every earlier figure. On desktop the photos follow
 * the phases. A programme gives what its sections add up to, and its
 * sections over one time axis in place of the phases.
 */
function ProjectMeta({
  project,
  timeline,
  mobile,
  whole,
  trackLength,
  children,
}: {
  project: ListProject;
  mobile: boolean;
  /** Its first line alone, until the post's first frame is up. */
  whole: boolean;
  /** How much track it made, in metres, where that's what was pressed. */
  trackLength?: number | null;
  /** What a step or milestone opens in Oppdateringer. */
  timeline: ComponentProps<typeof PhaseTimeline>["open"];
  children?: ReactNode;
}) {
  const developer =
    project.developer !== unknownDeveloper ? project.developer : "";
  const { projects } = useCommunity();
  const sections = project.programme ? sectionsOf(project, projects) : [];
  const programme = sections.length > 0;
  // A programme's own budget, else what its sections' add up to.
  const budgetFigure = programmeBudget(project, sections);
  // How far its own budget has moved; a sum has no history.
  const drift = budgetDrift(project);
  const driftNote = drift && budgetDriftText(drift);
  const plans = projectPlans(project);
  // Its place's entry: the city it's in, else its county.
  const place = placesOf(project)[0];
  const category = primaryCategory(project);
  // Where its facts are from, numbered as they come on the page.
  const marks = sourceNumbers([
    ["developer", developer ? project.developerSource : undefined],
    ["plans", plans.length ? project.plansSource : undefined],
    ["budget", budgetFigure ? project.budgetSource : undefined],
  ]);
  // Each separator ends the item before it, so a wrapped line never
  // starts with one.
  const separator = <span aria-hidden="true">{"\u00a0· "}</span>;
  return (
    // A programme's sections end in their axis's small years, so they take
    // a little more room below to stand as far from the text as from the
    // row above.
    <div className={programme ? "mb-4" : "mb-3"} data-project-meta="">
      {/* Where it is, who builds it and its site. */}
      <p
        className="text-sm leading-5 text-pretty text-muted max-md:text-[13px]"
        data-meta-row=""
      >
        <span data-meta-place="">
          {place ? (
            <a href={placeHref(place.name)} className={cx("text-ink-soft", inlineLink)}>
              {projectPlace(project)}
            </a>
          ) : (
            projectPlace(project)
          )}
          {(category || developer || plans.length > 0 || project.website) && separator}
        </span>
        {category && (
          <span data-meta-category="">
            <a href={categoryHref(category)} className={cx("text-ink-soft", inlineLink)}>
              {category}
            </a>
            {(developer || plans.length > 0 || project.website) && separator}
          </span>
        )}
        {developer && (
          <span data-meta-developer="">
            Utvikler{" "}
            <a href={developerHref(developer)} className={cx("text-ink-soft", inlineLink)}>
              {developer}
            </a>
            {marks.developer && (
              <SourceMark href={project.developerSource!} n={marks.developer} fact="Utvikler" />
            )}
            {(plans.length > 0 || project.website) && separator}
          </span>
        )}
        {plans.length > 0 && (
          <span data-meta-plans="">
            {plans.length === 1 ? "Plan" : "Planer"}{" "}
            {plans.map((name, index) => (
              <Fragment key={name}>
                {index > 0 && ", "}
                <a href={planHref(name)} className={cx("text-ink-soft", inlineLink)}>
                  {name}
                </a>
              </Fragment>
            ))}
            {marks.plans && <SourceMark href={project.plansSource!} n={marks.plans} fact="Planer" />}
            {project.website && separator}
          </span>
        )}
        {project.website && (
          <span className="whitespace-nowrap">
            <a
              href={project.website}
              target="_blank"
              rel="noreferrer"
              className={cx("inline-flex items-center gap-1 font-medium", inlineLink)}
            >
              Nettside
              <ArrowUpRight size={14} aria-hidden="true" className="shrink-0" />
            </a>
          </span>
        )}
      </p>
      {whole && <ProjectPlate
        project={project}
        budget={budgetFigure}
        budgetName={
          programme && project.budget === undefined
            ? "Sum budsjett"
            : undefined
        }
        budgetMark={
          marks.budget && <SourceMark href={project.budgetSource!} n={marks.budget} fact="Budsjett" />
        }
        budgetNote={
          drift &&
          driftNote && (
            // After the figure, small; pressed for every earlier one.
            <DriftNote
              text={driftNote}
              title="Budsjett"
              drift={drift}
              show={showBudget}
              mobile={mobile}
              className={cx(
                "relative font-sans text-xs font-normal tracking-normal normal-case",
                "text-muted underline decoration-border-strong decoration-dotted underline-offset-3",
                "hover:text-ink hover:decoration-current aria-expanded:text-ink",
                "after:absolute after:-inset-x-1 after:-inset-y-2",
              )}
            >
              {driftNote.split(" siden ")[0]}
            </DriftNote>
          )
        }
        length={trackLength}
        className="mt-2"
      />}
      {!whole ? null : programme ? (
        <ProgrammeSections
          programme={project}
          sections={sections}
          className="mt-5 max-md:mt-4"
        />
      ) : (
        // With nothing dated on it, the line would say no more than the
        // status over it does.
        (project.timeline.some((step) => step.date) || projectEvents(project).length > 0) && (
          <PhaseTimeline
            project={project}
            open={timeline}
            eventTicks
            className="mt-5 text-2xs max-md:mt-4"
          />
        )
      )}
      {children}
    </div>
  );
}

/**
 * The figures a project lacks, a dashed chip each ("+ Budsjett", "+
 * Ferdigår"), as the editor's timeline offers the steps it lacks: pressed,
 * the editor opens on that field. None when it has them all.
 */
function MissingFigures({
  project,
  onSuggest,
}: {
  project: ListProject;
  onSuggest: (figure: MissingFigure) => void;
}) {
  const { projects } = useCommunity();
  const sections = project.programme ? sectionsOf(project, projects) : [];
  const budget = programmeBudget(project, sections);
  const missing = missingFigures(project, budget);
  if (!missing.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5 pt-3 pb-1" data-suggest-change="">
      {missing.map((figure) => (
        <button
          key={figure}
          type="button"
          className={addChip}
          aria-label={`Foreslå ${figureNames[figure].toLocaleLowerCase("nb")}`}
          onClick={() => onSuggest(figure)}
        >
          <Plus size={12} aria-hidden="true" />
          {figureNames[figure]}
        </button>
      ))}
    </div>
  );
}

const noSubscription = () => () => {};

/**
 * What the tabs hold, under the fold as a project opens: it follows the
 * panel in, rendered in the background once its top is up, and put on the
 * page once the map has flown to the project: thousands of elements styled
 * and painted at once would drop the flight's frames. The page's own render
 * has it at once, as does a panel opened at an update, a comment or the
 * tabs.
 */
function BelowTabs({
  now,
  children,
  ...props
}: Omit<ComponentProps<"div">, "children"> & {
  now: boolean;
  /** Called once it's to be drawn: a post renders several times before that. */
  children: () => ReactNode;
}) {
  const hydrating = useSyncExternalStore(
    noSubscription,
    () => false,
    () => true,
  );
  const flying = useMapFlight();
  // Once in, it stays, through the flight back out as the panel closes.
  const [landed, setLanded] = useState(false);
  const shown = useDeferredValue(landed || !flying, now || hydrating);
  if (shown && !landed) setLanded(true);
  return <div {...props}>{shown && children()}</div>;
}

/** The description's paragraphs; none when it's empty. */
const paragraphs = (text: string) => text.split("\n\n").filter(Boolean);

/**
 * The description's paragraphs, linked to where it's from: its closing
 * "(Fra Bane NOR)" names the source, or a "Kilde" line follows.
 */
function DescriptionText({
  project,
}: {
  /** Until the record is in, the list's lede. */
  project: Project | { lede: string; descriptionSource?: undefined };
}) {
  const parts = paragraphs("lede" in project ? project.lede : project.description);
  const source = project.descriptionSource;
  const credit = source && /^\(Fra (.+)\)$/.exec(parts.at(-1)?.trim() ?? "");
  const link = (name: string) => (
    <a
      href={source}
      target="_blank"
      rel="noreferrer"
      className={inlineLink}
      data-description-source=""
    >
      {name}
    </a>
  );
  return (
    <>
      {(credit ? parts.slice(0, -1) : parts).map((paragraph, index) => (
        <p key={index}>{joined(paragraph)}</p>
      ))}
      {credit ? (
        <p>
          (Fra {link(credit[1]!)})
        </p>
      ) : (
        source && <p>{link("Kilde")}</p>
      )}
    </>
  );
}

/**
 * A few lines of the description, then "Les mer" (more lines on desktop, and
 * without photos above it). A description that fits has none.
 */
function ProjectIntro({
  project,
  record,
}: {
  project: ListProject;
  record: Project | undefined;
}) {
  const [open, setOpen] = useState(false);
  // The ellipsis clamp lifts before expanding and returns after collapsing.
  const [clamped, setClamped] = useState(true);
  const [stuck, setStuck] = useState(false);
  // Expanding or collapsing: the toggle slides with the text.
  const [moving, setMoving] = useState(false);
  // Without a photo, three lines show and fade out instead of an ellipsis.
  const photos = projectPhotos(project);
  const photo = photos.length > 0;
  // Whether the clamped text hides any of it, and so needs "Les mer".
  const [overflows, setOverflows] = useState(true);
  const body = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  // On a phone resting at the middle height, reading on takes the full height.
  const expandPanel = usePanelExpand();
  // The running change: its animations and the step that ends it.
  const running = useRef<{ animations: Animation[]; done: () => void }>(null);
  // Dragged down from the full height, the text folds back as "Vis mindre" would.
  const full = expandPanel === null;
  const wasFull = useRef(full);
  const fold = useEffectEvent(() => {
    if (open) toggle();
  });
  useEffect(() => {
    // Out of React's commit, since the fold flushes its own renders.
    if (wasFull.current && !full) queueMicrotask(fold);
    wasFull.current = full;
  }, [full]);

  useLayoutEffect(() => {
    const copy = text.current;
    if (!copy || !clamped) return;
    const measure = () =>
      setOverflows(copy.scrollHeight > copy.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(copy);
    return () => observer.disconnect();
    // Again once the whole text is there (`record`): cut at the same height
    // as the few words that stood in for it, its box doesn't change.
  }, [clamped, record]);

  // While expanded, the toggle sticks to the bottom until its own spot scrolls in.
  useEffect(() => {
    const marker = end.current;
    const scroller = marker?.closest("[data-project-scroll]");
    if (!open || !marker || !scroller) return;
    // Mid-slide the marker still sits where it started. The toggle already
    // set where it lands, and this checks again once it settles.
    const update = () => {
      if (marker.getAnimations().length === 0)
        setStuck(pastFold(marker, scroller));
    };
    // Re-check as the intro or the view resizes.
    const resize = new ResizeObserver(update);
    resize.observe(scroller);
    if (body.current) resize.observe(body.current);
    scroller.addEventListener("scroll", update, { passive: true });
    const settled = whenSettled(marker, update);
    return () => {
      settled();
      resize.disconnect();
      scroller.removeEventListener("scroll", update);
      setStuck(false);
    };
  }, [open]);

  function toggle() {
    const copy = text.current;
    const intro = body.current;
    const scroller = intro?.closest<HTMLElement>("[data-project-scroll]");
    if (!copy || !intro || !scroller) return;
    // A second tap lands the first change before starting the next.
    const last = running.current;
    if (last) {
      running.current = null;
      last.animations.forEach((animation) => animation.cancel());
      last.done();
    }
    const still = reducedMotion();
    if (!open) expandPanel?.();
    if (still) {
      // Collapsing returns to the top, so reading resumes from the start.
      if (open) scroller.scrollTop = 0;
      flushSync(() => {
        setOpen(!open);
        setClamped(open);
      });
      return;
    }
    const parts = [copy];
    // The toggle, the image and the rest of the post.
    const movers = laterElements(intro, scroller);
    const reset = () => {
      flushSync(() => setMoving(false));
      for (const el of parts) {
        el.style.height = "";
        el.style.marginBottom = "";
        el.style.overflow = "";
      }
      scroller.style.overflowAnchor = "";
    };
    // Scroll anchoring would shift the post under the animation.
    scroller.style.overflowAnchor = "none";
    const copyHeight = copy.getBoundingClientRect().height;
    let animations: Animation[];
    let done: () => void;
    if (open) {
      // The text keeps its full layout under a clip until it can clamp. Its
      // box stays whole too, so the fade's mask still covers every line.
      // Where it lands is measured clamped, paragraph gaps and all.
      copy.dataset.clamped = "true";
      const target = copy.getBoundingClientRect().height;
      copy.dataset.clamped = "false";
      // Collapsing returns to the top, so reading resumes from the start. The
      // jump there plays as part of the slide.
      const frame = [...scroller.children].find((child) =>
        child.contains(intro),
      ) as HTMLElement | undefined;
      animations = morph(
        parts,
        movers,
        () => {
          copy.style.marginBottom = `${target - copyHeight}px`;
          for (const el of parts) el.style.overflow = "visible";
          flushSync(() => {
            setOpen(false);
            setStuck(false);
            setMoving(true);
          });
          scroller.scrollTop = 0;
        },
        frame,
      );
      // Clamped in the same frame the inline height goes, so nothing flashes.
      done = () => {
        flushSync(() => setClamped(true));
        reset();
      };
    } else {
      animations = morph(parts, movers, () => {
        flushSync(() => {
          setClamped(false);
          setOpen(true);
          setMoving(true);
        });
        // Laid out where it lands, so the pill forms as the toggle slides
        // there rather than after.
        const marker = end.current;
        if (marker) flushSync(() => setStuck(pastFold(marker, scroller)));
      });
      done = reset;
    }
    // The fade's mask follows the clip, so the fade sits on the visible edge.
    if (!photo) {
      animations.push(
        copy.animate(
          {
            maskSize: [
              `100% ${copyHeight}px`,
              `100% ${copy.getBoundingClientRect().height + (parseFloat(copy.style.marginBottom) || 0)}px`,
            ],
          },
          introMotion,
        ),
      );
    }
    const change = { animations, done };
    running.current = change;
    Promise.all(animations.map((animation) => animation.finished)).then(
      () => {
        if (running.current !== change) return;
        running.current = null;
        done();
      },
      // Cancelled: a newer change, or the post closed, took over.
      () => {},
    );
  }
  return (
    <div data-project-header-hero="">
      {/* Phones: as wide at full height as in the card, 8px in on either
          side with the 18px gutter: opened there, its lines would break
          anew as the sheet came down. */}
      <div ref={body} id={`intro-${project.id}`} className="max-md:max-w-[calc(100vw-52px)]">
        <div
          ref={text}
          className={styles.introText}
          data-clamped={clamped}
          data-expanded={open}
          data-photo={photo}
          data-overflows={overflows}
        >
          <DescriptionText
            project={record ?? { lede: projectLede(project) }}
          />
        </div>
      </div>
      {(overflows || open) && (
        <button
          type="button"
          className={cx(
            stickyToggle,
            "flex my-0.5",
            // In the flow until it sticks: `bottom-3` is for sticking, and
            // would lift a `relative` one 12px.
            open && "sticky",
            "aria-expanded:[&_svg]:rotate-180",
          )}
          data-stuck={stuck}
          data-moving={moving || undefined}
          aria-expanded={open}
          aria-controls={`intro-${project.id}`}
          onClick={toggle}
        >
          <span>
            {open ? "Vis mindre" : "Les mer"}
            <ChevronDown size={16} aria-hidden="true" />
          </span>
        </button>
      )}
      <div ref={end} aria-hidden="true" />
    </div>
  );
}

/**
 * Mobile "Skjul kommentarer" at the end of an update's comment section. Like
 * the intro's "Vis mindre", it sticks to the bottom until its spot scrolls in.
 * Shown only while the toggle over the comments is out of view, so the two
 * never show at once.
 */
function CommentsDock({
  id,
  open,
  onClose,
}: {
  id: string;
  open: boolean;
  onClose: () => void;
}) {
  const [stuck, setStuck] = useState(false);
  // Whether the toggle over the comments shows: if so, this stays away.
  const [toggleShown, setToggleShown] = useState(true);
  const button = useRef<HTMLButtonElement>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const toggle = document.querySelector(
      `[data-comments-toggle][aria-controls="update-comments-${CSS.escape(id)}"]`,
    );
    const scroller = toggle?.closest("[data-project-scroll]");
    if (!open || !toggle || !scroller) return;
    const observer = new IntersectionObserver(
      ([entry]) => setToggleShown(Boolean(entry?.isIntersecting)),
      { root: scroller },
    );
    observer.observe(toggle);
    return () => observer.disconnect();
  }, [open, id]);
  useEffect(() => {
    const section = button.current?.closest<HTMLElement>(
      "[data-update-comments]",
    );
    const scroller = section?.closest("[data-project-scroll]");
    if (!open || !section || !scroller) return;
    const update = () => {
      setStuck(!!end.current && pastFold(end.current, scroller));
    };
    const resize = new ResizeObserver(update);
    resize.observe(scroller);
    resize.observe(section);
    scroller.addEventListener("scroll", update, { passive: true });
    update();
    const settled = end.current ? whenSettled(end.current, update) : () => {};
    return () => {
      settled();
      resize.disconnect();
      scroller.removeEventListener("scroll", update);
    };
  }, [open]);
  function close() {
    const still = reducedMotion();
    flushSync(onClose);
    const toggle = document.querySelector<HTMLElement>(
      `[data-comments-toggle][aria-controls="update-comments-${id}"]`,
    );
    // It stays put while the section below it closes, so scroll back to it.
    toggle?.scrollIntoView({
      block: "center",
      behavior: still ? "auto" : "smooth",
    });
    toggle?.focus({ preventScroll: true });
  }
  return (
    <>
      <button
        ref={button}
        type="button"
        className={cx(
          stickyToggle,
          "sticky mt-1 mb-0.5 sm:hidden [&_svg]:rotate-180",
          toggleShown ? "hidden" : "flex",
        )}
        data-stuck={stuck}
        aria-expanded={open}
        aria-controls={`update-comments-${id}`}
        onClick={close}
      >
        <span>
          Skjul kommentarer
          <ChevronDown size={16} aria-hidden="true" />
        </span>
      </button>
      <div ref={end} aria-hidden="true" />
    </>
  );
}

type Tip = { text: string; sourceUrl: string; image?: string };

/**
 * Moderators publish updates from a composer that opens like the comment one.
 * With `onTip`, members send a tip instead: text and a source, for review.
 */
function UpdateComposer({
  project,
  onUpdate,
  onTip,
  onNotify,
  onPublished,
  empty: noUpdates = false,
}: {
  project: Project;
  onUpdate: (change: (current: Project) => Project) => Promise<void>;
  onTip?: (tip: Tip) => Promise<void>;
  onNotify: (message: string, options?: { error?: boolean }) => void;
  onPublished: (id: string) => void;
  /** No updates yet: the pill becomes the empty state's action. */
  empty?: boolean;
}) {
  const { requireLogin, user } = useAuth();
  const tip = Boolean(onTip);
  const [asked, setAsked] = useState(false);
  // The pill's width, so the form can grow out of it.
  const [pillWidth, setPillWidth] = useState(0);
  const [publishing, setPublishing] = useState(false);
  // Kept as they're written, as a comment is: closed and opened again in
  // the same tab, the project still has them, its composer open.
  const draftKey = `${tip ? "tip" : "update"}:${project.id}`;
  const [title, setTitle] = useSessionDraft(`${draftKey}:title`);
  const [body, setBody] = useSessionDraft(draftKey);
  const [source, setSource] = useSessionDraft(`${draftKey}:source`);
  // Where the update moves it: on along its way, or a step back of its own
  // (see `moveTo`). Until one is chosen it stays where it is, whatever that
  // has become since this was opened.
  const [moved, setMoved] = useState<Standing>();
  const status = moved ?? standingOf(project);
  const [images, setImages] = useState<string[]>([]);
  const credits = usePhotoCredits();
  const [picking, setPicking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const pillRef = useRef<HTMLButtonElement>(null);
  // Escape and Avbryt hand focus back to the pill; a blur leaves it be.
  const refocusPill = useRef(false);
  const empty =
    !title.trim() && !body.trim() && !source.trim() && !images.length;
  const open = asked || !empty;
  function reset() {
    setAsked(false);
    setPicking(false);
    setTitle("");
    setBody("");
    setSource("");
    setImages([]);
    credits.clear();
    setMoved(undefined);
  }
  useEffect(() => {
    if (asked)
      (titleRef.current ?? bodyRef.current)?.focus({ preventScroll: true });
    else if (refocusPill.current) pillRef.current?.focus({ preventScroll: true });
    refocusPill.current = false;
  }, [asked]);
  /** Sent, or given up: emptied and closed, back on the pill. */
  function finish() {
    refocusPill.current = true;
    reset();
  }
  // Back from logging in to send a tip: the composer opens again.
  const member = Boolean(user?.username);
  useEffect(() => {
    if (!tip || !member || !takeLoginIntent("tip", project.id)) return;
    setPillWidth(pillRef.current?.offsetWidth ?? 0);
    setAsked(true);
  }, [tip, member, project.id]);
  const ready = tip
    ? Boolean(body.trim() && source.trim())
    : Boolean(title.trim() && body.trim());
  async function publish(event?: React.FormEvent) {
    event?.preventDefault();
    if (publishing || uploading || !ready) return;
    setPublishing(true);
    try {
      if (onTip) {
        await onTip({
          text: body.trim(),
          sourceUrl: withHttps(source),
          image: images[0],
        });
        finish();
        onNotify("Tipset er sendt");
        return;
      }
      const date = new Date().toISOString();
      const id = crypto.randomUUID();
      const update: ProjectUpdate = {
        id,
        title: title.trim(),
        body: body.trim(),
        date,
        sourceUrl: withHttps(source) || undefined,
        images: credits.photos(images),
      };
      await onUpdate((current) => ({
        ...current,
        ...(moved && {
          timeline: moveTo(current.timeline, moved, osloDay(Date.now()).slice(0, 7)),
        }),
        updates: [update, ...current.updates],
      }));
      finish();
      onPublished(id);
      onNotify("Oppdateringen er publisert");
    } catch (error) {
      onNotify(
        errorMessage(
          error,
          tip
            ? "Kunne ikke sende tipset."
            : "Kunne ikke publisere oppdateringen.",
        ),
        { error: true },
      );
    } finally {
      setPublishing(false);
    }
  }
  const send = (
    <button
      type="submit"
      className={composerSend}
      disabled={publishing || uploading || !ready}
      aria-label={tip ? "Send tips" : "Publiser oppdatering"}
    >
      <ArrowUp size={16} />
    </button>
  );
  function start(event: React.MouseEvent<HTMLButtonElement>) {
    if (
      tip &&
      !requireLogin("Du må være logget inn for å sende tips.", {
        type: "tip",
        projectId: project.id,
      })
    )
      return;
    setPillWidth(event.currentTarget.offsetWidth);
    setAsked(true);
  }
  const label = tip ? "Send tips" : "Skriv en oppdatering";
  if (!open && noUpdates)
    return (
      <EmptyState
        icon={<Megaphone size={24} />}
        title="Ingen oppdateringer ennå"
      >
        <EmptyAction ref={pillRef} icon={<Plus size={16} />} onClick={start}>
          {label}
        </EmptyAction>
      </EmptyState>
    );
  if (!open)
    return (
      <button
        ref={pillRef}
        type="button"
        // `pillButton` but for its gap and padding (`cx` doesn't merge).
        className="mb-6 inline-flex h-9 shrink-0 items-center gap-2 rounded-full border border-border-strong bg-surface pr-4 pl-3 text-ui font-medium text-ink hover:bg-surface-muted [&>svg]:shrink-0 [&>svg]:text-muted"
        onClick={start}
      >
        <Plus size={16} aria-hidden="true" />
        {label}
      </button>
    );
  return (
    <form
      id="project-update-form"
      className={cx(
        composerFrame,
        "mb-6 flex-col items-stretch gap-0 overflow-hidden rounded-2xl [interpolate-size:allow-keywords]",
        // Grows out of the pill: wider first, then taller.
        "h-auto w-full transition-[width,height,border-radius,border-color,box-shadow,opacity] duration-320 ease-out-soft motion-reduce:transition-none",
        noUpdates
          ? // Opened from the empty state's link: it fades in where that was.
            "starting:opacity-0"
          : "starting:h-10.5 starting:w-(--pill-width) starting:rounded-[22px]",
      )}
      style={{ "--pill-width": `${pillWidth}px` } as React.CSSProperties}
      onSubmit={publish}
      onBlur={(event) => {
        // Closes when focus leaves an untouched composer.
        if (empty && !event.currentTarget.contains(event.relatedTarget))
          reset();
      }}
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
          event.preventDefault();
          void publish();
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          finish();
        }
      }}
    >
      {!tip && (
        <input
          ref={titleRef}
          className={cx(composerField, "font-semibold")}
          aria-label="Overskrift"
          placeholder="Overskrift"
          required
          maxLength={120}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      )}
      {open && (
        <>
          <textarea
            ref={bodyRef}
            className={cx(
              composerText,
              "block max-h-65 min-h-[calc(3lh+10px)] min-w-0 flex-none resize-none field-sizing-content",
            )}
            aria-label={tip ? "Tips" : "Oppdatering"}
            placeholder={tip ? "Tips" : "Hva har skjedd siden sist?"}
            required
            maxLength={tip ? 2000 : 5000}
            rows={3}
            value={body}
            onChange={(event) => setBody(event.target.value)}
          />
          <input
            type="url"
            aria-label={tip ? "Kildelenke" : "Kildelenke (valgfritt)"}
            placeholder={tip ? "Kildelenke (https://…)" : "Kildelenke (valgfritt)"}
            required={tip}
            pattern="https://.*"
            maxLength={2000}
            className={composerField}
            value={source}
            onChange={(event) => setSource(event.target.value)}
            // An address pasted without its https:// (www.vg.no/…), or
            // with http://, takes the https:// a source needs.
            onBlur={() => setSource(withHttps(source))}
          />
          {(picking || uploading || images.length > 0) && (
            // Folded away, it stays while it holds photos, or some are on
            // their way.
            <ImagePicker
              id="update-composer-images"
              className={cx("px-2 pt-1 pb-2", !picking && "hidden")}
              value={images}
              onChange={setImages}
              onBusy={setUploading}
              max={tip ? 1 : 10}
              // A tip's photo is credited to the member who sent it.
              credits={tip ? undefined : credits}
            />
          )}
          <div className="mt-1 flex items-center gap-1 border-t border-border pt-1">
            <button
              type="button"
              className={composerTool}
              aria-expanded={picking}
              aria-controls="update-composer-images"
              onClick={() => setPicking(!picking)}
            >
              <ImagePlus size={16} aria-hidden="true" />
              {tip ? "Bilde" : "Bilder"}
              {images.length > 0 && (
                <small className="text-2xs tabular-nums">{images.length}</small>
              )}
            </button>
            <label className={composerTool} hidden={tip}>
              <i
                className={statusTone[status === "shelved" ? "proposed" : status].mark}
                aria-hidden="true"
              />
              <span className="sr-only">Prosjektstatus</span>
              <select
                className="cursor-pointer appearance-none bg-transparent outline-none"
                value={status}
                onChange={(event) => setMoved(event.target.value as Standing)}
              >
                {standingChoices.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className={cx(composerTool, "ml-auto")}
              onClick={finish}
            >
              Avbryt
            </button>
            {send}
          </div>
        </>
      )}
    </form>
  );
}

/**
 * Moderators edit a published update, or an event on the timeline, in its
 * place: its title, text, source and photos. A post keeps its text; an event
 * may be given text, told in full while it stays on the timeline.
 */
function UpdateEditor({
  update,
  onSave,
  onCancel,
}: {
  update: ProjectUpdate;
  onSave: (update: ProjectUpdate) => Promise<void>;
  onCancel: () => void;
}) {
  const post = isPost(update);
  const [title, setTitle] = useState(update.title);
  const [body, setBody] = useState(update.body ?? "");
  const [source, setSource] = useState(update.sourceUrl ?? "");
  // A consultation's deadline and who holds it; its link is the source.
  const consultation = update.consultation;
  const [deadline, setDeadline] = useState(consultation?.deadline ?? "");
  const [by, setBy] = useState(consultation?.by ?? "");
  const [images, setImages] = useState(
    () => update.images?.map((image) => image.src) ?? [],
  );
  const credits = usePhotoCredits(update.images);
  const [picking, setPicking] = useState(images.length > 0);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => titleRef.current?.focus({ preventScroll: true }), []);
  const pickerId = `update-images-${update.id}`;
  const ready = Boolean(
    title.trim() &&
      (!post || body.trim()) &&
      (!consultation ||
        (deadline >= update.date.slice(0, 10) && source.trim())),
  );
  async function save(event?: React.FormEvent) {
    event?.preventDefault();
    if (saving || uploading || !ready) return;
    setSaving(true);
    try {
      // Photos already there keep their caption.
      const known = new Map(update.images?.map((image) => [image.src, image]));
      await onSave({
        ...update,
        title: title.trim(),
        body: body.trim() || undefined,
        sourceUrl: source.trim() || undefined,
        images: images.length
          ? credits.photos(images).map((photo) => {
              const alt = known.get(photo.src)?.alt;
              return { ...photo, ...(alt && { alt }) };
            })
          : undefined,
        ...(consultation && {
          consultation: { deadline, by: by.trim() || undefined },
        }),
      });
    } finally {
      setSaving(false);
    }
  }
  return (
    <form
      className={cx(
        composerFrame,
        "flex-col items-stretch gap-0 rounded-2xl motion-safe:animate-menu-enter",
        composerMotion,
      )}
      aria-label={`Rediger ${update.title}`}
      data-update-editor=""
      onSubmit={save}
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
          event.preventDefault();
          void save();
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <input
        ref={titleRef}
        className={cx(composerField, "font-semibold")}
        aria-label="Overskrift"
        placeholder="Overskrift"
        required
        maxLength={200}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <textarea
        className={cx(
          composerText,
          "block max-h-100 min-h-[calc(3lh+10px)] min-w-0 flex-none resize-none field-sizing-content",
        )}
        aria-label={post ? "Oppdatering" : "Beskrivelse (valgfritt)"}
        placeholder={post ? "Hva har skjedd?" : "Beskrivelse (valgfritt)"}
        required={post}
        maxLength={5000}
        rows={3}
        value={body}
        onChange={(event) => setBody(event.target.value)}
      />
      {consultation && (
        <div className="flex flex-wrap items-center gap-x-2">
          <label className={cx(
              composerText,
              "flex min-h-8 w-auto min-w-0 flex-none items-center gap-2 text-muted",
            )}>
            Frist
            <input
              type="date"
              className="bg-transparent text-ink outline-none"
              aria-label="Høringsfrist"
              required
              min={update.date.length === 10 ? update.date : undefined}
              value={deadline}
              onChange={(event) => setDeadline(event.target.value)}
            />
          </label>
          <input
            className={cx(composerText, "min-h-8 min-w-40 flex-1")}
            aria-label="Hvem har den på høring"
            placeholder="Hvem? (f.eks. Oslo kommune)"
            maxLength={200}
            value={by}
            onChange={(event) => setBy(event.target.value)}
          />
        </div>
      )}
      <input
        type="url"
        aria-label={consultation ? "Lenke til høringen" : "Kildelenke (valgfritt)"}
        placeholder={consultation ? "Lenke til høringen: https://…" : "Kildelenke (valgfritt)"}
        required={Boolean(consultation)}
        pattern="https://.*"
        maxLength={2000}
        className={composerField}
        value={source}
        onChange={(event) => setSource(event.target.value)}
      />
      {(picking || uploading || images.length > 0) && (
        <ImagePicker
          id={pickerId}
          className={cx("px-2 pt-1 pb-2", !picking && "hidden")}
          value={images}
          onChange={setImages}
          onBusy={setUploading}
          max={10}
          credits={credits}
        />
      )}
      <div className="mt-1 flex items-center gap-1 border-t border-border pt-1">
        <button
          type="button"
          className={composerTool}
          aria-expanded={picking}
          aria-controls={pickerId}
          onClick={() => setPicking(!picking)}
        >
          <ImagePlus size={16} aria-hidden="true" />
          Bilder
          {images.length > 0 && (
            <small className="text-2xs tabular-nums">{images.length}</small>
          )}
        </button>
        <button
          type="button"
          className={cx(composerTool, "ml-auto")}
          onClick={onCancel}
        >
          Avbryt
        </button>
        <button
          type="submit"
          className={composerSend}
          disabled={saving || uploading || !ready}
          aria-label="Lagre oppdateringen"
        >
          <Check size={16} />
        </button>
      </div>
    </form>
  );
}

/** What a value taken away travels as, by key: JSON leaves out what's undefined. */
const emptied = {
  website: "",
  budget: 0,
  budgetSource: "",
  developerSource: "",
  plansSource: "",
  descriptionSource: "",
  nowAt: "",
  partOf: "",
  plans: [],
  related: [],
  images: [],
  budgetEstimates: [],
  yearEstimates: [],
  crossSections: [],
  mapDrawing: { roads: [] },
} satisfies Partial<Project>;

/** What a member's changes take away from the project as it was. */
function removals(changes: Partial<Project>, original: Project) {
  return Object.fromEntries(
    (Object.keys(emptied) as (keyof typeof emptied)[]).flatMap((key) =>
      key in changes && changes[key] === undefined && original[key] !== undefined
        ? [[key, emptied[key]]]
        : [],
    ),
  );
}

/** How long a project come back to waits for what it holds to reach down to where it was. */
const comeBackWithin = 2000;

/**
 * Scrolls `scroller` down to where it was left, and again as what it holds
 * comes in until it reaches that far, unless it's scrolled by hand first.
 */
function comeBackTo(scroller: HTMLElement | null, top: number) {
  if (!scroller || !top) return;
  const reached = () => {
    scroller.scrollTop = top;
    return Math.abs(scroller.scrollTop - top) < 2;
  };
  if (reached()) return;
  const until = performance.now() + comeBackWithin;
  const grown = new ResizeObserver(() => {
    if (performance.now() > until || reached()) stop();
  });
  const hands = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
  const stop = () => {
    grown.disconnect();
    for (const type of hands) scroller.removeEventListener(type, stop);
  };
  for (const child of scroller.children) grown.observe(child);
  for (const type of hands) scroller.addEventListener(type, stop, { passive: true });
  return stop;
}

/** Whether Escape closes the page. Told apart from its props: a page on its way out drew all of itself again to stop listening. */
const EscapeContext = createContext(false);
function CloseOnEscape({ onEscape }: { onEscape: () => void }) {
  usePanelEscape(use(EscapeContext), onEscape);
  return null;
}

function ProjectPost({
  project: listed,
  track,
  initialUpdateId,
  initialCommentId,
  initialSection,
  initialScroll = 0,
  initialEdit = false,
  initialResearch,
  closeRef,
  onEditing,
  onClose,
  mobile = false,
  feedback,
  saved,
  onSave,
  onNotify,
}: Omit<Props, "closeOnEscape">) {
  // What only its own page shows loads as it opens, unless the page was
  // rendered with it; until then it shows as the list has it.
  const record = useProjectRecord(listed);
  const project: ListProject = record ?? listed;
  // Loaded as the project opens, unless the page was rendered with them.
  const comments = useComments(projectComments(project.id));
  const contentRef = useRef<HTMLDivElement>(null);
  /**
   * What it holds, by a selector or an id: a project it was opened from (in
   * Lesemodus), or another's page on its way out, has some of the same ids.
   */
  const inPost = (selector: string) =>
    contentRef.current?.closest("[data-project-post]")?.querySelector<HTMLElement>(selector);
  const own = (id: string) => inPost(`#${CSS.escape(id)}`);
  // Stepped back to: as it was left.
  const [left] = useState(() => (track?.returned ? leftAt.get(track.id) : undefined));
  const tabScroll = useRef<Record<string, number>>({});
  const { user, canModerate, requireLogin } = useAuth();
  const { editProject, mutate, suggest, projects } = useCommunity();
  // Phones: the sheet up to its full height, or up a step from its header alone.
  const expandPanel = usePanelExpand();
  const unfoldPanel = usePanelUnfold();
  // The research edit mode first opens with, then what saving resolves.
  const research = useRef(initialResearch);
  const researched = useRef<(() => void) | null>(null);
  /** Saves a change to the project as it stands (see `editProject`). */
  const onUpdate = (change: (current: Project) => Project, membership?: boolean) =>
    editProject(project.id, change, membership);
  const [discussionSort, setDiscussionSort] =
    useState<DiscussionSort>("relevant");
  // Each update's comments keep an order of their own.
  const [updateSorts, setUpdateSorts] = useState<
    Record<string, DiscussionSort>
  >({});
  // A project with updates opens on them, its events dated by a month or
  // a year as much as its posts: what has happened says more than an empty
  // discussion. A linked comment opens its tab, the discussion's until the
  // comments say it's under an update. Track pressed opens on what runs
  // there.
  const [tab, setTab] = useState<string>(
    () =>
      left?.tab ??
      (track && "departures") ??
      initialSection ??
      (initialUpdateId
        ? "updates"
        : !initialCommentId && projectEvents(project).length > 0
          ? "updates"
          : "discussion"),
  );
  // Updates whose comment section is open; mounted ones stay for the collapse.
  const [openComments, setOpenComments] = useState<Record<string, boolean>>({});
  // Where the linked comment lives: an update's id, or "" for the discussion.
  const linkedHome =
    initialCommentId && comments
      ? commentHome(comments, initialCommentId)
      : undefined;
  // A comment opened, now or while the project is open, shows where it lives.
  const [shownCommentId, setShownCommentId] = useState<string>();
  if (initialCommentId && comments && initialCommentId !== shownCommentId) {
    setShownCommentId(initialCommentId);
    setTab(linkedHome ? "updates" : "discussion");
    if (linkedHome)
      setOpenComments((open) => ({ ...open, [linkedHome]: true }));
  }
  const [highlightId, setHighlightId] = useState(initialUpdateId || "");
  // The update a moderator is editing in place.
  const [editingUpdate, setEditingUpdate] = useState<string>();
  function stopEditingUpdate(id: string) {
    setEditingUpdate(undefined);
    requestAnimationFrame(() =>
      inPost(`#update-${CSS.escape(id)} [data-edit-update]`)?.focus({
        preventScroll: true,
      }),
    );
  }
  async function saveUpdate(next: ProjectUpdate) {
    try {
      await onUpdate((current) => ({
        ...current,
        updates: current.updates.map((update) =>
          update.id === next.id ? next : update,
        ),
      }));
      stopEditingUpdate(next.id);
      onNotify("Oppdateringen er lagret");
    } catch (error) {
      onNotify(errorMessage(error, "Kunne ikke lagre oppdateringen."), { error: true });
    }
  }
  const [copied, setCopied] = useState(false);
  // Edit mode works on a draft; only the changed fields are saved: changed
  // from the record editing began from, not from what others make of it
  // meanwhile, which would read as undoing their work.
  const [draft, setDraft] = useState<Project | null>(null);
  const [original, setOriginal] = useState<Project | null>(null);
  const [stage, setStage] = useState<EditStage>("edit");
  const [savingEdit, setSavingEdit] = useState(false);
  const [uploading, setUploading] = useState(false);
  // Members' edits become a suggestion, with an optional note.
  const [note, setNote] = useState("");
  const [deleting, setDeleting] = useState<"confirm" | "busy" | null>(null);
  // "Historikk": the project's changes, a view in its panel with back.
  const [history, setHistory] = useState(false);
  // Asked to edit before the record was in: editing starts as it arrives.
  const [editPending, setEditPending] = useState(false);
  // The editor's code, once in (`editPart`).
  const [editCode, setEditCode] = useState(() => editPart.loaded);
  const signedIn = Boolean(user);
  useEffect(() => {
    if (!signedIn || editCode) return;
    let live = true;
    const idle = window.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 200));
    idle(() => void editPart.load().then((code) => live && setEditCode(code), () => {}));
    return () => {
      live = false;
    };
  }, [signedIn, editCode]);
  const changed = draft && original && editCode ? editCode.changedFields(draft, original) : [];
  const dirty = changed.length > 0;
  const edit = draft && original && editCode ? {
    draft,
    original,
    changed,
    change: (patch: Partial<Project> | ((draft: Project) => Partial<Project>)) =>
      setDraft(
        (current) =>
          current && {
            ...current,
            ...(typeof patch === "function" ? patch(current) : patch),
          },
      ),
    uploading,
    onUploading: setUploading,
    showErrors: true,
    revert: (id: FieldId) => {
      const saved = editCode.toDraft(original);
      setDraft(
        (current) =>
          current && {
            ...current,
            ...Object.fromEntries(
              editCode.fields[id].keys.map((key) => [key, saved[key]]),
            ),
          },
      );
    },
  } : null;
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  // With unsaved edits, a sheet swiped down asks first, as ✕ does; left in
  // any other way (Back, another project, Lagret), they're kept, and a
  // toast says so with the way back to them.
  const unsaved = useRef<KeptEdit | null>(null);
  useLayoutEffect(() => {
    unsaved.current = dirty && !savingEdit && draft && original ? { draft, original } : null;
  });
  const { id: editedId, title: editedTitle } = project;
  useEffect(
    () => () => {
      if (closeRef) closeRef.current = null;
      if (!unsaved.current) return;
      keepEdit(editedId, unsaved.current);
      notify(`Endringene i «${editedTitle}» er ikke lagret`, {
        info: true,
        action: { label: "Fortsett", run: () => openProject(editedId, { edit: true }) },
      });
    },
    // As it was when it closed.
    [closeRef, editedId, editedTitle],
  );
  // The figure the editor was opened to fill in, where it starts.
  const [toFill, setToFill] = useState<MissingFigure>();
  function fillIn(figure?: MissingFigure) {
    setToFill(figure);
    startEditing();
  }
  function startEditing() {
    if (
      !canModerate &&
      !requireLogin("Du må være logget inn for å foreslå endringer.", {
        type: "edit",
        projectId: project.id,
      })
    )
      return;
    // Edits are made to the whole record, never the list's form, with
    // the editor's code: editing starts once both are in.
    const code = editCode ?? editPart.loaded;
    setEditPending(!record || !code);
    if (!code)
      void editPart.load().then(setEditCode, () =>
        onNotify("Kunne ikke åpne redigeringen.", { error: true }),
      );
    if (!record || !code) return;
    // Where it was left, unless an agent's research is what's opened.
    const left = research.current ? undefined : takeEdit(project.id);
    const start = left?.draft ?? code.toDraft(record);
    const raw = canModerate ? research.current?.raw : undefined;
    const read = raw ? research.current!.read(raw, start, projects) : undefined;
    researched.current = read && !("error" in read) ? research.current!.onSaved : null;
    research.current = undefined;
    setOriginal(left?.original ?? record);
    setDraft(read && !("error" in read) ? { ...start, ...read.patch } : start);
    setUploading(false);
    setNote("");
    setStage("edit");
    contentRef.current?.scrollTo({ top: 0 });
    // Its dock, with what saves it, stands at the sheet's foot.
    expandPanel?.();
  }
  function stopEditing() {
    setDraft(null);
    setOriginal(null);
    setUploading(false);
    setStage("edit");
    setToFill(undefined);
    focusActions();
  }
  /** Back on the project from a view of its own: to the way that led there. */
  function focusActions() {
    requestAnimationFrame(() =>
      inPost(
        // The edit button, or the menu it has moved into.
        '[data-project-actions] [aria-label="Rediger prosjekt"], [data-project-actions] [aria-label="Foreslå endring"], [data-project-actions] [data-overflow-menu]',
      )?.focus({ preventScroll: true }),
    );
  }
  // The project stays under its history, hidden: a half-written update is
  // still there, and it opens where it was scrolled to.
  const scrolledTo = useRef(0);
  function openHistory() {
    scrolledTo.current = contentRef.current?.scrollTop ?? 0;
    setHistory(true);
    unfoldPanel?.();
  }
  function closeHistory() {
    flushSync(() => setHistory(false));
    contentRef.current?.scrollTo({ top: scrolledTo.current, behavior: "instant" });
    focusActions();
  }
  /** Closing (✕, Esc) steps out of a review, then out of edit mode, first. */
  function close() {
    if (history) return closeHistory();
    if (!draft) return onClose();
    // Folded, what the dock asks isn't in sight: it's asked again.
    if (stage !== "edit" && !unfoldPanel) return setStage("edit");
    if (!dirty) return stopEditing();
    setStage("discard");
    // Asked in the dock: from a sheet swiped away, once it has come back.
    if (expandPanel) requestAnimationFrame(() => setTimeout(expandPanel));
  }
  useLayoutEffect(() => {
    if (closeRef) closeRef.current = dirty ? close : null;
  });
  const editing = Boolean(draft);
  useLayoutEffect(() => {
    if (!editing || !onEditing) return;
    onEditing(true);
    return () => onEditing(false);
  }, [editing, onEditing]);
  // Back from logging in to suggest a change: edit mode again.
  const member = Boolean(user?.username);
  const resumeEdit = useEffectEvent(() => startEditing());
  useEffect(() => {
    // Not cancelled: the intent is already taken.
    if (member && takeLoginIntent("edit", project.id))
      requestAnimationFrame(resumeEdit);
  }, [member, project.id]);
  useEffect(() => {
    if (initialEdit) requestAnimationFrame(resumeEdit);
  }, [initialEdit, project.id]);
  const recordIn = Boolean(record) && Boolean(editCode);
  useEffect(() => {
    if (editPending && recordIn) requestAnimationFrame(resumeEdit);
  }, [editPending, recordIn]);
  async function saveEdits() {
    if (!draft || !original || !editCode || !dirty || savingEdit || uploading) return;
    setSavingEdit(true);
    try {
      const changes = editCode.changesToSave(draft, changed);
      if (canModerate) {
        await onUpdate(
          // Over the project as it is now: what others saved meanwhile stays.
          (current) => editCode.applyChanges(current, changes, { trusted: true }),
          "partOf" in changes || "sections" in changes,
        );
        stopEditing();
        researched.current?.();
        researched.current = null;
        onNotify(
          changed.length === 1
            ? "Endringen er lagret"
            : `${changed.length} endringer er lagret`,
        );
      } else {
        await suggest({
          kind: "correction",
          projectId: project.id,
          changes: { ...changes, ...removals(changes, original) },
          note,
        });
        stopEditing();
        onNotify("Forslaget er sendt");
      }
    } catch (error) {
      onNotify(
        errorMessage(
          error,
          canModerate
            ? "Kunne ikke lagre endringene."
            : "Kunne ikke sende forslaget.",
        ),
        { error: true },
      );
    } finally {
      setSavingEdit(false);
    }
  }
  const now = useNow();
  // Oppdateringer tells the timeline: each entry an event or phase on it.
  // Phases still ahead are the head's to show, not news.
  const news = (subject: ListProject) =>
    timelineEntries(subject, now).filter(
      (entry) => entry.kind === "event" || !entry.upcoming,
    );
  const entries = news(project);
  // Where each step's date is from, and the Ferdig its year history is told under.
  const sourceOf = (id: string) =>
    record?.timeline.find((step) => step.id === id)?.source;
  const finishId = record?.timeline[finishIndex(record.timeline)]?.id;
  const timeline = {
    ids: new Set(entries.map((entry) => entry.id)),
    onOpen: readUpdate,
  };
  // Newest first; each has comments of its own.
  const updates = projectEvents(project).reverse();
  const counts = commentCounts(comments ?? []);
  const newest = updates.find(isPost);
  const newestCount = (newest && counts.get(newest.id)) || 0;
  // Updates are the project's own record; the discussion follows them. What
  // runs on track that was pressed comes first.
  const tabs = [
    ...(track
      ? [{ id: "departures", label: "Avganger", icon: TrainFront }]
      : []),
    {
      id: "updates",
      label: "Oppdateringer",
      icon: Megaphone,
    },
    {
      id: "discussion",
      label: "Kommentarer",
      icon: MessageCircle,
    },
  ];
  const ownNow = useEffectEvent(own);
  const comeBack = useEffectEvent(() => comeBackTo(contentRef.current, initialScroll));
  useLayoutEffect(() => comeBack(), []);
  useEffect(() => {
    // In the frame it first draws in, so the style it asks for is the
    // frame's own rather than one more on the way; unless focus has moved on
    // by then (a key or a press as the page came alive), which it keeps. Not
    // to the body: a card that opened it and went from view lost it there.
    const before = document.activeElement;
    const frame = requestAnimationFrame(() => {
      const now = document.activeElement;
      if (now && now !== before && now !== document.body) return;
      ownNow("project-card-title")?.focus({ preventScroll: true });
    });
    const scrollTo = (id: string) =>
      requestAnimationFrame(() =>
        ownNow(id)?.scrollIntoView({ block: "start" }),
      );
    if (initialUpdateId) scrollTo(`update-${initialUpdateId}`);
    else if (initialSection) scrollTo("project-sections");
    return () => cancelAnimationFrame(frame);
  }, [project.id, initialUpdateId, initialSection]);
  // A pressed stretch's page opens where it was left when one steps back to
  // it, from a line that runs there or another project on it.
  useLayoutEffect(() => {
    const root = contentRef.current;
    if (left && root) root.scrollTop = tabsTop(root) + left.past;
  }, [left]);
  const pressed = track?.id;
  const shownTab = useRef(tab);
  useEffect(() => {
    shownTab.current = tab;
  }, [tab]);
  useLayoutEffect(() => {
    const root = contentRef.current;
    if (!pressed || !root) return;
    return () => {
      // Closed before it was all drawn (`whole`): there's no place to keep.
      if (!root.querySelector("#project-sections")) return;
      leftAt.set(pressed, { tab: shownTab.current, past: root.scrollTop - tabsTop(root) });
    };
  }, [pressed]);
  /**
   * Tabs share everything above them, so switching keeps the scroll position.
   * Once scrolled past the tab bar, each tab returns to where it was left.
   */
  function selectTab(next: string) {
    const root = contentRef.current;
    const tabs = own("project-sections");
    if (!root || !tabs || next === tab) return setTab(next);
    // Pinned under the header floating over the scroll.
    const pinAt =
      tabs.getBoundingClientRect().top -
      root.getBoundingClientRect().top -
      (parseFloat(getComputedStyle(root).scrollPaddingTop) || 0) +
      root.scrollTop;
    const pinned = root.scrollTop >= pinAt - 1;
    tabScroll.current[tab] = root.scrollTop;
    flushSync(() => setTab(next));
    if (pinned)
      root.scrollTop = Math.max(pinAt, tabScroll.current[next] ?? pinAt);
  }
  function readUpdate(id: string) {
    setTab("updates");
    setHighlightId(id);
    requestAnimationFrame(() => own(`update-${id}`)?.scrollIntoView({ block: "start" }));
  }
  // The discussion says how many are talking under the newest update.
  const notice = newest && newestCount > 0 && (
    <button
      type="button"
      className={cx(commentsRow, "mb-3")}
      data-latest-comments=""
      data-press=""
      onClick={() => {
        setOpenComments((open) => ({ ...open, [newest.id]: true }));
        readUpdate(newest.id);
      }}
    >
      <MessagesSquare size={18} aria-hidden="true" />
      <span className="min-w-0">
        {newestCount} {newestCount === 1 ? "kommentar" : "kommentarer"} under
        nyeste oppdatering
      </span>
      <ArrowRight size={18} aria-hidden="true" />
    </button>
  );
  /**
   * Nothing said under an update yet: a quiet word on its date line rather
   * than a line of its own, so a run of updates without comments reads as
   * their titles alone. Left out until the comments are in, so it never
   * shows on one that has them.
   */
  const firstComment = (update: ProjectUpdate) =>
    comments && !counts.get(update.id) && !openComments[update.id] ? (
      <button
        type="button"
        className={cx(
          "relative font-medium text-muted underline-offset-3 hover:text-ink hover:underline",
          // Taller to touch than the line it sits in.
          "after:absolute after:-inset-x-1 after:-inset-y-2.5",
        )}
        data-no-comments=""
        data-comments-toggle=""
        aria-label={`Kommenter «${update.title}»`}
        aria-expanded={false}
        aria-controls={`update-comments-${update.id}`}
        onClick={() => writeFirstComment(update.id)}
      >
        Kommenter
      </button>
    ) : undefined;
  /** An event's text, photos, source and comments, under its heading. */
  const updateDetails = (update: ProjectUpdate) => {
    const open = !!openComments[update.id];
    const count = counts.get(update.id) ?? 0;
    const sort = updateSorts[update.id] ?? "relevant";
    const setSort = (next: DiscussionSort) =>
      setUpdateSorts((sorts) => ({ ...sorts, [update.id]: next }));
    return (
      <>
        <ConsultationLine update={update} />
        {(() => {
          const parts = update.body?.split("\n\n").filter(Boolean) ?? [];
          if (!parts.length && !update.sourceUrl) return null;
          return (
            <div className="space-y-2.5 text-body leading-[1.6] wrap-anywhere text-ink-soft">
              {(parts.length ? parts : [""]).map((paragraph, index, all) => (
                <p key={index} className="whitespace-pre-wrap">
                  {joined(paragraph)}
                  {index === all.length - 1 && update.sourceUrl && (
                    <>
                      {paragraph && " "}
                      <SourceLink href={update.sourceUrl} />
                    </>
                  )}
                </p>
              ))}
            </div>
          );
        })()}
        {!!update.images?.length && (
          <div className="mt-3 max-md:mt-2.5">
            <ImageGallery
              images={update.images}
              label={`Bilder til ${update.title}`}
              className="photo-2-1 max-md:photo-3-2"
            />
          </div>
        )}
        {(count > 0 || open) && (
          <div className="mt-2.5">
            <button
              type="button"
              className={cx(
                commentsRow,
                "[&>svg:last-child]:transition-transform [&>svg:last-child]:duration-240 motion-reduce:[&>svg:last-child]:transition-none",
                "aria-expanded:[&>svg:last-child]:rotate-180",
              )}
              data-comments-toggle=""
              aria-expanded={open}
              aria-controls={`update-comments-${update.id}`}
              onClick={() => toggleComments(update.id)}
            >
              <MessagesSquare size={18} aria-hidden="true" />
              {/* Said as the notice in Kommentarer says it. */}
              <span className="min-w-0 flex-1 tabular-nums">
                {open
                  ? "Skjul kommentarer"
                  : `${count} ${count === 1 ? "kommentar" : "kommentarer"}`}
              </span>
              <ChevronDown size={18} aria-hidden="true" />
            </button>
          </div>
        )}
        {/* An update's own comment section, unfolding below its actions. */}
        <div
          id={`update-comments-${update.id}`}
          className={cx(
            "grid grid-rows-[0fr] opacity-0 transition-[grid-template-rows,opacity] duration-280 ease-out-soft motion-reduce:transition-none",
            "data-[open=true]:grid-rows-[1fr] data-[open=true]:opacity-100",
          )}
          data-update-comments=""
          data-open={open}
          inert={!open}
        >
          {/* Clip, not hidden: the mobile dock inside must stay sticky. Its
              margin spares focus rings, hover washes and a linked comment's
              glow, as in the comments' own folds. */}
          <div className="-mx-2 min-h-0 overflow-clip px-2 [overflow-clip-margin:8px]">
            {update.id in openComments &&
              (comments ? (
                <ProjectDiscussion
                  projectId={project.id}
                  comments={comments}
                  updates={updates}
                  updateId={update.id}
                  initialCommentId={
                    linkedHome === update.id ? initialCommentId : undefined
                  }
                  sort={sort}
                  onSortChange={setSort}
                  onNotify={onNotify}
                />
              ) : (
                <LoadingState className="min-h-32">Henter kommentarer …</LoadingState>
              ))}
            {update.id in openComments && (
              <CommentsDock
                id={update.id}
                open={open}
                onClose={() => toggleComments(update.id)}
              />
            )}
          </div>
        </div>
      </>
    );
  };
  /** Opens an update's comments with the composer ready, once logged in. */
  function writeFirstComment(id: string) {
    if (!requireLogin("Du må være logget inn for å kommentere.")) return;
    flushSync(() => setOpenComments((open) => ({ ...open, [id]: true })));
    requestAnimationFrame(() =>
      inPost(`#update-comments-${CSS.escape(id)} textarea`)?.focus({
        preventScroll: true,
      }),
    );
  }
  function toggleComments(id: string) {
    setOpenComments((open) => ({ ...open, [id]: !open[id] }));
  }
  async function share() {
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}${projectHref(project.id, project.slug)}`,
      );
      setCopied(true);
      onNotify("Lenke kopiert");
      setTimeout(() => setCopied(false), 2500);
    } catch {
      onNotify("Kopier prosjektets lenke fra adressefeltet i nettleseren.", {
        error: true,
      });
    }
  }
  // Phones: the system's share sheet, the link sent on with the title.
  // Closed without sending, nothing more is said.
  const canSend =
    mobile && typeof navigator !== "undefined" && typeof navigator.share === "function";
  function send() {
    navigator
      .share({
        title: project.title,
        url: `${window.location.origin}${projectHref(project.id, project.slug)}`,
      })
      .catch(() => {});
  }
  async function deleteProject() {
    setDeleting("busy");
    try {
      await mutate({ action: "delete-project", projectId: project.id });
      setDeleting(null);
      onClose();
      onNotify("Prosjektet er slettet");
    } catch (error) {
      setDeleting("confirm");
      onNotify(errorMessage(error, "Kunne ikke slette prosjektet."), { error: true });
    }
  }
  // Pressed, a project shows its photo and title at once, and what's under
  // them a frame or two later: drawn in one go, a phone's sheet stood still
  // for as long as all of it took. All of it at once where it's come back to,
  // so it's scrolled to where it was in its first frame.
  const whole = useAfterPaint(
    Boolean(initialEdit || initialUpdateId || initialCommentId || initialSection || initialScroll || left),
  );
  const photos = projectPhotos(project);
  const gallery = photos.length > 0 && (
    <ImageGallery
      images={photos}
      label={`Bilder av ${project.title}`}
      className={cover}
      // Led by the cover, loaded at once.
      cover={hasPhoto(project)}
      // Phones: edge to edge under the header.
      bleed={mobile}
    />
  );
  const actions = {
    onEdit: () => fillIn(),
    onDelete: canModerate ? () => setDeleting("confirm") : undefined,
    suggest: !canModerate,
    copied,
    saved,
    onSave,
    onShare: share,
    onSend: canSend ? send : undefined,
    onHistory: openHistory,
    guest: !user,
  };
  // Phones: the photo leads the post, out to the sheet's top edge.
  const leadPhoto = mobile && Boolean(gallery) && !draft;
  const told = history && !draft;
  useLayoutEffect(() => markPhoto(contentRef.current, "data-photo-led", leadPhoto && !told));
  const yearHistory = yearDrift(project);
  const content = (
    <ProjectEditContext value={edit}>
      <CloseOnEscape onEscape={close} />
      <CloseOnEscape onEscape={close} />
      {told && (
        <PanelFrameContext
          value={{
            mobile,
            onClose,
            closeLabel: "Lukk prosjekt",
            closeUntipped: true,
          }}
        >
          <div className="relative flex min-h-0 flex-1 flex-col" data-project-sheet="">
            <ProjectHistory project={project} onBack={closeHistory} />
          </div>
        </PanelFrameContext>
      )}
      <article
        // The header floats over the scroll below (`underHeader`).
        className="relative flex h-full min-h-0 flex-col"
        hidden={told}
        data-project-post={project.id}
      >
        <ProjectPostHeader
          project={project}
          onClose={close}
          mobile={mobile}
          actions={actions}
          scrollRootRef={contentRef}
          photos={Boolean(gallery)}
          covered={told}
        />
        <div className="relative flex min-h-0 flex-1 flex-col" data-project-sheet="">
        <div
          ref={contentRef}
          className={cx(
            "min-h-0 flex-1 scroller",
            "overflow-y-auto overscroll-contain",
            underHeader,
            // Editing, the dock keeps to the bottom edge, so no padding past it.
            draft
              ? "pb-(--drawer-keyboard-inset,0px)"
              : "pb-[calc(24px+var(--drawer-keyboard-inset,0px))]",
            // Phones: a leading photo runs to the sheet's top edge (it
            // drops its border), so the scroll takes the sheet's corners and
            // its surface. The scroll, not the post: the bar's blur over it
            // must not be clipped round (see `EdgeBlur`). The surface starts
            // under the photo's top, scrolling with it, so no light hairline
            // shows over the photo's edge at a dragged sheet's half pixels.
            leadPhoto &&
              "rounded-t-sheet overflow-x-hidden bg-local bg-[linear-gradient(transparent_30px,var(--color-surface)_30px)]",
          )}
          data-project-scroll=""
          data-drawer-scroll
        >
          <div>
            <section
              className="px-4.5 pt-0.5 pb-2 md:px-gutter-scroll md:pt-1"
              aria-label="Om prosjektet"
            >
              {draft ? (
                // Fields follow the description, where the map has room.
                <div className="pt-3 pb-2" data-project-header-hero="">
                  <EditFields startAt={toFill} />
                </div>
              ) : (
                <>
                  {/* Phones: the photo leads, the actions over it and the
                      title under it. */}
                  {mobile && gallery && (
                    <>
                      {/* Edge to edge, out of the section's padding, the
                          sheet's grip and the actions over a shade at its
                          top. */}
                      <div
                        className={cx(
                          "relative -mx-4.5 -mt-0.5 mb-4 group-data-faced/drawer-popup:invisible",
                          "after:pointer-events-none after:absolute after:inset-x-0 after:top-0 after:h-20 after:bg-linear-to-b after:from-scrim/30 after:to-transparent",
                        )}
                        data-lead-gallery=""
                      >
                        {gallery}
                      </div>
                      <ProjectTitle project={project} />
                    </>
                  )}
                  {/* Desktop: its place and figures, its phases, then its
                      photos. */}
                  <ProjectMeta
                    project={project}
                    timeline={timeline}
                    mobile={mobile}
                    whole={whole}
                    trackLength={track?.length}
                  >
                    {/* Under the timeline it asks about. */}
                    {whole && record && <ProjectQuestion project={record} onNotify={onNotify} />}
                    {!mobile && gallery && (
                      <div className="mt-5">{gallery}</div>
                    )}
                  </ProjectMeta>
                  {whole && <>
                  <ProjectIntro project={project} record={record} />
                  {record && <ConsultationNotice project={record} />}
                  {record?.crossSections?.length || record?.mapDrawing ? <ProjectStreet project={record} /> : null}
                  <ProjectRelations project={project} />
                  {/* Members fill in what's missing from here; moderators
                      edit from the menu. */}
                  {!canModerate && (
                    <MissingFigures project={project} onSuggest={fillIn} />
                  )}
                  {record && (
                    <ProjectFreshness project={record} onHistory={openHistory} onNotify={onNotify} />
                  )}
                  </>}
                </>
              )}
            </section>
            {/* The head marked off from what's written on it by the tabs'
                own rule. */}
            {whole && <nav
              className="relative mx-4.5 mt-3 border-b border-transparent md:mx-gutter-scroll"
              hidden={Boolean(draft)}
              id="project-sections"
              aria-label="Prosjektinnhold"
            >
              {/* The rule, a thing of its own, as a list's rows' are: a
                  phone's sheet lengthens it as it widens (sheet-shape.ts). */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 -bottom-px h-px overflow-clip"
              >
                <span className="block h-px bg-border" />
              </span>
              <div
                className={cx("flex items-center", track ? "gap-6 max-xs:gap-3 narrow:gap-4" : "gap-6")}
              >
                {tabs.map(({ id, label, icon: Icon }, index) => (
                  <button
                    type="button"
                    key={id}
                    className={cx(
                      "relative -mb-px flex min-h-11 items-center justify-center gap-1.75 border-b-2 border-transparent",
                      // Each reaches halfway across the gap to its
                      // neighbours, so none is dead.
                      "after:absolute after:inset-y-0",
                      index > 0 ? "after:-left-3" : "after:left-0",
                      index < tabs.length - 1 ? "after:-right-3" : "after:right-0",
                      tabLabel,
                      "hover:text-ink",
                      "aria-pressed:border-ink aria-pressed:text-ink",
                      // Three have room for their icons on desktop alone.
                      track ? "max-md:[&>svg]:hidden narrow:[&>svg]:hidden" : "max-xs:[&>svg]:hidden",
                    )}
                    aria-pressed={tab === id}
                    aria-controls={`project-panel-${id}`}
                    data-press=""
                    onClick={() => selectTab(id)}
                  >
                    <Icon size={16} />
                    <span>{label}</span>
                  </button>
                ))}
                {/* The comments' order, on their tab's own line; a third
                    tab takes the room, and the comments head themselves. */}
                {!track && tab === "discussion" && (counts.get("") ?? 0) > 1 && (
                  // Narrow, its icon alone; the menu names the order.
                  <div className="ml-auto max-sm:[&_[data-slot=choice-trigger]>span]:sr-only">
                    <DiscussionSortSelect
                      value={discussionSort}
                      onChange={setDiscussionSort}
                    />
                  </div>
                )}
              </div>
            </nav>}
            <div
              className="px-4.5 pt-4.5 pb-8 md:px-gutter-scroll md:pt-5"
            >
              <BelowTabs
                className="min-w-0"
                hidden={Boolean(draft)}
                now={Boolean(
                  initialUpdateId || initialCommentId || initialSection || initialScroll || left,
                )}
              >
                {() => {
                // The same told in full, once the record is in.
                const recordEntries = record ? news(record) : [];
                return <>
                {track && (
                  <section
                    id="project-panel-departures"
                    hidden={tab !== "departures"}
                    aria-label="Avganger"
                  >
                    {track.trains}
                  </section>
                )}
                <div
                  id="project-panel-discussion"
                  hidden={tab !== "discussion"}
                >
                  {comments ? (
                    <ProjectDiscussion
                      projectId={project.id}
                      comments={comments}
                      updates={updates}
                      initialCommentId={
                        linkedHome === "" ? initialCommentId : undefined
                      }
                      notice={notice}
                      headed={Boolean(track)}
                      sort={discussionSort}
                      onSortChange={setDiscussionSort}
                      onNotify={onNotify}
                    />
                  ) : (
                    <LoadingState className="min-h-32">Henter kommentarer …</LoadingState>
                  )}
                </div>
                <section
                  id="project-panel-updates"
                  hidden={tab !== "updates"}
                  aria-label="Prosjektoppdateringer"
                >
                  {/* Told in full from the record, as it arrives. */}
                  {record ? (
                  <>
                  <UpdateComposer
                    key={canModerate ? "update" : "tip"}
                    project={record}
                    onUpdate={onUpdate}
                    onTip={
                      canModerate
                        ? undefined
                        : (tip) =>
                            suggest({
                              kind: "update",
                              projectId: project.id,
                              ...tip,
                            })
                    }
                    onNotify={onNotify}
                    onPublished={readUpdate}
                    empty={!recordEntries.length}
                  />
                  {recordEntries.length > 0 && (
                    <div className={styles.timeline}>
                      {recordEntries.map((entry) => (
                        <article
                          id={`update-${entry.id}`}
                          key={entry.id}
                          className={styles.entry}
                          data-entry={entry.kind}
                          data-upcoming={entry.upcoming || undefined}
                          data-current={
                            (entry.kind === "phase" && entry.current) ||
                            undefined
                          }
                          data-shelved={
                            (entry.kind === "phase" && entry.step.shelved) ||
                            undefined
                          }
                          style={
                            entry.kind === "phase"
                              ? ({
                                  "--tone": `var(--color-status-${entry.step.phase})`,
                                } as React.CSSProperties)
                              : undefined
                          }
                          data-highlighted={highlightId === entry.id}
                        >
                          {entry.kind === "event" &&
                          editingUpdate === entry.id ? (
                            <UpdateEditor
                              update={entry.event}
                              onSave={saveUpdate}
                              onCancel={() => stopEditingUpdate(entry.id)}
                            />
                          ) : (
                            <>
                              <EntryHeading
                                entry={entry}
                                action={
                                  entry.kind === "event"
                                    ? firstComment(entry.event)
                                    : undefined
                                }
                                onEdit={
                                  canModerate && entry.kind === "event"
                                    ? () => setEditingUpdate(entry.id)
                                    : undefined
                                }
                              />
                              {entry.kind === "event" ? (
                                updateDetails(entry.event)
                              ) : (
                                <>
                                  {sourceOf(entry.step.id) && (
                                    <p className="mt-1 text-ui leading-normal">
                                      <SourceLink href={sourceOf(entry.step.id)!} />
                                    </p>
                                  )}
                                  {/* When it was due before. */}
                                  {entry.step.id === finishId &&
                                    yearHistory && (
                                      <FigureList
                                        drift={yearHistory}
                                        show={showYear}
                                        earlier="Tidligere anslått"
                                        className="mt-3 max-w-md"
                                      />
                                    )}
                                </>
                              )}
                            </>
                          )}
                        </article>
                      ))}
                    </div>
                  )}
                  </>
                  ) : (
                    <LoadingState className="min-h-32">Henter oppdateringer …</LoadingState>
                  )}
                </section>
                </>;
                }}
              </BelowTabs>
            </div>
          </div>
          {draft && (
            <EditBar
              stage={stage}
              saving={savingEdit}
              onStage={setStage}
              onConfirm={() => void saveEdits()}
              onDiscard={stopEditing}
              suggestion={
                canModerate ? undefined : { note, onNote: setNote }
              }
            />
          )}
        </div>
        </div>
      </article>
      {feedback}
      {/* Phones: the sheet slides away as the deletion starts. */}
      {deleting === "confirm" && mobile && (
        <ActionSheet
          label="Slette prosjektet?"
          title="Slette prosjektet?"
          cancel
          actions={[
            {
              id: "delete-project",
              label: "Slett prosjekt",
              detail: `«${project.title}» forsvinner for alle, med oppdateringer, kommentarer og forslag. Dette kan ikke angres.`,
              icon: <Trash2 size={20} />,
              danger: true,
              onSelect: () => void deleteProject(),
            },
          ]}
          onClose={() => setDeleting(null)}
        />
      )}
      {deleting && !mobile && (
        <Dialog
          title="Slette prosjektet?"
          closeButton={false}
          className="w-[400px]"
          initialFocusSelector="[data-delete-cancel]"
          onClose={() => deleting !== "busy" && setDeleting(null)}
        >
          <div className="p-5">
            <h2 className="text-title">Slette prosjektet?</h2>
            <p className="mt-1.5 text-ui text-muted">
              «{project.title}» forsvinner for alle, med oppdateringer,
              kommentarer og forslag. Dette kan ikke angres.
            </p>
            <div className="mt-5 flex justify-end gap-2 max-sm:flex-col-reverse">
              <button
                type="button"
                className={secondaryButton}
                disabled={deleting === "busy"}
                data-delete-cancel=""
                onClick={() => setDeleting(null)}
              >
                Avbryt
              </button>
              <button
                type="button"
                className={dangerButton}
                disabled={deleting === "busy"}
                onClick={() => void deleteProject()}
              >
                {deleting === "busy" ? "Sletter …" : "Slett prosjekt"}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </ProjectEditContext>
  );
  return content;
}

// Explorer re-renders as the map moves and drawers are dragged; the open
// project only with what it's given (stable callbacks, see explorer.tsx).
const Page = memo(ProjectPost);

export default function ProjectPostPanel({ closeOnEscape = false, ...props }: Props) {
  return (
    <EscapeContext value={closeOnEscape}>
      <Page {...props} />
    </EscapeContext>
  );
}
