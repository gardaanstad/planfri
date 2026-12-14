"use client";
import { dateTime, finishYear, type ListProject, type Status } from "../lib/data";
import { type PhaseSpan, phaseSpans } from "../lib/programmes";
import { stepNames } from "../lib/timeline";
import { cx } from "../lib/cn";
import { statusTone } from "../lib/ui";

/*
 * Projects' timelines as bars along one time axis, a small Gantt chart: a
 * programme's sections (`ProgrammeSections`) and an entry's projects
 * (`ProjectTimelines`). Each bar holds its stretches in their phases'
 * colours, what lies ahead lighter, a dot where it was done and a ring
 * where it's due; the axis under or over them names the years and today.
 */

export const year = (time: number) => new Date(time).getUTCFullYear();

/** Round years between two times: a step giving five or so. */
function yearTicks(from: number, to: number) {
  const first = year(from) + 1;
  const last = year(to);
  const step = [1, 2, 5, 10, 20].find((step) => (last - first) / step < 5) ?? 50;
  const ticks: number[] = [];
  for (let at = Math.ceil(first / step) * step; at <= last; at += step)
    ticks.push(at);
  return ticks;
}

/**
 * A stretch of a timeline as its bar's tooltip names it: the one it's in
 * up to now "Planlegges siden 2018", one before it as over ("Planlagt
 * 2014–2020", "Lå på is 2023–2026"), others "Under bygging 2020–2030".
 */
function spanLabel(name: string, { from, to }: PhaseSpan, running: boolean) {
  if (running) return `${name} siden ${year(from)}`;
  const years = year(from) === year(to) ? `${year(from)}` : `${year(from)}–${year(to)}`;
  return `${name} ${years}`;
}

/**
 * When a project is done, beside its status: "ferdig 2027" while it's due,
 * the year alone once it is.
 */
export function doneWhen(project: ListProject) {
  const year = finishYear(project);
  if (!year) return "";
  return project.status === "completed" ? year : `ferdig ${year}`;
}

/** A project's timeline as its bar draws it. */
export type BarTimeline = {
  status: Status;
  spans: PhaseSpan[];
  /** When it was done, if it is. */
  done?: number;
  /** When it's due, if it isn't done yet. */
  due?: number;
  /** Each step's name, as one over is named ("Planlagt"). */
  names: string[];
};

export function barTimeline(project: ListProject, now: number): BarTimeline {
  const { spans, done } = phaseSpans(project, now);
  const finish = finishYear(project);
  return {
    status: project.status,
    spans,
    done,
    due: project.status !== "completed" && finish ? dateTime(finish) : undefined,
    names: stepNames(project.timeline, { past: true }),
  };
}

/** The stretch of time the bars share, and where a time falls along it. */
export type TimeScale = {
  /** Whether any bar has anything to draw. */
  charted: boolean;
  from: number;
  /** The last time any bar reaches; `to` leaves a little room past it. */
  latest: number;
  to: number;
  at: (time: number) => string;
  share: (time: number) => number;
};

const yearLength = 365.25 * 24 * 3600 * 1000;

/**
 * The time all the timelines and now cover. With `reach`, no more than so
 * many years before and after now: one proposal from the seventies doesn't
 * squeeze the rest into a sliver, and what lies past it starts at the edge.
 */
export function timeScale(
  timelines: BarTimeline[],
  now: number,
  reach?: { before: number; after: number },
): TimeScale {
  const times = timelines.flatMap(({ spans, done, due }) => [
    ...spans.flatMap((span) => [span.from, span.to]),
    ...[done, due].filter((time) => time !== undefined),
  ]);
  const earliest = reach ? now - reach.before * yearLength : -Infinity;
  const furthest = reach ? now + reach.after * yearLength : Infinity;
  const from = Math.max(Math.min(...times, now), earliest);
  const latest = Math.min(Math.max(...times, now), furthest);
  // A little room past the last year, so a ring there isn't cut in half.
  const to = latest + (latest - from) * 0.02;
  const range = to - from || 1;
  const share = (time: number) => (time - from) / range;
  return {
    charted: times.length > 0,
    from,
    latest,
    to,
    share,
    at: (time) => `${share(time) * 100}%`,
  };
}

