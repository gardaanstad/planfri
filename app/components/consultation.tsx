"use client";
import { ArrowUpRight, ScrollText } from "lucide-react";
import { formatDate, type Project, type ProjectUpdate } from "../lib/data";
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
import { cn } from "../lib/cn";
import { textLink } from "../lib/ui";
import { useNow } from "./relative-time";

/** Today in Norway; null while server-rendered, as the reader's clock is. */
function useOsloToday() {
  const now = useNow();
  return now === null ? null : osloDay(now);
}

/**
 * A list row's quiet mark while the project has a consultation open:
 * "Høring til 15. jan.", tinted danger in its last week. Nothing until the
 * reader's day is known.
 */
export function ConsultationChip({
  project,
  className,
}: {
  project: Project;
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
      className={cn(
        "relative z-1 inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-1.75 text-2xs leading-none font-medium whitespace-nowrap",
        soon
          ? "bg-danger-soft text-danger"
          : "bg-surface-muted text-ink-soft",
        className,
      )}
      data-tooltip={`${open.title} · frist ${formatDay(deadline, today)} (${daysLeftText(deadline, today)})`}
      data-consultation-chip={soon ? "soon" : ""}
    >
      <ScrollText size={12} aria-hidden="true" className="shrink-0" />
      Høring til {formatDate(deadline)}
    </span>
  );
}

/**
 * Under a project's intro while it has a consultation open: what it is,
 * when it closes, and where to answer.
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
          <div
            key={update.id}
            className="flex gap-2.5 rounded-xl bg-surface-subtle px-3.5 py-3 text-ui leading-normal ring-1 ring-border ring-inset max-md:px-3"
          >
            <ScrollText
              size={16}
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-muted"
            />
            <div className="min-w-0 flex-1">
              <p className="text-ink wrap-anywhere">
                <span className="font-medium">Høring: {update.title}</span>
                <span className="text-muted"> · </span>
                <span className={cn(soon ? "text-danger" : "text-ink-soft")}>
                  {`frist ${formatDay(deadline, today)} (${daysLeftText(deadline, today)})`}
                </span>
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs leading-5 text-muted">
                {by && <span>{by}</span>}
                {update.sourceUrl && (
                  <a
                    href={update.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className={cn(
                      "inline-flex items-center gap-0.5 font-medium text-accent-strong",
                      textLink,
                    )}
                  >
                    Les og gi innspill
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </a>
                )}
              </p>
            </div>
          </div>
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
      ? `Åpen høring · frist ${formatDay(deadline, today!)} (${daysLeftText(deadline, today!)})`
      : state === "upcoming"
        ? `Høringen åpner ${formatDay(consultationStart(update), today!)}, frist ${formatDay(deadline, today!)}`
        : state === "closed"
          ? `Høringen ble avsluttet ${formatDay(deadline, today!)}`
          : `Høringsfrist ${formatDay(deadline)}`;
  return (
    <p
      className="mb-2 flex flex-wrap items-center gap-x-3 text-ui leading-normal text-muted max-md:mb-1.5 max-md:text-xs"
      data-consultation={state ?? ""}
    >
      <span className={cn(state === "open" && "text-ink-soft")}>
        {text}
        {by && ` · ${by}`}
      </span>
      {state === "open" && update.sourceUrl && (
        <a
          href={update.sourceUrl}
          target="_blank"
          rel="noreferrer"
          className={cn(
            "inline-flex items-center gap-0.5 font-medium text-accent-strong",
            textLink,
          )}
        >
          Les og gi innspill
          <ArrowUpRight size={14} aria-hidden="true" />
        </a>
      )}
    </p>
  );
}
