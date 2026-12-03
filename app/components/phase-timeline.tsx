"use client";
import { CrossIcon } from "./drawn-icons";
import {
  type CSSProperties,
  Fragment,
  type HTMLAttributes,
  type ReactNode,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import {
  dateTime,
  formatEventDate,
  formatPhaseDate,
  isPost,
  type ListProject,
  type ListUpdate,
  projectEvents,
  projectPhases,
  projectPosts,
  type ProjectUpdate,
  type Status,
} from "../lib/data";
import { cx } from "../lib/cn";
import {
  heldTrack,
  phaseDate,
  phaseTrack,
  type TrackPlace,
  trackPlace,
  trackProgress,
} from "../lib/phase-track";
import { phaseEntryId, phaseLabels } from "../lib/project-timeline";
import { statusTone } from "../lib/ui";
import { useNow } from "./relative-time";
import { showYear, yearDrift, yearDriftText } from "../lib/drift";
import { driftSummary } from "./drift-note";

/** When each phase began, or for "Ferdig" the year it's done or due. */
function shownPhaseDate(project: ListProject, status: Status) {
  const date = phaseDate(project, status);
  return date && formatPhaseDate(date);
}

// What the fill of the stretch under way measures, for screen readers.
const progressWords: Partial<Record<Status, string>> = {
  proposed: "av tiden fram til planleggingen",
  planned: "av tiden fram til byggestart",
  construction: "av byggetiden",
};

/** The timeline as an editor: each part of it a control of its own. */
export type TimelineEditing = {
  idPrefix: string;
  /** A phase's date as typed; for Ferdig, its year. */
  value: (phase: Status) => string;
  /** No date to give: Ferdig while it's only a proposal. */
  undatable: (phase: Status) => boolean;
  invalid: (phase: Status) => boolean;
  setValue: (phase: Status, text: string) => void;
  /**
   * Puts "Nå" on a phase or an event: the phase it's in, and where on the
   * line it stands (`nowAt`, see `Project`), unset to follow the events.
   */
  setNow: (phase: Status, nowAt?: string) => void;
  /** Takes a phase off the line; none for Under bygging. */
  remove: (phase: Status) => void;
  /**
   * The draft's events, their dates as typed. Its posts show on the line
   * too, as they are: an edit never changes one.
   */
  milestones: ProjectUpdate[];
  milestoneInvalid: (milestone: ListUpdate) => boolean;
  /**
   * The stored date a milestone is placed by: while its date is being typed,
   * the one it last read clearly as.
   */
  placedBy: (milestone: ListUpdate) => string | undefined;
  changeMilestone: (id: string, patch: Partial<ProjectUpdate>) => void;
  removeMilestone: (id: string) => void;
  /** Adds a milestone, dated as typed where the line was pressed, if it can be told. */
  addMilestone: (date?: string) => void;
  /** A milestone just added, to type its name into. */
  focus?: string;
};

// Labels hang from the line in rows: the phases' first, then milestones
// that don't fit beside them a row further down, each row as tall as its
// tallest label.
const labelTop = 16;
const rowHeight = 32;
const rowGap = 6;
// Milestones are named in at most this many rows, beside the phases and
// one below; the rest show as dots, named on hover and told in full in
// Oppdateringer.
const maxRows = 2;
// Least room between two labels side by side, in px.
const labelGap = 8;
// Below the dot on the line, where a leader to a lower label starts.
const leaderTop = 9;
// Least room between two dots, centre to centre, in px: enough for a
// milestone's beside the ring of the phase under way.
const dotGap = 12;

type Layout = {
  /**
   * How far each milestone moves from where its date puts it, in px, so
   * that dots close together each show.
   */
  nudges: Record<string, number>;
  /**
   * Each named milestone's row, and how far its label shifts to stay inside.
   * One missing is a dot alone.
   */
  labels: Record<string, { row: number; shift: number }>;
  /** Where each row starts, from the line's top. */
  rowTops: number[];
  /** How far down the lowest label reaches. */
  bottom: number;
  /** Placed by its milestone's dot, so it stays under it whatever the zoom. */
  leaders: { id: string; top: number; bottom: number }[];
};

/**
 * Which events the line names first, most important first: where the
 * project stands (the latest that has happened and the next to come), then
 * the rest; among equals the shorter name, then the newer.
 */
function namingOrder(
  events: { id: string; title: string; time?: number }[],
  now: number | null,
) {
  let latest: string | undefined;
  let next: string | undefined;
  let latestTime = -Infinity;
  let nextTime = Infinity;
  if (now !== null)
    for (const { id, time } of events) {
      if (time === undefined) continue;
      if (time <= now && time >= latestTime) [latest, latestTime] = [id, time];
      if (time > now && time < nextTime) [next, nextTime] = [id, time];
    }
  const weight = ({ id, title }: { id: string; title: string }) =>
    (id === latest ? 4 : 0) +
    (id === next ? 3 : 0) -
    Math.min(title.length, 80) / 60;
  return [...events]
    .sort((a, b) => weight(b) - weight(a) || (b.time ?? 0) - (a.time ?? 0))
    .map(({ id }) => id);
}

/**
 * Where dots at `xs` show, at least `dotGap` apart: those too close spread
 * out evenly around where they'd sit, kept within `0` to `width`. A fixed
 * dot (a phase's) never moves; those near it move aside, to whichever side
 * has the room.
 */
function spread(
  xs: { id: string; x: number; fixed?: boolean }[],
  width: number,
) {
  type Dot = (typeof xs)[number];
  /** A run of dots `dotGap` apart, in order, from `at`. */
  type Run = { dots: Dot[]; at: number };
  const span = (dots: Dot[]) => (dots.length - 1) * dotGap;
  const lay = (dots: Dot[]): Run => {
    const last = Math.max(width - span(dots), 0);
    const fixed = dots.findIndex((dot) => dot.fixed);
    if (fixed < 0) {
      const mean = dots.reduce((sum, dot) => sum + dot.x, 0) / dots.length;
      return { dots, at: Math.min(Math.max(mean - span(dots) / 2, 0), last) };
    }
    // As many go before the fixed dot as fit and its date allows.
    const { x } = dots[fixed];
    const before = Math.min(
      Math.max(fixed, Math.ceil((x - last) / dotGap)),
      Math.floor(x / dotGap),
      dots.length - 1,
    );
    const others = dots.filter((_, index) => index !== fixed);
    return {
      dots: [...others.slice(0, before), dots[fixed], ...others.slice(before)],
      at: x - before * dotGap,
    };
  };
  const runs: Run[] = [];
  for (const dot of [...xs].sort((a, b) => a.x - b.x)) {
    let run = lay([dot]);
    // Joins the run before it while they'd overlap, which may then reach
    // back to the one before that.
    while (runs.length) {
      const before = runs.at(-1)!;
      if (before.at + span(before.dots) + dotGap <= run.at) break;
      runs.pop();
      run = lay([...before.dots, ...run.dots].sort((a, b) => a.x - b.x));
    }
    runs.push(run);
  }
  return new Map(
    runs.flatMap((run) =>
      run.dots.map(({ id }, order) => [id, run.at + order * dotGap] as const),
    ),
  );
}

/**
 * Spreads out milestones whose dots would meet, then names them, the most
 * important first (by `data-rank`), each in the first row where its label
 * fits beside those named already, kept within the line's ends. One that
 * can't sit by its dot hangs from it by a leader, broken where it passes
 * behind a label. With `limit`, one that fits in none of the first
 * `maxRows` rows stays a dot; editing, every milestone has its fields.
 */
function measure(list: HTMLElement, limit: boolean): Layout {
  const box = list.getBoundingClientRect();
  type Box = {
    left: number;
    right: number;
    row: number;
    height: number;
    lines: Line[];
  };
  const steps: Box[] = [
    ...list.querySelectorAll<HTMLElement>("[data-step-label]"),
  ].map((element) => {
    const rect = element.getBoundingClientRect();
    return {
      left: rect.left - box.left,
      right: rect.right - box.left,
      row: 0,
      height: rect.height,
      lines: labelLines(element),
    };
  });
  // Where each dot's date puts it, less how far it was last moved.
  const dots = [
    ...list.querySelectorAll<HTMLElement>("[data-milestone-dot]"),
  ].map((dot) => {
    const rect = dot.getBoundingClientRect();
    return {
      id: dot.dataset.milestoneDot!,
      x:
        (rect.left + rect.right) / 2 -
        box.left -
        Number(dot.dataset.nudge ?? 0),
    };
  });
  const phaseDots = [
    ...list.querySelectorAll<HTMLElement>("[data-phase-dot]"),
  ].map((dot) => {
    const rect = dot.getBoundingClientRect();
    return {
      id: `phase:${dot.dataset.phaseDot}`,
      x: (rect.left + rect.right) / 2 - box.left,
      fixed: true,
    };
  });
  const placed = spread([...phaseDots, ...dots], box.width);
  const nudges = Object.fromEntries(
    dots.map(({ id, x }) => [id, Math.round(placed.get(id)! - x)]),
  );
  const milestones = [
    ...list.querySelectorAll<HTMLElement>("[data-milestone-label]"),
  ]
    .map((label) => {
      const id = label.dataset.milestoneLabel!;
      return {
        id,
        x: placed.get(id)!,
        width: label.offsetWidth,
        height: label.offsetHeight,
        lines: labelLines(label),
        rank: Number(label.dataset.rank ?? 0),
      };
    })
    .sort((a, b) => (limit ? a.rank - b.rank : a.x - b.x));

  const rows: Box[][] = [[...steps]];
  const named: { id: string; x: number; shift: number; box: Box }[] = [];
  for (const { id, x, width, height, lines } of milestones) {
    const centred = x - width / 2;
    const left = Math.min(Math.max(centred, 0), Math.max(box.width - width, 0));
    const right = left + width;
    let row = 0;
    while (
      rows[row]?.some(
        (other) =>
          left < other.right + labelGap && right > other.left - labelGap,
      )
    )
      row++;
    if (limit && row >= maxRows) continue;
    const placedBox: Box = { left, right, row, height, lines };
    (rows[row] ??= []).push(placedBox);
    named.push({ id, x, shift: Math.round(left - centred), box: placedBox });
  }

  // Each row as tall as its tallest label.
  const boxes = rows.flat();
  const rowTops = rows.map(() => labelTop);
  rows.forEach((row, index) => {
    if (index)
      rowTops[index] =
        rowTops[index - 1] +
        Math.max(rowHeight, ...rows[index - 1].map(({ height }) => height)) +
        rowGap;
  });
  const top = (other: Box) => rowTops[other.row];
  const layout: Layout = {
    nudges,
    labels: {},
    rowTops,
    bottom: Math.max(
      labelTop,
      ...boxes.map((other) => top(other) + other.height),
    ),
    leaders: [],
  };
  for (const { id, x, shift, box: own } of named) {
    layout.labels[id] = { row: own.row, shift };
    if (!own.row) continue;
    // Its leader runs down to it, behind any label it passes, those placed
    // after it too: behind only the lines of it that it would cross, so it
    // passes a name it can't clear but shows beside a shorter date.
    const behind = boxes
      .filter((other) => other.row < own.row)
      .flatMap((other) =>
        other.lines.flatMap((line) =>
          x > other.left + line.left - 3 && x < other.left + line.right + 3
            ? [{ top: top(other) + line.top, bottom: top(other) + line.bottom }]
            : [],
        ),
      )
      .sort((a, b) => a.top - b.top);
    let from = leaderTop;
    for (const other of behind) {
      if (other.top - 2 > from)
        layout.leaders.push({ id, top: from, bottom: other.top - 2 });
      from = Math.max(from, other.bottom + 2);
    }
    if (top(own) - 2 > from)
      layout.leaders.push({ id, top: from, bottom: top(own) - 2 });
  }
  return layout;
}

/** Where a line of a label sets, in px from the label's top left. */
type Line = { left: number; right: number; top: number; bottom: number };

/**
 * The lines a label sets, a name and a date, each as wide as its text and
 * as tall as its own box: a field, editing, as its box.
 */
function labelLines(label: HTMLElement): Line[] {
  const rect = label.getBoundingClientRect();
  const range = document.createRange();
  const lines = [...label.children].flatMap((child) => {
    const own = child.getBoundingClientRect();
    if (!own.height) return [];
    range.selectNodeContents(child);
    const text = range.getBoundingClientRect();
    const [left, right] =
      child instanceof HTMLInputElement || !text.width
        ? [own.left, own.right]
        : [Math.max(text.left, own.left), Math.min(text.right, own.right)];
    return [
      {
        left: left - rect.left,
        right: right - rect.left,
        top: own.top - rect.top,
        bottom: own.bottom - rect.top,
      },
    ];
  });
  // Nothing to go by: the label as a whole.
  return lines.length
    ? lines
    : [{ left: 0, right: rect.width, top: 0, bottom: rect.height }];
}

const sameLayout = (a: Layout, b: Layout) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * An inline field on the line: reads as its text until it's used. It keeps
 * the line's small type even on phones, so the editor lays out as it shows.
 */
// Pulled out by its padding (`-mx-1`) unless centred, as its users say.
const inlineInput = cx(
  "block rounded-sm bg-transparent px-1 tabular-nums outline-none",
  "placeholder:text-muted/70 hover:bg-ink/[0.05]",
  "focus:bg-surface focus:ring-2 focus:ring-accent/35",
  "aria-invalid:text-danger aria-invalid:underline aria-invalid:decoration-dotted",
);

/**
 * The phases a project passes through, on a line across the panel: those
 * behind it quiet, the one it's in marked in its status colour, those ahead
 * hollow. Each step carries its date when it has one, and its events sit as
 * milestones where theirs fall between them: named, or for a post a dot.
 *
 * The stretches it has passed are drawn solid. Each step sits where its date
 * falls between its neighbours' (see `phaseTrack`). When the stretch it's in
 * has both ends dated (a start of building and a year it's due, say), it
 * fills in the phase's colour as far as time has come.
 *
 * With `open`, a step or milestone that Oppdateringer tells of opens it
 * there. With `edit`, the line is its own editor: dates are typed where they
 * show, a step's dot takes it off the line, and "Nå" above a step makes it
 * the phase the project is in.
 */
export default function PhaseTimeline({
  project,
  label = "Fase",
  className = "mt-3 text-2xs",
  open,
  edit,
  phasesOnly = false,
  eventTicks = false,
}: {
  project: ListProject;
  label?: string;
  /** Its margin and type size (`text-2xs`, or the card's `text-xs`). */
  className?: string;
  /**
   * Phases named, events ticks alone, each named on hover and pressed for
   * its entry, as the project's head shows them. A phase with no date goes
   * unnamed.
   */
  eventTicks?: boolean;
  /**
   * The phases alone, as a list's card shows them: no events or posts,
   * each step named by its year alone, no drift.
   */
  phasesOnly?: boolean;
  open?: {
    /** The entries Oppdateringer lists (see `timelineEntries`). */
    ids: ReadonlySet<string>;
    onOpen: (id: string) => void;
  };
  edit?: TimelineEditing;
}) {
  const now = useNow();
  const phases = projectPhases(project);
  const years = edit || phasesOnly ? undefined : yearDrift(project);
  const yearNote = years && yearDriftText(years);
  const yearSummary = years && driftSummary(years, showYear);
  const current = phases.indexOf(project.status);
  const texts = phases.map((status) => ({
    label: phasesOnly ? "" : phaseLabels[status],
    // Editing, a step keeps room for its field.
    date: edit
      ? edit.undatable(status)
        ? ""
        : edit.value(status).padEnd(5, "0")
      : phasesOnly
        ? phaseDate(project, status).slice(0, 4)
        : shownPhaseDate(project, status),
  }));
  const last = phases.length - 1;
  // Events, placed by their dates. While one's date is being typed it stays
  // where it last read clearly.
  const milestones = edit
    ? [...edit.milestones, ...projectPosts(project)]
    : phasesOnly
      ? []
      : projectEvents(project);
  /** Editing, the editor for an event; posts stay as they are. */
  const editorOf = (milestone: ListUpdate) =>
    isPost(milestone) ? undefined : edit;
  const times = milestones.map((milestone) => {
    const editor = editorOf(milestone);
    const date = editor ? editor.placedBy(milestone) : milestone.date;
    return date ? dateTime(date) : (now ?? undefined);
  });
  const track = phaseTrack(
    project,
    // Ferdig's room takes its note too.
    yearNote
      ? texts.map((text, index) =>
          phases[index] === "completed"
            ? { ...text, date: `${text.date} (${yearNote})` }
            : text,
        )
      : texts,
    times.filter((time) => time !== undefined),
  );
  const stretches = track.open ? phases : phases.slice(0, last);
  // "Nå" set by hand: on an event or post, or the phase's own start.
  const pinIndex =
    project.nowAt && project.nowAt !== "phase"
      ? milestones.findIndex((milestone) => milestone.id === project.nowAt)
      : -1;
  const pinned = project.nowAt === "phase" || pinIndex >= 0;
  // Unknown until the reader's clock is, so the fill grows in on hydration.
  // Set by hand, the line is passed as far as "Nå" and no further.
  const progress =
    !pinned && track.active && now !== null
      ? trackProgress(track.active, now)
      : 0;
  const tone = statusTone[project.status];
  // Placed as the line stands now: what has happened sits before the phase
  // the project hasn't yet reached, however long ago that was due.
  const held = heldTrack(track, current, now);
  const places: (TrackPlace | undefined)[] = times.map((time) =>
    time === undefined ? undefined : trackPlace(held, time),
  );
  // Nothing dated to go by: they share the stretch under way, in order.
  const unplaced = places.flatMap((place, index) => (place ? [] : [index]));
  unplaced.forEach((index, order) => {
    places[index] = {
      index: Math.min(Math.max(current, 0), stretches.length - 1),
      fraction: (order + 1) / (unplaced.length + 1),
    };
  });

  const listRef = useRef<HTMLOListElement>(null);
  // The stretches on the line, so each is observed as it comes and goes.
  const steps = phases.join();
  const [layout, setLayout] = useState<Layout | null>(null);
  // Labels can only be fitted once they're laid out; until then they wait
  // unseen. Fitted as the line is first laid out and on resize, from the
  // observer, which reads layout the frame has done anyway; then again
  // whenever what it lays out changes, as typing changes their widths.
  const fit = useEffectEvent(() => {
    const list = listRef.current;
    if (!list) return;
    const next = measure(list, !edit);
    setLayout((layout) => (layout && sameLayout(layout, next) ? layout : next));
  });
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    // Before the frame paints, so labels show fitted from the first.
    // Its stretches too: their share of it can change while it doesn't.
    const observer = new ResizeObserver(() => flushSync(fit));
    observer.observe(list);
    for (const stretch of list.children) observer.observe(stretch);
    return () => observer.disconnect();
  }, [steps]);
  const shape = JSON.stringify([
    texts,
    yearNote,
    milestones.map(({ id, title, date }) => [id, title, date]),
    places,
    track.weights,
    track.minimums,
    track.open,
    current,
    Boolean(edit),
  ]);
  const shaped = useRef(shape);
  useLayoutEffect(() => {
    if (shaped.current === shape) return;
    shaped.current = shape;
    fit();
  }, [shape]);
  const dated = Boolean(
    edit ||
      (milestones.length && !eventTicks) ||
      texts.some(({ date }) => date),
  );
  // Phases alone: one line of years under the line, if any is dated.
  const height = phasesOnly
    ? dated
      ? labelTop + 16
      : labelTop
    : Math.max(dated ? 48 : 32, layout?.bottom ?? 0);
  const rowTop = (row: number) =>
    layout?.rowTops[row] ?? labelTop + row * (rowHeight + rowGap);
  // The order the line names its events in, most important first.
  const ranks = new Map(
    namingOrder(
      milestones.flatMap((milestone, index) =>
        isPost(milestone)
          ? []
          : [{ id: milestone.id, title: milestone.title, time: times[index] }],
      ),
      now,
    ).map((id, rank) => [id, String(rank)]),
  );

  // Where "Nå" was put by hand, on the line.
  const pin: TrackPlace | undefined =
    project.nowAt === "phase"
      ? { index: current, fraction: 0 }
      : pinIndex >= 0
        ? places[pinIndex]
        : undefined;
  const passedMilestone = (index: number) => {
    const place = places[index]!;
    if (pin)
      return (
        place.index < pin.index ||
        (place.index === pin.index && place.fraction <= pin.fraction)
      );
    return now !== null && times[index] !== undefined
      ? times[index]! <= now
      : place.index < current;
  };

  // Events that have happened past the phase it's in: the line counts as
  // passed as far as the latest of them, where "Nå" stands unless it's put
  // elsewhere by hand. Put on an event, as far as that one.
  const reach: (TrackPlace & { id: string }) | undefined = pinned
    ? pin && pinIndex >= 0 && pin.index >= current
      ? { ...pin, id: milestones[pinIndex]!.id }
      : undefined
    : milestones.reduce<(TrackPlace & { id: string }) | undefined>(
    (furthest, { id }, index) => {
      const place = places[index]!;
      if (place.index < current || !passedMilestone(index)) return furthest;
      return !furthest ||
        place.index > furthest.index ||
        (place.index === furthest.index && place.fraction > furthest.fraction)
        ? { ...place, id }
        : furthest;
    },
    undefined,
  );
  /**
   * Whether an event or post that has happened would take "Nå" from a
   * phase: one on the line from it on. Those held before a phase not yet
   * reached may move into it once it is, so for a later phase, any.
   */
  const eventsFrom = (index: number) =>
    now !== null &&
    milestones.some(
      (_, order) =>
        (index > current || places[order]!.index >= index) &&
        times[order] !== undefined &&
        times[order]! <= now,
    );
  /** "Nå" pill classes: set in the phase's tone, else dashed until hovered. */
  const nowPill = (checked: boolean, idle: string) =>
    cx(
      "rounded-xl border px-1.5 text-2xs leading-4 font-semibold transition-opacity",
      "peer-focus-visible:opacity-100 peer-focus-visible:ring-2 peer-focus-visible:ring-accent",
      checked
        ? tone.badge
        : ["border-dashed border-border-strong bg-surface text-muted opacity-0", idle],
    );
  /** How much of a stretch from the phase it's in on is passed, from 0 to 1. */
  const reached = (index: number) =>
    !reach || index < current || index > reach.index
      ? 0
      : index < reach.index
        ? 1
        : Math.min(1, Math.max(0, reach.fraction));
  // Where the latest event's dot shows on its stretch, moved aside as it is.
  const reachAt =
    reach &&
    `calc(${(reached(reach.index) * 100).toFixed(2)}% + ${layout?.nudges[reach.id] ?? 0}px)`;

  // A drawing's ticks across the band, hairlines in ink as its dimension
  // lines are: a phase's reaching on towards its label, an event's just
  // across the band, both faint ahead; the phase the project is in, taller
  // and heavier in its colour.
  const dotStyle = (state: "current" | "passed" | "ahead", phase?: Status) =>
    state === "current"
      ? cx("h-5 w-0.5", tone.dot)
      : cx(
          "w-px",
          phase ? "h-4" : "h-3",
          state === "passed" ? "bg-ink" : "bg-ink/35",
        );

  /**
   * A tick across the band, centred where `left` says. With an action it's a
   * button: editing, one that takes its point off the line, showing a cross
   * to say so. One that opens what its label does is left to the label for
   * keyboards and screen readers, and underlines it under the pointer.
   */
  const dot = (
    state: "current" | "passed" | "ahead",
    style: CSSProperties,
    action?:
      | { label: string; tooltip: string; onClick: () => void; remove?: boolean }
      | { opensLabel: true; onClick: () => void },
    data?: Record<string, string>,
    layer = "z-1",
    /** A phase's own: its tick takes the phase's colour. */
    phase?: Status,
  ) => {
    // Phases alone, as a card shows them: every tick a solid 2px ink line,
    // the phase it's in only taller. Drawn as a border and placed without
    // transforms, so each lands on whole pixels and all read alike at any
    // zoom; centred on the band (its middle 5px down) by its top.
    if (phasesOnly) {
      const tall = state === "current";
      return (
        <span
          aria-hidden="true"
          className={cx(
            "pointer-events-none absolute block w-0 border-l-2 border-ink",
            tall ? "-top-1.25 h-5" : "-top-0.75 h-4",
            layer,
          )}
          style={style}
          {...data}
        />
      );
    }
    const remove = action && "remove" in action && action.remove;
    const mark = (
      <i
        aria-hidden="true"
        className={cx(
          "block rounded-none",
          dotStyle(state, phase),
          remove && "transition-opacity group-hover/dot:opacity-0",
        )}
      />
    );
    const place = cx("absolute top-1.25 -translate-1/2", layer);
    if (action && "opensLabel" in action)
      return (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          className={cx(
            place,
            "peer/dot flex size-5 cursor-pointer items-center justify-center rounded-none outline-none pointer-coarse:size-8",
          )}
          style={style}
          onClick={action.onClick}
          {...data}
        >
          {mark}
        </button>
      );
    return action ? (
      <button
        type="button"
        className={cx(
          place,
          "group/dot flex size-5 cursor-pointer items-center justify-center rounded-none outline-none",
          "focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:size-8",
        )}
        style={style}
        aria-label={action.label}
        data-tooltip={action.tooltip}
        onClick={action.onClick}
        {...data}
      >
        {mark}
        {remove && (
          <span
            aria-hidden="true"
            className="absolute flex size-3.5 items-center justify-center rounded-none border border-border-strong bg-surface text-ink opacity-0 transition-opacity group-hover/dot:opacity-100"
          >
            <CrossIcon size={9} strokeWidth={3.5} />
          </span>
        )}
      </button>
    ) : (
      <span
        className={cx(place, !data?.["data-tooltip"] && "pointer-events-none")}
        style={style}
        {...data}
      >
        {mark}
      </span>
    );
  };
  const removing = (label: string, onClick: () => void) => ({
    label: `Fjern ${label} fra tidslinjen`,
    tooltip: "Fjern fra tidslinjen",
    onClick,
    remove: true,
  });

  /**
   * A label under the line. One whose entry Oppdateringer lists is a button
   * that opens it there.
   */
  const hanging = (
    entry: string,
    props: HTMLAttributes<HTMLElement> & Record<`data-${string}`, string>,
    children: ReactNode,
  ) =>
    open && !edit && open.ids.has(entry) ? (
      <button
        type="button"
        {...props}
        className={cx(
          props.className,
          "cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent",
          // Its name underlined under the pointer, on it or on its dot.
          "hover:[&_[data-name]]:underline peer-hover/dot:[&_[data-name]]:underline",
        )}
        data-opens={entry}
        onClick={() => open.onOpen(entry)}
      >
        {children}
      </button>
    ) : (
      <span {...props}>{children}</span>
    );
  /** A dot that opens what its label does, as the label lets it. */
  const opening = (entry: string) =>
    open && !edit && open.ids.has(entry)
      ? { opensLabel: true as const, onClick: () => open.onOpen(entry) }
      : undefined;

  const step = (status: Status, index: number) => {
    const edge =
      index === 0 ? "start" : index === last && !track.open ? "end" : "middle";
    // Half its tick, so one at an end stands just inside it.
    const radius = index === current ? 1 : 0.5;
    const align =
      edge === "start"
        ? "left-0 text-left"
        : edge === "end"
          ? "right-0 text-right"
          : "left-0 -translate-x-1/2 text-center";
    const id = edit && `${edit.idPrefix}-${status}`;
    return (
      <>
        {edit && (
          <label
            className={cx(
              "group/now absolute -top-6 flex cursor-pointer",
              align,
            )}
            data-tooltip={
              index === current && !reach ? undefined : "Prosjektet er her nå"
            }
            data-now={index === current && !reach ? "" : undefined}
          >
            <input
              type="radio"
              // Over the whole pill, so a press anywhere on it lands here.
              className="peer absolute inset-0 z-1 m-0 cursor-pointer appearance-none opacity-0"
              name={`${edit.idPrefix}-status`}
              value={status}
              aria-label={statusNames[status]}
              checked={index === current && !reach}
              // Pinned to the phase when events that have happened from it on
              // would otherwise take "Nå"; else left to follow them.
              onChange={() =>
                edit.setNow(status, eventsFrom(index) ? "phase" : undefined)
              }
            />
            <span
              aria-hidden="true"
              className={nowPill(
                index === current && !reach,
                "group-hover/now:opacity-100 group-hover/stretch:opacity-100 pointer-coarse:opacity-45",
              )}
            >
              Nå
            </span>
          </label>
        )}
        {dot(
          index === current ? "current" : index < current ? "passed" : "ahead",
          phasesOnly
            ? { left: edge === "end" ? -2 : edge === "start" ? 0 : -1 }
            : {
                left: edge === "start" ? radius : edge === "end" ? -radius : 0,
              },
          edit
            ? status !== "construction"
              ? removing(statusNames[status], () => edit.remove(status))
              : undefined
            : opening(phaseEntryId(status)),
          { "data-phase-dot": status },
          undefined,
          status,
        )}
        {eventTicks && !edit && !texts[index].date ? (
          // Undated, it goes unnamed on the line, but not unread.
          <span className="sr-only">{texts[index].label}</span>
        ) : hanging(
          phaseEntryId(status),
          {
            className: cx("absolute top-4 whitespace-nowrap", align),
            "data-step-label": "",
          },
          <>
            {!phasesOnly && (
            <span
              data-name=""
              className={cx(
                // The phases' names condensed, as headings are: narrow, so
                // events beside them keep their place on the line.
                "block font-condensed font-semibold decoration-border-strong underline-offset-2",
                  index === current
                  ? "text-ink"
                  : index < current
                    ? "text-ink-soft"
                    : "text-muted",
              )}
            >
              {texts[index].label}
            </span>
            )}
            {edit
              ? !edit.undatable(status) && (
                  <input
                    id={id || undefined}
                    className={cx(
                      inlineInput,
                      "text-muted",
                      edge === "start"
                        ? "-mx-1 text-left"
                        : edge === "end"
                          ? "-mx-1 ml-auto text-right"
                          : "mx-auto text-center",
                    )}
                    aria-label={dateNames[status]}
                    aria-invalid={edit.invalid(status) || undefined}
                    inputMode={status === "completed" ? "numeric" : "decimal"}
                    maxLength={status === "completed" ? 4 : 7}
                    size={Math.max(edit.value(status).length, 4)}
                    placeholder={status === "completed" ? "år" : "dato"}
                    autoComplete="off"
                    value={edit.value(status)}
                    onChange={(event) =>
                      edit.setValue(status, event.target.value)
                    }
                  />
                )
              : texts[index].date && (
                  <span className="block font-mono text-muted tabular-nums">
                    <span className="sr-only">, </span>
                    {texts[index].date}
                    {status === "completed" && yearNote && (
                      // When it was first due, the rest named on hover and
                      // told in full under Ferdig in Oppdateringer.
                      <span
                        data-year-drift=""
                        data-tooltip={yearSummary}
                        data-tooltip-delay="long"
                      >
                        {" "}({yearNote})
                      </span>
                    )}
                  </span>
                )}
          </>,
        )}
      </>
    );
  };

  /**
   * Editing, "Nå" over an event or post: puts the project in the phase it
   * falls in, the line passed as far as it.
   */
  const nowLabel = (
    milestone: ListUpdate,
    place: TrackPlace,
    left: string,
    name: string,
  ) => {
    if (!edit) return null;
    const checked = reach?.id === milestone.id;
    const radio = (
      <input
        type="radio"
        className="peer absolute inset-0 z-1 m-0 cursor-pointer appearance-none opacity-0"
        name={`${edit.idPrefix}-status`}
        value={milestone.id}
        aria-label={`Nå: ${name}`}
        checked={checked}
        onChange={() =>
          edit.setNow(phases[Math.min(place.index, last)]!, milestone.id)
        }
      />
    );
    // Chosen, the pill; else a ring the size of a dot, so neighbours that
    // close never cover each other, over the chosen pill should they meet.
    return checked ? (
      // Already chosen, it lets presses through to what it covers.
      <label
        className="pointer-events-none absolute -top-6 z-3 flex -translate-x-1/2 [&>input]:pointer-events-none"
        style={{ left }}
        data-now=""
      >
        {radio}
        <span aria-hidden="true" className={nowPill(true, "")}>
          Nå
        </span>
      </label>
    ) : (
      <label
        className="group/now absolute -top-5 z-4 flex size-3 -translate-x-1/2 cursor-pointer items-center justify-center pointer-coarse:size-5"
        style={{ left }}
        data-tooltip="Prosjektet er her nå"
      >
        {radio}
        <span
          aria-hidden="true"
          className={cx(
            "size-2.5 rounded-none border border-dashed border-border-strong bg-surface opacity-0 transition-opacity",
            "group-hover/now:border-solid group-hover/now:border-ink-soft group-hover/now:opacity-100 group-hover/stretch:opacity-100 pointer-coarse:opacity-45",
            "peer-focus-visible:opacity-100 peer-focus-visible:ring-2 peer-focus-visible:ring-accent",
          )}
        />
      </label>
    );
  };

  const milestone = (milestone: ListUpdate, index: number) => {
    const place = places[index]!;
    const fitted = layout?.labels[milestone.id];
    const passed = passedMilestone(index);
    // Where its date falls, moved aside from any too close to tell apart.
    const nudge = layout?.nudges[milestone.id] ?? 0;
    const left = `calc(${(place.fraction * 100).toFixed(2)}% + ${nudge}px)`;
    const nudged = { "data-nudge": String(nudge) };
    const name = milestone.title.trim() || "hendelsen";
    const editor = editorOf(milestone);
    const date = formatEventDate(milestone.date);
    const tooltip = `${milestone.title} · ${date}`;
    const linked = open && !edit && open.ids.has(milestone.id);
    // An event with no room to be named: named on hover, as a post is, its
    // label kept unseen to be measured.
    const unnamed = Boolean(
      !edit && (eventTicks || (layout && !(milestone.id in layout.labels))),
    );
    // Posts come often and close together: a dot each, named on hover, so
    // the labels stay for the events that shape the timeline.
    if (isPost(milestone)) {
      return (
        <Fragment key={milestone.id}>
          {nowLabel(milestone, place, left, milestone.title)}
          {dot(
            passed ? "passed" : "ahead",
            { left },
            linked
              ? {
                  label: tooltip,
                  tooltip,
                  onClick: () => open.onOpen(milestone.id),
                }
              : undefined,
            {
              "data-milestone-dot": milestone.id,
              ...nudged,
              "data-post": milestone.id,
              ...(linked
                ? { "data-opens": milestone.id }
                : { "data-tooltip": tooltip }),
            },
            "z-2",
          )}
        </Fragment>
      );
    }
    return (
      <Fragment key={milestone.id}>
        {!edit && <span className="sr-only">. </span>}
        <span className="contents" data-milestone={milestone.id}>
          {layout?.leaders.map(
            ({ id, top, bottom }, order) =>
              id === milestone.id && (
                <span
                  key={order}
                  aria-hidden="true"
                  className={cx(
                    // Its tick carried on down to its name, as thin.
                    "pointer-events-none absolute w-px -translate-x-1/2",
                    passed ? "bg-ink/70" : "bg-ink/30",
                  )}
                  style={{ left, top, height: bottom - top }}
                  data-milestone-leader=""
                />
              ),
          )}
          {nowLabel(milestone, place, left, name)}
          {dot(
            passed ? "passed" : "ahead",
            { left },
            editor
              ? removing(name, () => editor.removeMilestone(milestone.id))
              : unnamed
                ? linked
                  ? {
                      label: tooltip,
                      tooltip,
                      onClick: () => open.onOpen(milestone.id),
                    }
                  : undefined
                : opening(milestone.id),
            {
              "data-milestone-dot": milestone.id,
              ...nudged,
              ...(unnamed
                ? linked
                  ? { "data-opens": milestone.id }
                  : { "data-tooltip": tooltip }
                : {}),
            },
            // Over the phases' dots, should they meet.
            "z-2",
          )}
          {unnamed && !linked && <span className="sr-only">{tooltip}</span>}
          {unnamed ? (
            !eventTicks && (
            <span
              aria-hidden="true"
              className="pointer-events-none invisible absolute top-0 left-0 w-max max-w-[12em] text-center"
              data-milestone-label={milestone.id}
              data-rank={ranks.get(milestone.id)}
            >
              <span className="line-clamp-2 text-balance">
                {milestone.title}
              </span>
              <span className="block whitespace-nowrap">{date}</span>
            </span>
            )
          ) : (
            hanging(
              milestone.id,
              {
                className: cx(
                  "absolute z-1 text-center",
                  edit ? "whitespace-nowrap" : "w-max max-w-[12em]",
                  // Unseen until it's been fitted in.
                  !fitted && "opacity-0",
                ),
                style: {
                  left,
                  top: rowTop(fitted?.row ?? 0),
                  transform: `translateX(calc(-50% + ${fitted?.shift ?? 0}px))`,
                },
                "data-milestone-label": milestone.id,
                "data-rank": ranks.get(milestone.id) ?? "0",
                // Cut short after two lines: named in full on hover.
                ...(!edit && milestone.title.length > 44
                  ? { "data-tooltip": milestone.title }
                  : {}),
              },
              editor ? (
                <>
                  <input
                    className={cx(
                      inlineInput,
                      "mx-auto max-w-[16em] text-center",
                      passed ? "text-ink-soft" : "text-muted",
                    )}
                    aria-label="Hendelse"
                    placeholder="Hva skjer?"
                    maxLength={80}
                    size={Math.max(milestone.title.length, 9)}
                    autoComplete="off"
                    autoFocus={editor.focus === milestone.id}
                    value={milestone.title}
                    onChange={(event) =>
                      editor.changeMilestone(milestone.id, {
                        title: event.target.value,
                      })
                    }
                  />
                  <input
                    className={cx(
                      inlineInput,
                      "mx-auto text-center text-muted",
                    )}
                    aria-label={`Dato for ${name}`}
                    aria-invalid={
                      editor.milestoneInvalid(milestone) || undefined
                    }
                    inputMode="decimal"
                    maxLength={7}
                    size={Math.max(milestone.date.length, 4)}
                    placeholder="dato"
                    autoComplete="off"
                    value={milestone.date}
                    onChange={(event) =>
                      editor.changeMilestone(milestone.id, {
                        date: event.target.value,
                      })
                    }
                  />
                </>
              ) : (
                <>
                  <span
                    data-name=""
                    className={cx(
                      "line-clamp-2 text-balance wrap-break-word decoration-border-strong underline-offset-2",
                      passed ? "text-ink-soft" : "text-muted",
                    )}
                  >
                    {milestone.title}
                  </span>
                  <span className="block font-mono whitespace-nowrap text-muted tabular-nums">
                    <span className="sr-only">, </span>
                    {date}
                  </span>
                </>
              ),
            )
          )}
        </span>
      </Fragment>
    );
  };

  /**
   * What a stretch of the line is, for its tooltip: the phase and the years
   * it runs, from its step's date to the next one's.
   */
  const stretchTip = (status: Status, index: number) => {
    const name = statusNames[status];
    const from = texts[index]?.date;
    const to = index < last ? texts[index + 1]?.date : undefined;
    if (from && to)
      return `${name} ${from}${from.includes(" ") || to.includes(" ") ? " – " : "–"}${to}`;
    if (from) return `${name} fra ${from}`;
    if (to) return `${name} til ${to}`;
    return name;
  };

  const milestonesOn = (index: number) =>
    milestones.flatMap((item, order) =>
      places[order]!.index === index ? [milestone(item, order)] : [],
    );

  /** The tone a phase's band is filled in: passed, or the one it's in. */
  const bandTone = (index: number, status: Status) =>
    index === last && index === current
      ? tone
      : index < current
        ? statusTone[status]
        : reached(index) === 1
          ? tone
          : undefined;
  const strip = (
    <ol
      ref={listRef}
      className={cx("relative flex", edit && "mt-6")}
      style={{ height }}
      aria-label={label}
      data-phase-strip={project.status}
      data-phase-active={track.active ? project.status : undefined}
    >
      {stretches.map((status, index) => (
        <li
          key={status}
          className="group/stretch relative"
          style={{
            flex: `${track.weights[index]} 1 0`,
            minWidth: `min(${track.minimums[index].toFixed(2)}em, ${100 / track.weights.length}%)`,
          }}
          aria-current={index === current ? "step" : undefined}
          data-phase={status}
        >
          <span
            aria-hidden="true"
            className={cx(
              // A Gantt band: each phase passed filled as its mark is
              // (hatched, solid or outlined), what's ahead an empty frame.
              "absolute inset-x-0 top-1.25 h-1.5 -translate-y-1/2 overflow-hidden",
              index === last
                ? [
                    bandTone(index, status)?.barFill,
                    // Never done: the band runs on, open at its end.
                    "shadow-[inset_0_1px_0_var(--color-ink),inset_0_-1px_0_var(--color-ink)]",
                  ]
                : (bandTone(index, status)?.bar ??
                  "shadow-[inset_0_0_0_1px_var(--color-ink)]"),
            )}
            data-phase-tail={index === last ? "" : undefined}
            data-phase-reached={
              reached(index) > 0 ? reached(index).toFixed(3) : undefined
            }
          >
            {reached(index) > 0 &&
              reached(index) < 1 &&
              !(index === last && index === current) &&
              index !== track.active?.index && (
                // Passed as far as its latest event, in the phase it's in.
                <span
                  className={cx("absolute inset-y-0 left-0", tone.bar)}
                  style={{ width: reachAt }}
                />
              )}
            {index === track.active?.index && (
              <span
                className={cx("absolute inset-y-0 left-0", tone.bar)}
                style={{
                  // As far as time has come, and on to the dot of an event
                  // that has happened, should it show a little further.
                  width:
                    reach?.index === index
                      ? `max(${progress * 100}%, ${reachAt})`
                      : `${progress * 100}%`,
                }}
                data-phase-progress={progress.toFixed(3)}
              />
            )}
          </span>
          {!edit && (
            // Named on hover anywhere along it, under the ticks on it.
            <span
              aria-hidden="true"
              className="absolute inset-x-0 -top-1 h-4"
              data-tooltip={stretchTip(status, index)}
              data-tooltip-follow=""
              data-stretch-tip=""
            />
          )}
          {edit && (
            // Pressing the line puts a milestone where it's pressed.
            <button
              type="button"
              tabIndex={-1}
              aria-hidden="true"
              className="group/add absolute inset-x-0 top-0 h-3 cursor-pointer outline-none pointer-coarse:h-4"
              data-tooltip="Legg til hendelse her"
              data-tooltip-follow=""
              data-add-milestone={status}
              onPointerMove={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                event.currentTarget.style.setProperty(
                  "--at",
                  `${event.clientX - box.left}px`,
                );
              }}
              onClick={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                const fraction = Math.min(
                  1,
                  Math.max(0, (event.clientX - box.left) / (box.width || 1)),
                );
                const span = held.spans[index];
                edit.addMilestone(
                  span &&
                    typedMonth(span.start + fraction * (span.end - span.start)),
                );
              }}
            >
              <i
                className="absolute top-1.25 left-(--at,50%) block size-1.5 -translate-1/2 rounded-none border border-border-strong bg-surface opacity-0 group-hover/add:opacity-100"
              />
            </button>
          )}
          {step(status, index)}
          {milestonesOn(index)}
        </li>
      ))}
      {!track.open && (
        <li
          className="absolute top-0 right-0 h-full"
          aria-current={current === last ? "step" : undefined}
          data-phase={phases[last]}
        >
          {step(phases[last], last)}
        </li>
      )}
    </ol>
  );

  return (
    <div className={cx(className, "leading-4")}>
      {edit ? (
        <div role="radiogroup" aria-label="Status">
          {strip}
        </div>
      ) : (
        strip
      )}
      {track.active && now !== null && progressWords[project.status] && (
        <p className="sr-only">
          Omtrent {Math.round(progress * 100)} % {progressWords[project.status]}{" "}
          har gått.
        </p>
      )}
    </div>
  );
}

/** A time in ms as a month is typed: `3.2026`. */
function typedMonth(time: number) {
  const date = new Date(time);
  return `${date.getUTCMonth() + 1}.${date.getUTCFullYear()}`;
}

/** Each phase as a status, as the editor's controls name it. */
const statusNames: Record<Status, string> = {
  proposed: "Foreslått",
  planned: "Planlegges",
  construction: "Under bygging",
  completed: "Ferdig",
};

/** Each date field's name, the same whatever phase the project is in. */
const dateNames: Record<Status, string> = {
  proposed: "Foreslått dato",
  planned: "Planstart",
  construction: "Byggestart",
  completed: "Ferdigår",
};
