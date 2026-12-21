/**
 * A project's timeline: the phases it has been through, the one it's in and
 * those ahead, in order (`Project.timeline`). Each is a step: a phase, when
 * it began (Ferdig's, when it was or is to be done) and where that's from.
 *
 * A phase may come more than once, so a project can take any way there is:
 * proposed, planned for years, then set aside as a proposal again ("Lagt på
 * is") with nothing ahead of it, and taken up later; built, halted and
 * planned anew; done, then rebuilt. A phase it never had is simply not
 * there. One step is where it is now (`now`); everything else about where
 * it stands is read off the steps (`standing`): its status, whether it's
 * shelved and the year it's done or due, kept on the project for the list,
 * the map and the exports (`withTimeline`).
 *
 * Steps are in the order the project takes them, which dates don't decide:
 * many are undated. Ettersyn points out dates that contradict the order.
 *
 * Projects stored before timelines were steps had one date per phase
 * (`phaseDates`, Ferdig's in `year`), phases left out (`skippedPhases`),
 * sources per phase and a `shelved` flag. `timelineFromLegacy` reads those,
 * as the migration did and as reading does for anything it missed (old
 * revisions, a page loaded before the change); see `upgradeProject`.
 */
import {
  type ListStep,
  type PhaseStep,
  type Project,
  type Status,
  statuses,
  statusOrder,
} from "./data";

/** A phase's place in the usual way, Foreslått first. */
export const phaseRank: Record<Status, number> = {
  proposed: 0,
  planned: 1,
  construction: 2,
  completed: 3,
};

/** A step's date as stored: a year, or a month. */
export const stepDate = /^\d{4}(-(0[1-9]|1[0-2]))?$/;

/** A fresh step's id. */
export const newStepId = () => `s-${crypto.randomUUID().slice(0, 8)}`;

/** Which step the project is in now: its index. */
export function nowIndex(steps: readonly Pick<ListStep, "now">[]) {
  return Math.max(
    steps.findIndex((step) => step.now),
    0,
  );
}

/** The step it's in now. */
export const currentStep = <S extends ListStep>(steps: readonly S[]) =>
  steps[nowIndex(steps)];

/**
 * Where a project stands, read off its timeline: the phase it's in, whether
 * that's a proposal set aside, and the year it's done or due: its Ferdig
 * step's, the one it's in or the first ahead. A proposal has no year.
 */
export function standing(steps: readonly ListStep[]): Pick<
  Project,
  "status" | "shelved" | "year"
> {
  const index = nowIndex(steps);
  const step = steps[index];
  if (!step) return { status: "planned", shelved: undefined, year: "" };
  const finish =
    step.phase === "proposed"
      ? undefined
      : steps.slice(index).find((other) => other.phase === "completed");
  return {
    status: step.phase,
    shelved: (step.phase === "proposed" && step.shelved) || undefined,
    year: finish?.date?.slice(0, 4) ?? "",
  };
}

/**
 * The Ferdig step that dates the year it's done or due: the one it's in,
 * or the first ahead. None while it's a proposal, which has no year.
 */
export function finishIndex(steps: readonly ListStep[]) {
  const current = nowIndex(steps);
  if (steps[current]?.phase === "proposed") return -1;
  return steps.findIndex(
    (step, index) => index >= current && step.phase === "completed",
  );
}

/** A choice of where a project stands, as a status select offers them. */
export type Standing = Status | "shelved";

export const standingOf = (project: Pick<Project, "status" | "shelved">) =>
  project.status === "proposed" && project.shelved
    ? ("shelved" as const)
    : project.status;

/** Each choice as a select names it: the statuses, "Lagt på is" after Foreslått. */
export const standingChoices: { value: Standing; label: string }[] = [
  { value: "proposed", label: statuses.proposed.label },
  { value: "shelved", label: "Lagt på is" },
  { value: "planned", label: statuses.planned.label },
  { value: "construction", label: statuses.construction.label },
  { value: "completed", label: statuses.completed.label },
];

/** Where it stands as words: its status, or "Lagt på is". */
export const standingLabel = (project: Pick<Project, "status" | "shelved">) =>
  project.status === "proposed" && project.shelved
    ? "Lagt på is"
    : statuses[project.status].label;

/**
 * For each step, how many like it came up to it, itself counted (shelved
 * ones among shelved ones, others among their phase's), and whether its
 * phase came before: a proposal set aside counts as one made.
 */