/**
 * A timeline's bar along the scale. With `today`, a hairline across it
 * where today falls, for a list too long for one line down all its bars.
 */
export function PhaseBar({
  timeline,
  scale,
  now,
  today = false,
  className,
}: {
  timeline: BarTimeline;
  scale: TimeScale;
  now: number;
  today?: boolean;
  className?: string;
}) {
  const { spans, done, due, names, status } = timeline;
  const { at, from: first, to: last } = scale;
  const inside = (time: number) => time >= first && time <= last;
  return (
    <span
      className={cx("relative block h-2 rounded-full bg-ink/[0.05]", className)}
      aria-hidden="true"
      data-section-bar=""
    >
      {spans.flatMap((span) => {
        const { phase, from: start, to: end } = span;
        const label = spanLabel(names[span.index], span, phase === status && end === Math.max(now, start));
        // What lies ahead is lighter than what has been.
        const parts =
          start < now && end > now
            ? [
                { start, end: now, future: false },
                { start: now, end, future: true },
              ]
            : [{ start, end, future: start >= now }];
        return parts.flatMap((part) => {
          // Past the scale's ends, from its edge.
          const left = Math.max(part.start, first);
          const right = Math.min(part.end, last);
          if (right <= left) return [];
          return [
            <span
              key={`${phase}-${part.start}`}
              className={cx(
                "absolute inset-y-0 rounded-[3px] border-x border-surface",
                // Easier to point at than the bar is tall.
                "before:absolute before:-inset-y-1.5 before:inset-x-0",
                statusTone[phase].dot,
                part.future && "opacity-40",
              )}
              style={{ left: at(left), width: `calc(${at(right)} - ${at(left)})` }}
              data-phase={phase}
              data-tooltip={label}
              data-tooltip-follow=""
            />,
          ];
        });
      })}
      {today && inside(now) && (
        <span
          className="pointer-events-none absolute -inset-y-1 w-px -translate-x-1/2 bg-ink/35"
          style={{ left: at(now) }}
          data-bar-today=""
        />
      )}
      {done !== undefined && inside(done) && (
        <span
          className={cx(
            "absolute top-1/2 size-2.5 -translate-1/2 rounded-full ring-2 ring-surface",
            statusTone.completed.dot,
          )}
          style={{ left: at(done) }}
          data-phase="completed"
          data-tooltip={`Ferdigstilt ${year(done)}`}
        />
      )}
      {due !== undefined && inside(due) && (
        <span
          // Due: the same dot, hollow, as it's still ahead.
          className="absolute top-1/2 size-2.5 -translate-1/2 rounded-full border-2 border-status-completed bg-surface"
          style={{ left: at(due) }}
          data-phase-due=""
          data-tooltip={`Ferdig ${year(due)}`}
        />
      )}
    </span>
  );
}

/**
 * The years along the bars: the first and last at the ends, today ("Nå")
 * where it falls, and round years in between where they have room.
 */
export function TimeAxis({
  scale,
  now,
  className,
  ...props
}: {
  scale: TimeScale;
  now: number;
  className?: string;
} & Omit<React.ComponentProps<"div">, "children">) {
  const { from, latest, at, share } = scale;
  const todayAt = share(now);
  const showToday = todayAt > 0.1 && todayAt < 0.88;
  const ticks = yearTicks(from, latest).filter((tick) => {
    const place = share(Date.UTC(tick, 0, 1));
    return (
      place > 0.1 &&
      place < 0.88 &&
      tick !== year(latest) &&
      (!showToday || Math.abs(place - todayAt) > 0.12)
    );
  });
  return (
    <div
      {...props}
      className={cx("relative h-4 text-2xs leading-4 text-muted tabular-nums", className)}
      aria-hidden="true"
    >
      <span className="absolute left-0">{year(from)}</span>
      {ticks.map((tick) => (
        <span key={tick} className="absolute -translate-x-1/2" style={{ left: at(Date.UTC(tick, 0, 1)) }}>
          {tick}
        </span>
      ))}
      {showToday && (
        <span className="absolute -translate-x-1/2 font-medium text-ink-soft" style={{ left: at(now) }}>
          Nå
        </span>
      )}
      {year(latest) !== year(from) && <span className="absolute right-0">{year(latest)}</span>}
    </div>
  );
}
