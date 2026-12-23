import {
  CalendarClock,
  CircleCheck,
  CircleX,
  Coins,
  type LucideIcon,
  MapPinPlus,
  MessageCircleReply,
  Milestone,
} from "lucide-react";
import { formatBudget, formatPhaseDate } from "./data";
import { percentText, yearsText } from "./drift";
import { type Standing, standingChoices } from "./timeline";

/**
 * One alert as "Varsler" shows it. The server reads every kind the same way
 * (app/lib/server/alerts.ts): the row, its project's title, the actor's
 * username, and, for kinds about a comment, that comment's words (`subject`)
 * and the words of the comment it answers (`parent`).
 */
export type Alert = {
  id: string;
  kind: AlertKind;
  /** None for a suggested project turned down. */
  projectId?: string;
  projectTitle: string;
  subjectId: string;
  /** Who caused it, by username; absent for kinds no one causes. */
  actor?: string;
  milestone: number;
  /** What it says besides, by kind. */
  data?: AlertData;
  /** When it happened. */
  date: string;
  /** Opened: no unread mark. */
  read: boolean;
  /** The subject comment's words, shortened, if the subject is a comment. */
  subject?: string;
  /** The words of the comment the subject answers, shortened. */
  parent?: string;
};

/** What an alert's row holds beside its kind; each kind reads its own. */
export type AlertData = {
  /** What a change went from and to: a standing, a year, a budget. */
  from?: string | number;
  to?: string | number;
  /** When a new standing began, as its step is dated. */
  when?: string;
  /** The place followed that it's in, where that's why it's told. */
  place?: string;
  /** A suggestion's: what it was ("Rettelse"), a new project's name, a moderator's words. */
  about?: string;
  title?: string;
  reason?: string;
  /** The words the member sent it with. */
  note?: string;
  /** The update an approved tip became. */
  updateId?: string;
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
  icon: LucideIcon;
  /** The first line: the actor's name (in full ink) and what happened. */
  headline: (alert: Alert) => { actor?: string; text: string };
  /** The words under it, if any. */
  body?: (alert: Alert) => string | undefined;
  /** A quiet line under those, such as what the member had written. */
  quote?: (alert: Alert) => string | undefined;
  /** Where in its project a press opens it. */
  target: (alert: Alert) => { commentId?: string; updateId?: string };
};

const standingNames = new Map<string | number | undefined, string>(
  standingChoices.map(({ value, label }) => [value, label]),
);
const stoodAnew: Record<Standing, string> = {
  proposed: "Foreslått på nytt",
  shelved: "Lagt på is",
  planned: "Planleggingen er i gang",
  construction: "Byggingen er i gang",
  completed: "Ferdigstilt",
};
/** Why a change is told to one who never saved the project. */
const followed = ({ data }: Alert) => data?.place && `Du følger ${data.place}`;

/** What the member wrote with what they sent in, or what it was. */
const sentWith = ({ data }: Alert) =>
  data?.note ? `Du sendte: «${data.note}»` : data?.reason ? data.about : undefined;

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
    icon: MessageCircleReply,
    headline: (alert) => ({ actor: alert.actor, text: "svarte deg" }),
    body: (alert) => alert.subject,
    quote: (alert) => alert.parent && `Du skrev: «${alert.parent}»`,
    target: (alert) => ({ commentId: alert.subjectId }),
  },
  // A saved project, or one in a place followed, stands somewhere new.
  phase: {
    icon: Milestone,
    headline: ({ data }) => ({ text: stoodAnew[data?.to as Standing] ?? "Ny status" }),
    body: ({ data }) =>
      [
        `${standingNames.get(data?.from) ?? ""} → ${standingNames.get(data?.to) ?? ""}`,
        data?.when && formatPhaseDate(data.when),
      ]
        .filter(Boolean)
        .join(" · "),
    quote: followed,
    target: () => ({}),
  },
  // A saved project's year moved,
  year: {
    icon: CalendarClock,
    headline: ({ data }) => ({
      text: Number(data?.to) > Number(data?.from) ? `Utsatt til ${data?.to}` : `Ventes ferdig alt i ${data?.to}`,
    }),
    body: ({ data }) => `Planlagt ferdig ${data?.from} → ${data?.to} (${yearsText(Number(data?.to) - Number(data?.from))})`,
    target: () => ({}),
  },
  // or its budget.
  budget: {
    icon: Coins,
    headline: ({ data }) => ({ text: Number(data?.to) > Number(data?.from) ? "Budsjettet er økt" : "Budsjettet er redusert" }),
    body: ({ data }) => {
      const [from, to] = [Number(data?.from), Number(data?.to)];
      return `${formatBudget(from)} → ${formatBudget(to)} (${percentText(((to - from) / from) * 100)})`;
    },
    target: () => ({}),
  },
  // A project added in a place followed.
  project: {
    icon: MapPinPlus,
    headline: ({ data }) => ({ text: `Nytt prosjekt i ${data?.place ?? "nærheten"}` }),
    body: ({ data }) => standingNames.get(data?.to),
    quote: followed,
    target: () => ({}),
  },
  // What a moderator made of what the member sent in.
  approved: {
    icon: CircleCheck,
    headline: () => ({ text: "Forslaget ditt er godkjent" }),
    body: ({ data }) => data?.about,
    quote: sentWith,
    target: ({ data }) => (data?.updateId ? { updateId: data.updateId } : {}),
  },
  rejected: {
    icon: CircleX,
    headline: () => ({ text: "Forslaget ditt ble avvist" }),
    body: ({ data }) => data?.reason || data?.about,
    quote: sentWith,
    target: () => ({}),
  },
} satisfies Record<string, AlertKindSpec>;

export type AlertKind = keyof typeof alertKinds;

export const isAlertKind = (kind: string): kind is AlertKind =>
  Object.hasOwn(alertKinds, kind);

export function alertKind(kind: AlertKind): AlertKindSpec {
  return alertKinds[kind];
}
