import { finishYear, formatBudget, type Project } from "./data";
import { osloDay } from "./consultations";
import { currentStep, type Standing, standingOf } from "./timeline";

/**
 * What a save changed that those who follow a project want to hear of: where
 * it stands, the year it's due, what it costs. A figure's first word is no
 * change, nor is one that reads the same.
 */
export type ProjectChange =
  | { kind: "phase"; from: Standing; to: Standing; /** When, as its step is dated. */ when?: string }
  | { kind: "year"; from: string; to: string }
  | { kind: "budget"; from: number; to: number };

export function projectChanges(before: Project, after: Project): ProjectChange[] {
  const changes: ProjectChange[] = [];
  // A programme stands, and is due, as its sections are.
  if (!after.programme) {
    const from = standingOf(before);
    const to = standingOf(after);
    const when = currentStep(after.timeline)?.date;
    if (from !== to) changes.push({ kind: "phase", from, to, ...(when && { when }) });
    // Done, the year it was due is said with that.
    const was = finishYear(before);
    const due = finishYear(after);
    if (was && due && was !== due && after.status !== "completed")
      changes.push({ kind: "year", from: was, to: due });
  }
  if (before.budget && after.budget && formatBudget(before.budget) !== formatBudget(after.budget))
    changes.push({ kind: "budget", from: before.budget, to: after.budget });
  return changes;
}

/**
 * Whether where a project stands is news to those who follow its place: the
 * step isn't dated more than a year back. History filled in (a railway
 * opened in 1995, a status put right long after) is told only to those who
 * saved the project itself.
 */
export function standsAnew(project: Project, now: number) {
  const date = currentStep(project.timeline)?.date;
  if (!date) return project.status !== "completed";
  const today = osloDay(now);
  return date >= `${Number(today.slice(0, 4)) - 1}${date.length > 4 ? today.slice(4, 7) : ""}`;
}
