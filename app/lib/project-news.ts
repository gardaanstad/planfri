import { monthNames } from "./consultations";
import { dateTime, isPost, type ListProject, type ListUpdate } from "./data";
import { currentStep } from "./timeline";

/**
 * What happened to a project lately, told on its row in the list: "Aktuelt"
 * puts what moved last on top, and the row says what moved.
 */

/** How long a post, and a step dated by its month, is news. */
const newsDays = 90;
const newsMonths = 3;

/** Months between two (`2026-12`), the later first. */
function monthsBetween(later: string, earlier: string) {
  const [toYear, toMonth] = later.split("-").map(Number);
  const [year, month] = earlier.split("-").map(Number);
  return (toYear - year) * 12 + toMonth - month;
}

/**
 * When it came to where it stands, if that's lately: "i desember" after a
 * thing that happened (Lagt på is, Ferdigstilt, Foreslått), "siden
 * november" after a state that lasts. None when its step has no month, or
 * the project shows another year's standing (Tidsreise).
 */
export function standingNews(
  project: Pick<ListProject, "status" | "shelved" | "timeline">,
  today: string | null,
): string | undefined {
  const step = currentStep(project.timeline);
  if (!today || !step?.date || step.date.length !== 7) return undefined;
  if (step.phase !== project.status || Boolean(step.shelved) !== Boolean(project.shelved)) return undefined;
  const ago = monthsBetween(today, step.date);
  if (ago < 0 || ago >= newsMonths) return undefined;
  const month = monthNames[Number(step.date.slice(5)) - 1];
  const lasts = step.phase === "planned" || step.phase === "construction";
  return `${lasts ? "siden" : "i"} ${month}`;
}

/** The project's newest post, while it's news. */
export function latestPost(
  project: Pick<ListProject, "updates">,
  today: string | null,
): ListUpdate | undefined {
  if (!today) return undefined;
  // To the end of today: a post is dated by the moment it was published.
  const now = Date.parse(`${today}T23:59:59Z`);
  let latest: ListUpdate | undefined;
  for (const update of project.updates) {
    if (!isPost(update)) continue;
    const time = dateTime(update.date);
    if (time > now || now - time > newsDays * 86_400_000) continue;
    if (!latest || time > dateTime(latest.date)) latest = update;
  }
  return latest;
}