function occurrences(steps: readonly ListStep[]) {
  const kinds: Partial<Record<string, number>> = {};
  const phases: Partial<Record<string, number>> = {};
  return steps.map((step) => {
    const kind = step.shelved ? "shelved" : step.phase;
    const nth = (kinds[kind] ?? 0) + 1;
    kinds[kind] = nth;
    const before = phases[step.phase] ?? 0;
    phases[step.phase] = before + 1;
    return { nth, again: step.shelved ? nth > 1 : before > 0 };
  });
}

const firstLabels: Record<Status, string> = {
  proposed: "Foreslått",
  planned: "Planstart",
  construction: "Byggestart",
  completed: "Ferdig",
};
const againLabels: Record<Status, string> = {
  proposed: "Foreslått på nytt",
  planned: "Ny planstart",
  construction: "Ny byggestart",
  completed: "Ferdig",
};

/**
 * Each step as the timeline names it, by when it began: Foreslått,
 * Planstart, Byggestart, Ferdig; a phase that comes again Ny planstart, Ny
 * byggestart, Foreslått på nytt; a proposal set aside Lagt på is.
 */
export function stepLabels(steps: readonly ListStep[]) {
  const counts = occurrences(steps);
  return steps.map((step, index) =>
    step.shelved
      ? "Lagt på is"
      : counts[index].again
        ? againLabels[step.phase]
        : firstLabels[step.phase],
  );
}

/** The phase a step's label names, as a phase alone: no "Ny". */
export const phaseLabels = firstLabels;

const statusNames: Record<Status, string> = {
  proposed: "Foreslått",
  planned: "Planlegges",
  construction: "Under bygging",
  completed: "Ferdig",
};

/** Each status as one that's over, and a proposal set aside. */
const pastStatusNames: Record<Status, string> = {
  proposed: "Foreslått",
  planned: "Planlagt",
  construction: "Bygget",
  completed: "Ferdig",
};

/**
 * Each step as a status, as the editor's controls name it: Planlegges,
 * Under bygging, Lagt på is; one that comes again "Planlegges på nytt",
 * a third time "Planlegges (3. gang)". With `past`, those before the one
 * it's in are named as over, as a stretch of the line is: Planlagt, Bygget,
 * Lå på is, "Planlagt på nytt".
 */
export function stepNames(steps: readonly ListStep[], { past = false } = {}) {
  const counts = occurrences(steps);
  const current = nowIndex(steps);
  return steps.map((step, index) => {
    const over = past && index < current;
    const name = step.shelved
      ? over
        ? "Lå på is"
        : "Lagt på is"
      : (over ? pastStatusNames : statusNames)[step.phase];
    const { nth, again } = counts[index];
    return !again ? name : nth <= 2 ? `${name} på nytt` : `${name} (${nth}. gang)`;
  });
}

/**
 * Where the last stretch of steps taken in the usual order begins: after
 * the last step back (Planstart after Byggestart, a proposal after
 * planning) or fresh start (a second Planstart). Shelving a proposal, or
 * proposing it anew, is no fresh start.
 */
export function lastRunStart(steps: readonly ListStep[]) {
  for (let index = steps.length - 1; index > 0; index--) {
    const rank = phaseRank[steps[index].phase];
    const before = phaseRank[steps[index - 1].phase];
    if (rank < before || (rank === before && steps[index].phase !== "proposed"))
      return index;
  }
  return 0;
}

/**
 * The phases missing from the last stretch taken in the usual order (see
 * `lastRunStart`): those the editor offers to put back, in order. A project
 * with no Foreslått, say, or one set aside with nothing ahead.
 */
export function missingPhases(steps: readonly ListStep[]) {
  const run = steps.slice(lastRunStart(steps));
  return statusOrder.filter((phase) => !run.some((step) => step.phase === phase));
}

/**
 * The step of `phase` nearest where the project is: the first from the one
 * it's in on, else the last before it. -1 with none.
 */
export function nearestIndex(steps: readonly ListStep[], phase: Status) {
  const current = nowIndex(steps);
  const ahead = steps.findIndex(
    (step, index) => index >= current && step.phase === phase,
  );
  return ahead >= 0
    ? ahead
    : steps.findLastIndex((step, index) => index < current && step.phase === phase);
}

/** A step without "Nå". */
function unmarked<S extends ListStep>(step: S): S {
  const copy = { ...step };
  delete copy.now;
  return copy;
}

