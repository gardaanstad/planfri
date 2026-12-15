import {
  dateTime,
  isPost,
  type ListProject,
  type ListStep,
  type ListUpdate,
  projectEvents,
  type ProjectUpdate,
} from "./data";
import { phaseTimes } from "./phase-track";
import { nowIndex, stepLabels } from "./timeline";

export { phaseLabels } from "./timeline";

/**
 * One point of a project's timeline as Oppdateringer tells it: a step it
 * took, or an event on the way, posts among them.
 */
export type TimelineEntry<U extends ListUpdate = ProjectUpdate> = {
  /** A stored event's own id; a step's from `phaseEntryId`. */
  id: string;
  /** When it fell, or falls, in ms; unknown for a step nothing dates. */
  time?: number;
  /** Still to come: the next thing to happen. */
  upcoming: boolean;
} & (
  | {
      kind: "phase";
      step: ListStep;
      /** As the timeline names it: Planstart, Lagt på is, Ny byggestart. */
      label: string;
      /** A year or a month, or none. */
      date: string;
      /** The step the project is in now. */
      current: boolean;
    }
  | { kind: "event"; event: U }
);

/**
 * When the project last moved, in ms: the newest of its posts and of the
 * steps it has taken (the one it's in too), by their dates; none when
 * nothing of them is dated. What "Aktuelt" ranks by: an edit to its
 * record is upkeep, not news, and a batch of them would bring a whole
 * town's projects to the top. It reads no clock, so the server's list
 * orders as the page's does.
 */
export function latestHappening(project: Pick<ListProject, "timeline" | "updates">) {
  let latest = -Infinity;
  const current = nowIndex(project.timeline);
  project.timeline.forEach((step, index) => {
    if (index <= current && step.date) latest = Math.max(latest, dateTime(step.date));
  });
  for (const update of project.updates)
    if (isPost(update)) latest = Math.max(latest, dateTime(update.date));
  return latest;
}

/**
 * A step's entry's id: `phase-planned` for steps read from the old form,
 * which named one step per phase, as entries were named before.
 */
export const phaseEntryId = (step: Pick<ListStep, "id">) => `phase-${step.id}`;

/**
 * What Oppdateringer lists: the steps the project has taken and the
 * events that have happened, newest first, after the next thing to happen
 * if it has a date. Posts are never still to come.
 *
 * Without the reader's clock (`now` null, as on the server), only posts
 * among the events can be told to have happened, and nothing is next.
 */
export function timelineEntries<P extends ListProject>(
  project: P,
  now: number | null,
): TimelineEntry<P["updates"][number]>[] {
  type Entry = TimelineEntry<P["updates"][number]>;
  const steps = project.timeline;
  const current = nowIndex(steps);
  const labels = stepLabels(steps);
  const times = phaseTimes(project);
  const happened: Entry[] = [];
  const ahead: Entry[] = [];
  steps.forEach((step, index) => {
    const date = step.date ?? "";
    const entry = {
      kind: "phase" as const,
      id: phaseEntryId(step),
      step,
      label: labels[index],
      date,
      current: index === current,
      time: times[index],
      upcoming: false,
    };
    if (index <= current) happened.push(entry);
    else if (date) ahead.push(entry);
  });
  for (const event of projectEvents(project)) {
    const time = dateTime(event.date);
    const entry = {
      kind: "event" as const,
      id: event.id,
      event,
      time,
      upcoming: false,
    };
    if (isPost(event) || (now !== null && time <= now)) happened.push(entry);
    else if (now !== null) ahead.push(entry);
  }
  // A step nothing dates sits below those that are, in its order.
  const newest = happened
    .map((entry, order) => ({ entry, order }))
    .sort(
      (a, b) =>
        (b.entry.time ?? -Infinity) - (a.entry.time ?? -Infinity) ||
        b.order - a.order,
    )
    .map(({ entry }) => entry);
  const next = ahead.reduce<Entry | undefined>(
    (soonest, entry) =>
      !soonest || entry.time! < soonest.time! ? entry : soonest,
    undefined,
  );
  return next ? [{ ...next, upcoming: true }, ...newest] : newest;
}
