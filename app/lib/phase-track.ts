import { datePeriod, dateTime, type ListProject } from "./data";
import { nowIndex } from "./timeline";

/**
 * The timeline's shape: how much room each stretch between two steps gets,
 * and which one is under way with a known start and end, so its fill can
 * show how far along it is.
 *
 * A stretch with both ends dated is as long as the time between them, so a
 * step sits where its date falls between its neighbours': Byggestart moves
 * with both when planning began and when it's due to be done. A stretch
 * missing a date takes the dated ones' average, and with no dates at all
 * the steps stay evenly spread. Without a date for a Byggestart, the
 * stretches either side of it share their room two to one, so it sits late:
 * planning mostly takes longer than building. Once others are dated, a
 * stretch from a proposal (Foreslått, or Lagt på is) is drawn short, unless
 * milestones fall on it: a proposal often lies years back, or lies years on
 * the shelf, and those years would squeeze the steps that matter. Every
 * stretch keeps room for its labels.
 */
export type PhaseTrack = {
  /**
   * Flex weights of the stretches after each of the project's steps, first
   * first. Without Ferdig last the last step has one too, running off the end.
   */
  weights: number[];
  /** Least room per stretch, in em of the labels' type. */
  minimums: number[];
  /** The stretch under way, if both its ends are dated. */
  active?: { index: number; start: number; end: number };
  /** No Ferdig at the end: the line runs on past the last step. */
  open: boolean;
  /**
   * When each stretch runs, in ms, where that can be told: from its dates,
   * or estimated from its neighbours'. Milestones are placed by it.
   */
  spans: ({ start: number; end: number } | undefined)[];
  /**
   * Ferdig alone, dated: the run of time that leads up to it, for the
   * events before it. There's no stretch, as no step says what it was in.
   */
  lead?: { start: number; end: number };
};

/**
 * A milestone's place: on which stretch, and how far along it. On the line
 * that leads up to a Ferdig alone, before any stretch, -1.
 */
export type TrackPlace = { index: number; fraction: number };

// IBM Plex Sans at the timeline's size averages about half an em per character;
// medium-weight "Byggestart" and "mars" run widest.
const emPerCharacter = 0.58;
const gap = 1;
const year = 365.25 * 86_400_000;

/**
 * The stretch from one dated step to the next: from the middle of the period
 * it began in to the middle of the one it's due in, or across both periods
 * when they're the same or overlap.
 */
function stretch(from: string, to: string) {
  const [startFrom, startTo] = datePeriod(from);
  const [endFrom, endTo] = datePeriod(to);
  const start = (startFrom + startTo) / 2;
  const end = (endFrom + endTo) / 2;
  if (end > start) return { start, end };
  return endTo > startFrom ? { start: startFrom, end: endTo } : undefined;
}

export function phaseTrack(
  project: Pick<ListProject, "timeline">,
  /** Each step's label and date, as shown under the line. */
  texts: { label: string; date: string }[],
  /** When its events fall, in ms. */
  milestones: number[] = [],
): PhaseTrack {
  const steps = project.timeline;
  const current = nowIndex(steps);
  const last = steps.length - 1;
  const open = steps[last]?.phase !== "completed";
  const stretches = open ? steps : steps.slice(0, last);
  // Each stretch's span in time, where both its ends are dated.
  const spans = stretches.map((step, index) => {
    const to = steps[index + 1]?.date;
    return step.date && to ? stretch(step.date, to) : undefined;
  });
  const span = spans[current];
  const active = span && { index: current, ...span };
  // A proposal is often long before the rest, or long on the shelf, and
  // would squeeze the steps that matter; such a stretch never sets the pace.
  const proposal = (index: number) => stretches[index].phase === "proposed";
  const years = spans.map((span, index) =>
    span && !proposal(index) ? (span.end - span.start) / year : undefined,
  );
  const dated = years.filter((length) => length !== undefined);
  const average = dated.length
    ? dated.reduce((sum, length) => sum + length, 0) / dated.length
    : 1;
  // A Byggestart undated: the stretch up to it gets twice the room of the
  // one after it, the two together keeping the room they'd have had.
  const leans = stretches.map(() => 1);
  steps.forEach((step, index) => {
    if (index === 0 || step.phase !== "construction" || step.date) return;
    leans[index - 1] *= 4 / 3;
    if (index < leans.length) leans[index] *= 2 / 3;
  });
  const estimated = estimatedSpans(
    steps.map((step) => (step.date ? dateTime(step.date) : undefined)),
    spans,
    // Estimates go by real time, a proposal's stretch included.
    years.map((length, index) => (length ?? average * leans[index]) * year),
    open,
  );
  // Short, unless milestones need the room: those before the first step
  // sit on the first stretch too.
  const short = (index: number) =>
    proposal(index) &&
    dated.length > 0 &&
    !milestones.some(
      (time) =>
        time < (estimated[index]?.end ?? Infinity) &&
        (index === 0 || time >= (estimated[index]?.start ?? -Infinity)),
    );
  const weights = years.map(
    (length, index) =>
      length ?? (short(index) ? average / 4 : average) * leans[index],
  );
  const width = texts.map(
    ({ label, date }) => Math.max(label.length, date.length) * emPerCharacter,
  );
  // The ends' labels sit inside the line; the middle ones centre on their
  // dots. Running off the end, the last step is a middle one.
  const share = (index: number) =>
    index === 0 || (index === last && !open) ? width[index] : width[index] / 2;
  return {
    weights,
    minimums: stretches.map(
      (_, index) =>
        share(index) +
        (index < last ? share(index + 1) : width[index] / 2) +
        gap,
    ),
    active,
    open,
    spans: estimated,
    lead: stretches.length ? undefined : leadUp(steps[last]?.date, milestones),
  };
}

