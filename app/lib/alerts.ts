import { ReplyIcon } from "../components/icons";
import { type Icon } from "../components/icon";

/**
 * One alert as "Varsler" shows it. The server reads every kind the same way
 * (app/lib/server/alerts.ts): the row, its project's title, the actor's
 * username, and, for kinds about a comment, that comment's words (`subject`)
 * and the words of the comment it answers (`parent`).
 */
export type Alert = {
  id: string;
  kind: AlertKind;
  projectId: string;
  projectTitle: string;
  subjectId: string;
  /** Who caused it, by username; absent for kinds no one causes. */
  actor?: string;
  milestone: number;
  /** When it happened. */
  date: string;
  /** Opened: no unread mark. */
  read: boolean;
  /** The subject comment's words, shortened, if the subject is a comment. */
  subject?: string;
  /** The words of the comment the subject answers, shortened. */
  parent?: string;
};

export type AlertPage = {
  /** Newest first. */
  alerts: Alert[];
  /** Pass as `before` for the next, older page; absent at the end. */
  more?: string;
  /** Server time of the read; marking alerts seen covers up to here. */
  readAt: string;
};

type AlertKindSpec = {
  /** Where an avatar would stand when the alert has no actor. */
  icon: Icon;
  /** The first line: the actor's name (in full ink) and what happened. */
  headline: (alert: Alert) => { actor?: string; text: string };
  /** The words under it, if any. */
  body?: (alert: Alert) => string | undefined;
  /** A quiet line under those, such as what the member had written. */
  quote?: (alert: Alert) => string | undefined;
  /** Where in its project a press opens it. */
  target: (alert: Alert) => { commentId?: string; updateId?: string };
};

/**
 * How each kind of alert reads in "Varsler"; the list, the server and the
 * specs all go by this. Every row also names its project on top and opens
 * it at `target`.
 *
 * To add a kind, say "your comment reached 5 votes":
 * 1. An entry here, e.g. `votes`: icon `ThumbsUp`, headline
 *    `{ text: \`Kommentaren din har fått ${alert.milestone} stemmer\` }`,
 *    quote `alert.subject` (the comment, since its subject is the comment),
 *    target `{ commentId: alert.subjectId }`.
 * 2. The write, where the event happens and in the same batch: in
 *    `castVote`, once the comment's total reaches a milestone, insert
 *    `{ userId: author, kind: "votes", projectId, subjectId: commentId,
 *    milestone: 5 }` with `onConflictDoNothing()`. The unique key
 *    (recipient, kind, subject, milestone) keeps it to once even if the
 *    votes dip and come back.
 * Removal comes free for comment subjects (`dropCommentAlerts` and project
 * deletion); a subject of another sort needs its own delete beside them.
 */
export const alertKinds = {
  reply: {
    icon: ReplyIcon,
    headline: (alert) => ({ actor: alert.actor, text: "svarte deg" }),
    body: (alert) => alert.subject,
    quote: (alert) => alert.parent && `Du skrev: «${alert.parent}»`,
    target: (alert) => ({ commentId: alert.subjectId }),
  },
} satisfies Record<string, AlertKindSpec>;

export type AlertKind = keyof typeof alertKinds;

export const isAlertKind = (kind: string): kind is AlertKind =>
  Object.hasOwn(alertKinds, kind);

export function alertKind(kind: AlertKind): AlertKindSpec {
  return alertKinds[kind];
}
