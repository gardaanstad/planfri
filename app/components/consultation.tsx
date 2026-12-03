"use client";
import { ArrowUpRightIcon, DocumentIcon } from "./icons";
import type { ListProject, Project, ProjectUpdate } from "../lib/data";
import {
  closingSoonDays,
  consultationStart,
  consultationState,
  daysLeft,
  daysLeftText,
  formatDay,
  isConsultation,
  openConsultations,
  osloDay,
} from "../lib/consultations";
import { cx } from "../lib/cn";
import { noteFlagFrame, noteFrame, pillButton, textLink } from "../lib/ui";
import { useNow } from "./relative-time";

/** Today in Norway; null while server-rendered, as the reader's clock is. */
export function useOsloToday() {
  const now = useNow();
  return now === null ? null : osloDay(now);
}

/**
 * A list row's quiet mark while the project has a consultation open:
 * "Høringsfrist om 12 dager", tinted danger in its last week, the day itself
 * in its tooltip. Nothing until the reader's day is known.
 */
export function ConsultationChip({
  project,
  className,
}: {
  project: ListProject;
  className?: string;
}) {
  const today = useOsloToday();
  if (!today) return null;
  const open = openConsultations(project, today)[0];
  if (!open) return null;
  const { deadline } = open.consultation;
  const soon = daysLeft(deadline, today) < closingSoonDays;
  return (
    <span
      className={cx(
        // A stamp: mono capitals in an outline, red once it's close.
        "relative z-1 inline-flex h-5 shrink-0 items-center rounded-sm border px-1.5 font-mono text-2xs leading-none font-medium tracking-[0.04em] whitespace-nowrap uppercase",
        soon ? "border-danger text-danger" : "border-ink text-ink",
        className,
      )}
      data-tooltip={`${open.title} · frist ${formatDay(deadline, today)} (${daysLeftText(deadline, today)})`}
      data-consultation-chip={soon ? "soon" : ""}
    >
      Høringsfrist {daysLeftText(deadline, today)}
    </span>
  );
}

/**
 * Under a project's intro while it has a consultation open: a card saying
 * it's open and how long is left (the day itself in its tooltip), what's
 * on consultation and who takes the input, and the way to answer.
 */
export function ConsultationNotice({ project }: { project: Project }) {
  const today = useOsloToday();
  if (!today) return null;
  const open = openConsultations(project, today);
  if (!open.length) return null;
  return (
    <div className="mt-4 space-y-2" data-consultation-notice="">
      {open.map((update) => {
        const { deadline, by } = update.consultation;
        const soon = daysLeft(deadline, today) < closingSoonDays;
        return (
          <section
            key={update.id}
            aria-label={`Høring: ${update.title}`}
            className={noteFrame}
          >
            {/* Flagged in danger while it's closing soon. */}
            <span
              aria-hidden="true"
              className={cx(noteFlagFrame, soon ? "text-danger/70" : "text-ink/40")}
            />
            <div className="flex min-w-0 flex-1 items-center gap-x-4 gap-y-3 px-4 py-3.5 max-md:flex-col max-md:items-start max-md:px-3.5">
            <div className="min-w-0 flex-1">
              <p
                className={cx(
                  "flex w-fit items-center gap-1.5 text-xs font-medium",
                  soon ? "text-danger" : "text-muted",
                )}
                data-tooltip={`Frist ${formatDay(deadline, today)}`}
                data-consultation-deadline=""
              >
                <DocumentIcon size={14} aria-hidden="true" className="shrink-0" />
                Åpen høring · frist {daysLeftText(deadline, today)}
              </p>
              <p className="mt-1 text-ui font-medium text-ink wrap-anywhere">
                {update.title}
              </p>
              {by && (
                <p className="mt-0.5 text-xs text-muted">{by} tar imot innspill</p>
              )}
            </div>
            {update.sourceUrl && (
              <a
                href={update.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className={cx(pillButton, "shrink-0")}
              >
                Les og gi innspill
                <ArrowUpRightIcon size={16} aria-hidden="true" />
              </a>
            )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/**
 * A consultation's line in Oppdateringer, over its text: open, when it
 * closes and where to answer; closed, when it did, with no emphasis.
 */
export function ConsultationLine({ update }: { update: ProjectUpdate }) {
  const today = useOsloToday();
  if (!isConsultation(update)) return null;
  const { deadline, by } = update.consultation;
  const state = today ? consultationState(update, today) : null;
  const text =
    state === "open"
      ? `Åpen høring · frist ${daysLeftText(deadline, today!)}`
      : state === "upcoming"
        ? `Høringen åpner ${daysLeftText(consultationStart(update), today!)}`
        : state === "closed"
          ? `Høringen ble avsluttet ${formatDay(deadline, today!)}`
          : `Høringsfrist ${formatDay(deadline)}`;
  return (
    <p
      className="mb-2 flex flex-wrap items-center gap-x-3 text-ui leading-5 text-muted max-md:mb-1.5 max-md:text-xs"
      data-consultation={state ?? ""}
    >
      <span className={cx(state === "open" && "text-ink-soft")}>
        {text}
        {by && ` · ${by}`}
      </span>
      {state === "open" && update.sourceUrl && (
        <a
          href={update.sourceUrl}
          target="_blank"
          rel="noreferrer"
          className={cx(
            "inline-flex items-center gap-0.5 font-medium text-accent-strong",
            textLink,
          )}
        >
          Les og gi innspill
          <ArrowUpRightIcon size={14} aria-hidden="true" />
        </a>
      )}
    </p>
  );
}