/** The year up to a Ferdig alone, or from a little before its first event. */
function leadUp(date: string | undefined, milestones: number[]) {
  if (!date) return undefined;
  const end = dateTime(date);
  const first = Math.min(end - year, ...milestones);
  return { start: first - (end - first) / 4, end };
}

/**
 * Every stretch's run in time, where any phase is dated: dated stretches as
 * they are, the rest worked out from the dated phases around them, shared
 * out by each stretch's usual length, or reaching past them by it.
 */
function estimatedSpans(
  times: (number | undefined)[],
  spans: ({ start: number; end: number } | undefined)[],
  lengths: number[],
  open: boolean,
) {
  const points = [...times];
  // Running off the end, the line's tail is as long as a stretch.
  if (open) points.push(undefined);
  const known = points.flatMap((time, index) =>
    time === undefined ? [] : [index],
  );
  if (!known.length) return spans.map(() => undefined);
  // Where each point would sit by the stretches' usual lengths alone.
  const offsets = [0];
  for (const length of lengths) offsets.push(offsets.at(-1)! + length);
  const at = (index: number) => {
    if (points[index] !== undefined) return points[index]!;
    const before = known.findLast((other) => other < index);
    const after = known.find((other) => other > index);
    if (before !== undefined && after !== undefined) {
      const share =
        (offsets[index] - offsets[before]) /
        (offsets[after] - offsets[before] || 1);
      return points[before]! + share * (points[after]! - points[before]!);
    }
    const anchor = before ?? after!;
    return points[anchor]! + offsets[index] - offsets[anchor];
  };
  return spans.map(
    (span, index) => span ?? { start: at(index), end: at(index + 1) },
  );
}

/**
 * When each of the project's steps begins, or for a Ferdig at the end ends,
 * in ms: by its date, or where the line has it between those dated around
 * it. Unknown while none is dated.
 */
export function phaseTimes(project: Pick<ListProject, "timeline">): (number | undefined)[] {
  const steps = project.timeline;
  const { spans } = phaseTrack(
    project,
    steps.map(() => ({ label: "", date: "" })),
  );
  return steps.map((step, index) =>
    step.date
      ? dateTime(step.date)
      : (spans[index]?.start ?? spans[index - 1]?.end),
  );
}

/**
 * Where a milestone dated `time` falls on the line: along the stretch it's
 * within, or at the end nearest it before the first phase or after the last.
 */
export function trackPlace(
  track: PhaseTrack,
  time: number,
): TrackPlace | undefined {
  const { spans, lead } = track;
  if (lead) return { index: -1, fraction: trackProgress(lead, time) };
  if (!spans.some(Boolean)) return undefined;
  const index = spans.findIndex(
    (span) => span && time >= span.start && time < span.end,
  );
  if (index >= 0) {
    const { start, end } = spans[index]!;
    return { index, fraction: (time - start) / (end - start || 1) };
  }
  const first = spans.findIndex(Boolean);
  if (time < spans[first]!.start) return { index: first, fraction: 0 };
  const last = spans.findLastIndex(Boolean);
  if (time >= spans[last]!.end)
    return {
      index: last,
      fraction: track.open && last === spans.length - 1 ? 0.6 : 1,
    };
  // Dates out of order: the stretch whose start is nearest.
  let nearest = first;
  spans.forEach((span, other) => {
    if (
      span &&
      Math.abs(span.start - time) < Math.abs(spans[nearest]!.start - time)
    )
      nearest = other;
  });
  return { index: nearest, fraction: 0 };
}

/** How far along a stretch, such as the one under way, a time is, from 0 to 1. */
export function trackProgress(
  { start, end }: { start: number; end: number },
  time: number,
) {
  return Math.min(1, Math.max(0, (time - start) / (end - start)));
}

/**
 * The line as it stands at `now`: a phase the project hasn't reached hasn't
 * begun, however long ago it was due. The stretch it's in runs on a little
 * past now, so everything that has happened sits on it, and those after it
 * start no sooner, each keeping its length.
 */
export function heldTrack(
  track: PhaseTrack,
  current: number,
  now: number | null,
): PhaseTrack {
  const span = track.spans[current];
  if (now === null || !span || span.end > now) return track;
  const spans = [...track.spans];
  let end = now + Math.max(now - span.start, 0) / 20;
  spans[current] = { start: span.start, end };
  for (let index = current + 1; index < spans.length; index++) {
    const later = spans[index];
    if (!later || later.start >= end) break;
    const start = end;
    end = Math.max(later.end, start + (later.end - later.start));
    spans[index] = { start, end };
  }
  return { ...track, spans };
}
