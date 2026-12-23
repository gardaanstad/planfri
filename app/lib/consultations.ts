/**
 * Public consultations (høringer): an event on a project's timeline that a
 * reader can still answer, until its deadline. The event's `date` is when
 * it opened (a day, a month or a year), its `sourceUrl` where the documents
 * are read and input sent, its `body` what it's about; `consultation` holds
 * the deadline and who is consulting.
 *
 * Days are Norwegian days: a deadline is open through the end of its day in
 * Europe/Oslo, wherever the reader is.
 */
import type { ListProject, ListUpdate, ProjectUpdate } from "./data";

export type ConsultationState = "upcoming" | "open" | "closed";

// Made when first asked for: a format with a time zone takes 15–25 ms to
// make, which a cold start would pay as this module loads.
let osloFormat: Intl.DateTimeFormat | undefined;

/**
 * The day it is in Norway at `time`: `2026-12-01`. Norway is an hour ahead
 * of UTC, or two in summer, so only between 22 and 23 UTC does the day hang
 * on which, and only then is the time zone's format asked: made as a page
 * hydrates, for the list's dates, it was some 20 ms of a phone's. The last
 * answer is kept, as every row of the list asks for the same minute (`useNow`).
 */
let lastDay = { time: NaN, day: "" };
export function osloDay(time: number) {
  if (new Date(time).getUTCHours() !== 22) return new Date(time + 3_600_000).toISOString().slice(0, 10);
  if (time !== lastDay.time) {
    osloFormat ??= new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Oslo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    lastDay = { time, day: osloFormat.format(time) };
  }
  return lastDay.day;
}

/** A day as stored: `2027-01-15`. */
export const isDay = (date: string) =>
  /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date);

const dayNumber = (day: string) => {
  const [year, month, date] = day.split("-").map(Number);
  return Date.UTC(year, month - 1, date) / 86_400_000;
};

/** The first day a consultation dated by a year, a month or a day is open. */
export function consultationStart(update: Pick<ProjectUpdate, "date">) {
  const date = update.date.slice(0, 10);
  return date.length === 4
    ? `${date}-01-01`
    : date.length === 7
      ? `${date}-01`
      : date;
}

export type Consultation<U extends ListUpdate = ProjectUpdate> = U & {
  consultation: NonNullable<ProjectUpdate["consultation"]>;
};

export const isConsultation = <U extends ListUpdate>(
  update: U,
): update is Consultation<U> => Boolean(update.consultation?.deadline);

/** Whether it has yet to open, is open, or has closed, on `today`. */
export function consultationState(
  update: ListUpdate,
  today: string,
): ConsultationState {
  if (!isConsultation(update)) return "closed";
  if (today < consultationStart(update)) return "upcoming";
  return today > update.consultation.deadline ? "closed" : "open";
}

/** Whole days from `today` to the deadline: 0 on its last day. */
export const daysLeft = (deadline: string, today: string) =>
  dayNumber(deadline) - dayNumber(today);

/** The project's consultations open on `today`, the first to close first. */
export function openConsultations<P extends ListProject>(
  project: P,
  today: string,
): Consultation<P["updates"][number]>[] {
  const updates: P["updates"][number][] = project.updates;
  return updates
    .filter(isConsultation)
    .filter((update) => consultationState(update, today) === "open")
    .sort((a, b) => a.consultation.deadline.localeCompare(b.consultation.deadline));
}

/** Within this many days of its deadline, a consultation is closing soon. */
export const closingSoonDays = 7;

export const monthNames = [
  "januar",
  "februar",
  "mars",
  "april",
  "mai",
  "juni",
  "juli",
  "august",
  "september",
  "oktober",
  "november",
  "desember",
];

/** "15. januar", with the year when it isn't this one: "15. januar 2028". */
export function formatDay(day: string, today?: string) {
  const [year, month, date] = day.split("-").map(Number);
  const text = `${date}. ${monthNames[month - 1]}`;
  return today && today.slice(0, 4) === day.slice(0, 4)
    ? text
    : `${text} ${year}`;
}

/** "i dag", "i morgen", "om 12 dager". */
export function daysLeftText(deadline: string, today: string) {
  const days = daysLeft(deadline, today);
  return days <= 0 ? "i dag" : days === 1 ? "i morgen" : `om ${days} dager`;
}

/** A consultation in a line, as the editor's review and the diff list it. */
export function consultationSummary(update: ProjectUpdate) {
  if (!update.consultation) return "";
  return [
    `Høring: ${update.title}`,
    `frist ${update.consultation.deadline ? formatDay(update.consultation.deadline) : "–"}`,
    update.consultation.by,
  ]
    .filter(Boolean)
    .join(", ");
}
