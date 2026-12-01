import { projectPosts, type Project, projectAddedAt } from "./data";
import type { LatestComment, ProjectActivity } from "./community";
import {
  consultationStart,
  isConsultation,
  osloDay,
} from "./consultations";

/**
 * What last happened on a project: an update, a consultation opening, its
 * newest comments (those within a week of the newest, grouped), or its
 * arrival.
 */
export type ProjectEvent =
  | {
      kind: "update";
      date: string;
      updateId: string;
      title: string;
      body: string;
      /** Its first photo. */
      image?: string;
    }
  | {
      kind: "comment";
      date: string;
      comments: LatestComment[];
      /** More within that week than are shown. */
      more: number;
    }
  | {
      kind: "consultation";
      /** The day it opened. */
      date: string;
      updateId: string;
      title: string;
      deadline: string;
    }
  | { kind: "added"; date: string };

export const eventTime = (event: ProjectEvent) => Date.parse(event.date) || 0;

/** The newest of a project's latest update, newest comments, and arrival. */
export function latestEvent(
  project: Project,
  activity?: ProjectActivity,
): ProjectEvent {
  const events: ProjectEvent[] = [
    { kind: "added", date: projectAddedAt(project) },
  ];
  const update = projectPosts(project)[0];
  if (update)
    events.push({
      kind: "update",
      date: update.date,
      updateId: update.id,
      title: update.title,
      body: update.body ?? "",
      image: update.images?.[0]?.src,
    });
  // The newest consultation to have opened, by the day it did.
  const today = osloDay(Date.now());
  const consultation = project.updates
    .filter(isConsultation)
    .map((update) => ({ update, start: consultationStart(update) }))
    .filter(({ start }) => start <= today)
    .sort((a, b) => b.start.localeCompare(a.start))[0];
  if (consultation)
    events.push({
      kind: "consultation",
      date: consultation.start,
      updateId: consultation.update.id,
      title: consultation.update.title,
      deadline: consultation.update.consultation.deadline,
    });
  const comments = activity?.latest ?? [];
  if (comments.length)
    events.push({
      kind: "comment",
      date: comments[0].date,
      comments,
      more: activity?.latestMore ?? 0,
    });
  return events.reduce((newest, event) =>
    eventTime(event) > eventTime(newest) ? event : newest,
  );
}