/** The steps with "Nå" on the one with `id`. */
export function setNow<S extends ListStep>(steps: readonly S[], id: string): S[] {
  if (!steps.some((step) => step.id === id)) return [...steps];
  return steps.map((step) =>
    step.id === id ? { ...unmarked(step), now: true } : unmarked(step),
  );
}

const withoutNow = <S extends ListStep>(steps: readonly S[]) =>
  steps.map(unmarked);

/**
 * A step of `phase` put where it belongs in the last stretch (see
 * `missingPhases`): Foreslått before the rest, Ferdig at the end. Returns
 * the steps and the new one's id.
 */
export function addPhase(steps: readonly PhaseStep[], phase: Status) {
  const start = lastRunStart(steps);
  const after = steps
    .slice(start)
    .findIndex((step) => phaseRank[step.phase] > phaseRank[phase]);
  const at = after < 0 ? steps.length : start + after;
  const step: PhaseStep = { id: newStepId(), phase };
  return { steps: [...steps.slice(0, at), step, ...steps.slice(at)], id: step.id };
}

/** A step of `phase` at the end of the line, to be moved where it belongs. */
export function appendStep(steps: readonly PhaseStep[], phase: Status) {
  const step: PhaseStep = { id: newStepId(), phase };
  return { steps: [...steps, step], id: step.id };
}

/**
 * The steps without the one with `id`: there's always one left. Taken off
 * while it's where the project is, "Nå" goes back to the step before, as
 * undoing a step taken; the first's goes on to the next.
 */
export function removeStep<S extends ListStep>(steps: readonly S[], id: string): S[] {
  const index = steps.findIndex((step) => step.id === id);
  if (index < 0 || steps.length < 2) return [...steps];
  const left = steps.filter((step) => step.id !== id);
  if (!steps[index].now) return left;
  return setNow(left, left[Math.max(index - 1, 0)].id);
}

/** The steps with the one with `id` moved `by` places, earlier or later. */
export function moveStep<S extends ListStep>(steps: readonly S[], id: string, by: -1 | 1): S[] {
  const index = steps.findIndex((step) => step.id === id);
  const to = index + by;
  if (index < 0 || to < 0 || to >= steps.length) return [...steps];
  const next = [...steps];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/**
 * Where the project stands, changed to `to` as a status select changes it
 * (the update composer's, Ettersyn's), keeping its history:
 *
 * - Ahead in the usual order: "Nå" moves on to the first step of that phase
 *   ahead, those between counting as passed; with none, a step of its own
 *   goes in where it belongs among those ahead.
 * - Back (planned again while building), or proposed anew from the shelf:
 *   a step of its own after the one it's in, then the usual way on from
 *   there, undated. What lay ahead was the old plan, and goes.
 * - Lagt på is: a shelved proposal after the one it's in, with nothing
 *   ahead of it.
 *
 * With `month` (`2026-12`), the month it's moved in, a step it has come to
 * sooner than its date said loses that date and its source: they were the
 * plan's, and it can't have begun in a year still ahead.
 */
export function moveTo(
  steps: readonly PhaseStep[],
  to: Standing,
  month?: string,
): PhaseStep[] {
  const moved = movedSteps(steps, to);
  if (!month) return moved;
  const current = nowIndex(moved);
  return moved.map((step, index) => {
    if (index > current || !step.date || !isAhead(step.date, month)) return step;
    const undated = { ...step };
    delete undated.date;
    delete undated.source;
    return undated;
  });
}

/** Whether a date's year or month is still ahead at `month`: `2027` in `2026-12`. */
const isAhead = (date: string, month: string) =>
  stepDate.test(date) && date > month.slice(0, date.length);

function movedSteps(steps: readonly PhaseStep[], to: Standing): PhaseStep[] {
  const index = nowIndex(steps);
  const current = steps[index];
  const phase: Status = to === "shelved" ? "proposed" : to;
  const shelved = to === "shelved";
  if (current.phase === phase && Boolean(current.shelved) === shelved)
    return [...steps];
  const cleared = withoutNow(steps);
  const behind = cleared.slice(0, index + 1);
  const ahead = cleared.slice(index + 1);
  if (shelved)
    return [...behind, { id: newStepId(), phase, shelved: true, now: true }];
  if (phaseRank[phase] > phaseRank[current.phase]) {
    const found = ahead.findIndex((step) => step.phase === phase);
    if (found >= 0) return setNow(steps, ahead[found].id);
    let at = 0;
    while (at < ahead.length && phaseRank[ahead[at].phase] < phaseRank[phase]) at++;
    return [
      ...behind,
      ...ahead.slice(0, at),
      { id: newStepId(), phase, now: true },
      ...ahead.slice(at),
    ];
  }
  // A step back: the usual way on from it, reusing the ids of the steps
  // it replaces, so the editor and history know them.
  const spare = [...ahead];
  const take = (wanted: Status) => {
    const found = spare.findIndex((step) => step.phase === wanted && !step.shelved);
    return found >= 0 ? spare.splice(found, 1)[0].id : newStepId();
  };
  return [
    ...behind,
    { id: newStepId(), phase, now: true },
    ...statusOrder
      .filter((later) => phaseRank[later] > phaseRank[phase])
      .map((later) => ({ id: take(later), phase: later })),
  ];
}

/**
 * When a project first went into `phase`, as exports name it
 * (`planned_from`): its first dated step there. Being set aside (Lagt på
 * is) is no proposal made.
 */
export const firstDate = (steps: readonly ListStep[], phase: Status) =>
  steps.find((step) => step.phase === phase && !step.shelved && step.date)?.date ?? "";

/**
 * A timeline as stored: steps with a known phase, each id kept or, missing
 * or taken, one from its place; dates a year or a month; sources trimmed;
 * only Foreslått steps shelved; exactly one `now`, the first marked, else
 * the first step. A proposal has no year, so a Ferdig step ahead of a
 * Foreslått one has no date. Never empty: with nothing to go by, Planlegges.
 */
export function normalizeTimeline(raw: unknown): PhaseStep[] {
  const steps: PhaseStep[] = [];
  const seen = new Set<string>();
  (Array.isArray(raw) ? raw : []).forEach((item, index) => {
    if (!item || typeof item !== "object") return;
    const value = item as Record<string, unknown>;
    const phase = statusOrder.find((status) => status === value.phase);
    if (!phase) return;
    let id =
      typeof value.id === "string" && value.id.trim().length <= 40
        ? value.id.trim()
        : "";
    if (!id || seen.has(id)) {
      id = `step-${index + 1}`;
      while (seen.has(id)) id = `${id}-b`;
    }
    seen.add(id);
    const date =
      typeof value.date === "string" && stepDate.test(value.date.trim())
        ? value.date.trim()
        : undefined;
    const source =
      typeof value.source === "string" && value.source.trim()
        ? value.source.trim()
        : undefined;
    steps.push({
      id,
      phase,
      ...(date && { date }),
      ...(source && { source }),
      ...(phase === "proposed" && value.shelved === true && { shelved: true as const }),
      ...(value.now === true && { now: true as const }),
    });
  });
  if (!steps.length) return [{ id: "planned", phase: "planned", now: true }];
  const current = nowIndex(steps);
  steps.forEach((step, index) => {
    if (index === current) step.now = true;
    else delete step.now;
    if (
      index > current &&
      step.phase === "completed" &&
      steps[current].phase === "proposed"
    )
      delete step.date;
  });
  return steps;
}

/** The keys projects stored before timelines were steps kept it in. */
export const legacyTimelineKeys = ["phaseDates", "skippedPhases", "phaseSources"] as const;

/** The old form's keys a project may still hold: never stored again. */
export const legacyProjectKeys = [...legacyTimelineKeys, "noProposal"] as const;
const droppedKeys: readonly string[] = legacyProjectKeys;

/**
 * A project, or the list's form of one, with its timeline as stored (see
 * `normalizeTimeline`) and where it stands read off it (`standing`). The
 * old form's keys go.
 */
export function withTimeline<P extends { timeline: readonly ListStep[] }>(
  project: P,
): P & Pick<Project, "status" | "shelved" | "year"> {
  const timeline = normalizeTimeline(project.timeline);
  // A list step has no source; it keeps none it didn't have.
  const next = { ...project, timeline, ...standing(timeline) } as P &
    Pick<Project, "status" | "shelved" | "year"> &
    Record<string, unknown>;
  if (!next.shelved) delete next.shelved;
  for (const key of droppedKeys) delete next[key];
  return next;
}

/** A project in the old form: one date per phase, phases skipped. */
export type LegacyTimeline = {
  status?: unknown;
  shelved?: unknown;
  year?: unknown;
  phaseDates?: unknown;
  skippedPhases?: unknown;
  phaseSources?: unknown;
  /** Before `skippedPhases`, no proposal was a flag. */
  noProposal?: unknown;
  /** When it was last changed: what a shelved project's past dates go by. */
  updated?: unknown;
};

const recordOf = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** Whether `data` holds any of the old form's timeline keys. */
export const hasLegacyKeys = (data: object) =>
  droppedKeys.some((key) => key in data);

/**
 * The steps a project in the old form had: its four phases but those it
 * skipped (Under bygging never was), each with its date and source, Ferdig
 * dated by `year` unless it was a proposal, and "Nå" on its status. Ids
 * are the phases' names, so the same project always reads the same.
 *
 * A shelved proposal was set aside after it was made: it reads as its
 * proposal, then any phases ahead of it whose dates had gone by when it was
 * last changed (planning it went through before it was shelved: the old
 * form could only show them ahead), then a step of its own, Lagt på is,
 * where it is now. Undated phases that lay ahead go; dated ones stay.
 */
export function timelineFromLegacy(legacy: LegacyTimeline): PhaseStep[] {
  const status = statusOrder.find((phase) => phase === legacy.status) ?? "planned";
  const skipped = new Set(
    (Array.isArray(legacy.skippedPhases) ? legacy.skippedPhases : []).filter(
      (phase) => phase !== "construction",
    ),
  );
  if (legacy.noProposal === true) skipped.add("proposed");
  const dates = recordOf(legacy.phaseDates);
  const sources = recordOf(legacy.phaseSources);
  const text = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim() : undefined;
  const year =
    typeof legacy.year === "string" && /^\d{4}$/.test(legacy.year.trim())
      ? legacy.year.trim()
      : undefined;
  const steps: PhaseStep[] = statusOrder
    .filter((phase) => phase === status || !skipped.has(phase))
    .map((phase) => {
      const date =
        phase === "completed"
          ? status === "proposed"
            ? undefined
            : year
          : text(dates[phase]);
      const source = text(sources[phase]);
      return {
        id: phase,
        phase,
        ...(date && stepDate.test(date) && { date }),
        ...(source && { source }),
        ...(phase === status && { now: true as const }),
      };
    });
  if (status !== "proposed" || legacy.shelved !== true) return steps;
  const index = nowIndex(steps);
  const proposal = unmarked(steps[index]);
  const ahead = steps.slice(index + 1);
  const changed = text(legacy.updated)?.slice(0, 7);
  const gone = (date?: string) =>
    Boolean(date && changed && date < changed.slice(0, date.length));
  let through = 0;
  while (through < ahead.length && gone(ahead[through].date)) through++;
  return [
    ...steps.slice(0, index),
    proposal,
    ...ahead.slice(0, through),
    { id: "shelved", phase: "proposed", shelved: true, now: true },
    ...ahead.slice(through).filter((step) => step.date),
  ];
}

/**
 * The old form's fields for a timeline, as near as it can say them: each
 * phase's step nearest where the project is (the last behind it, else the
 * first ahead), phases it has none of skipped. Only for reading changes
 * that a page loaded before timelines were steps sends.
 */
export function legacyOf(
  project: Pick<Project, "timeline">,
): Required<Pick<LegacyTimeline, "status" | "shelved" | "year">> & {
  phaseDates: Partial<Record<Status, string>>;
  skippedPhases: Status[];
  phaseSources: Partial<Record<Status, string>>;
} {
  const steps = project.timeline;
  const index = nowIndex(steps);
  // The last behind it or the one it's in, else the first ahead.
  const nearest = (phase: Status) =>
    steps.slice(0, index + 1).findLast((step) => step.phase === phase) ??
    steps.slice(index + 1).find((step) => step.phase === phase);
  const phaseDates: Partial<Record<Status, string>> = {};
  const phaseSources: Partial<Record<Status, string>> = {};
  for (const phase of statusOrder) {
    const step = nearest(phase);
    if (step?.date && phase !== "completed") phaseDates[phase] = step.date;
    if (step?.source) phaseSources[phase] = step.source;
  }
  const { status, shelved, year } = standing(steps);
  return {
    status,
    shelved: Boolean(shelved),
    year,
    phaseDates,
    skippedPhases: (["proposed", "planned", "completed"] as const).filter(
      (phase) => !steps.some((step) => step.phase === phase),
    ),
    phaseSources,
  };
}

/** The old form's fields of `data`, as they were stored. */
function legacyFields(data: Record<string, unknown>): LegacyTimeline {
  return {
    status: data.status,
    shelved: data.shelved,
    year: data.year,
    phaseDates: data.phaseDates,
    skippedPhases: data.skippedPhases,
    phaseSources: data.phaseSources,
    noProposal: data.noProposal,
    updated: data.updated,
  };
}

/**
 * Steps with the ids of `previous`'s where they're the same phase, in
 * order, so a timeline read from the old form keeps the steps it had.
 */
export function keepIds(steps: PhaseStep[], previous: readonly ListStep[]) {
  const spare = [...previous];
  const kept = steps.map((step) => {
    const found = spare.findIndex(
      (other) =>
        other.phase === step.phase &&
        Boolean(other.shelved) === Boolean(step.shelved),
    );
    return found < 0 ? step : { ...step, id: spare.splice(found, 1)[0].id };
  });
  // An id of its own that a kept one has taken gives way to a fresh one.
  const seen = new Set<string>();
  return kept.map((step) => {
    const id = seen.has(step.id) ? newStepId() : step.id;
    seen.add(id);
    return id === step.id ? step : { ...step, id };
  });
}

/**
 * A project in whatever form it comes, as it's read: its timeline steps,
 * where it stands read off them, the old form's keys gone.
 *
 * Stored rows (`prefer: "timeline"`) go by their timeline when they have
 * one: the migration left the old form's keys beside it for the deploy
 * that ran it, and anything the old code saved meanwhile went through its
 * schema, which knew no timeline, so it has none. What a page sends
 * (`prefer: "legacy"`) goes by the old form's keys when it has any: only
 * a page loaded before the change sends them, perhaps with the timeline it
 * read beside its own edits.
 */
export function upgradeProject<P extends object>(
  data: P,
  prefer: "timeline" | "legacy" = "timeline",
): P & Pick<Project, "timeline" | "status" | "shelved" | "year"> {
  const record = data as Record<string, unknown>;
  const legacy =
    !Array.isArray(record.timeline) || (prefer === "legacy" && hasLegacyKeys(data));
  const timeline = legacy
    ? timelineFromLegacy(legacyFields(record))
    : (record.timeline as PhaseStep[]);
  return withTimeline({ ...data, timeline }) as P &
    Pick<Project, "timeline" | "status" | "shelved" | "year">;
}

/** A correction's keys that were the timeline's in the old form. */
export const legacyCorrectionKeys = [
  "status",
  "shelved",
  "year",
  ...legacyTimelineKeys,
] as const;

/**
 * A correction's changes and what they replace (`base`), with the old
 * form's timeline keys read as a timeline: each over `current`'s fields as
 * the old form had them (`legacy`, when it's stored that way; else as near
 * as `legacyOf` says), its steps keeping `current`'s ids. A correction with
 * none of them stays as it is, but for the keys a timeline makes its own.
 */
export function upgradeCorrection<C extends Record<string, unknown>>(
  changes: C,
  base: Record<string, unknown> | undefined,
  current: Pick<Project, "timeline">,
  legacy?: LegacyTimeline,
) {
  const strip = (data: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(data).filter(
        ([key]) => !(legacyCorrectionKeys as readonly string[]).includes(key),
      ),
    );
  if (!legacyCorrectionKeys.some((key) => key in changes) || "timeline" in changes)
    return {
      changes: strip(changes) as C,
      base: base && (strip(base) as Record<string, unknown>),
    };
  const context: LegacyTimeline = legacy ?? legacyOf(current);
  const pick = (data: Record<string, unknown> = {}) =>
    Object.fromEntries(
      legacyCorrectionKeys.filter((key) => key in data).map((key) => [key, data[key]]),
    );
  const before = { ...context, ...pick(base) };
  const after = { ...before, ...pick(changes) };
  const read = (fields: LegacyTimeline) =>
    keepIds(normalizeTimeline(timelineFromLegacy(fields)), current.timeline);
  return {
    changes: { ...strip(changes), timeline: read(after) } as unknown as C,
    base: base && { ...strip(base), timeline: read(before) },
  };
}

/** Correction keys as an approval names them, the old form's read as `timeline`. */
export function upgradeKeys<K extends string>(keys: readonly string[]): K[] {
  return [
    ...new Set(
      keys.map((key) =>
        (legacyCorrectionKeys as readonly string[]).includes(key) ? "timeline" : key,
      ),
    ),
  ] as K[];
}
