import "server-only";
import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { getDb } from "../db/client";
import { alert, comment, project, user } from "../db/schema";
import { isAlertKind, type Alert, type AlertPage } from "../alerts";
import { HttpError } from "./http";
import { serverNow } from "./clock";

type Db = ReturnType<typeof getDb>;

// How many alerts a page of the list holds.
const pageSize = 50;
// Enough of a comment for two lines of the list.
const excerpt = 200;
const short = (text: string | null) =>
  text
    ? text.length > excerpt
      ? `${text.slice(0, excerpt).trimEnd()}…`
      : text
    : undefined;

/**
 * The alert a reply writes for the author of the comment it answers, unless
 * they wrote the reply themselves. Goes in the reply's own batch.
 */
export function replyAlert(
  db: Db,
  reply: {
    id: string;
    projectId: string;
    actorId: string;
    recipientId: string | null;
    at: Date;
  },
) {
  if (!reply.recipientId || reply.recipientId === reply.actorId) return null;
  return db
    .insert(alert)
    .values({
      id: crypto.randomUUID(),
      userId: reply.recipientId,
      kind: "reply",
      projectId: reply.projectId,
      subjectId: reply.id,
      actorId: reply.actorId,
      createdAt: reply.at,
    })
    .onConflictDoNothing();
}

/**
 * Removes the alerts a comment's going takes with it: those about the
 * comment, and replies' alerts to its author. Goes in the deletion's batch.
 */
export function dropCommentAlerts(db: Db, commentId: string) {
  const replies = db
    .select({ id: comment.id })
    .from(comment)
    .where(eq(comment.parentId, commentId));
  return [
    db.delete(alert).where(eq(alert.subjectId, commentId)),
    db
      .delete(alert)
      .where(and(eq(alert.kind, "reply"), inArray(alert.subjectId, replies))),
  ] as const;
}

/** Alerts the member hasn't seen in an opened list yet: the badge. */
export async function countUnseenAlerts(userId: string) {
  const [row] = await getDb()
    .select({ count: sql<number>`count(*)` })
    .from(alert)
    .where(and(eq(alert.userId, userId), isNull(alert.seenAt)));
  return row?.count ?? 0;
}

const cursor = (row: { createdAt: Date; id: string }) =>
  `${row.createdAt.getTime()}.${row.id}`;
function parseCursor(value: string) {
  const at = value.indexOf(".");
  const time = Number(value.slice(0, at));
  if (at < 1 || !Number.isSafeInteger(time))
    throw new HttpError(400, "Ugyldig side.");
  return { createdAt: new Date(time), id: value.slice(at + 1) };
}

/** A page of the member's alerts, newest first, older than `before`. */
export async function readAlerts(
  userId: string,
  before?: string,
): Promise<AlertPage> {
  const readAt = serverNow().toISOString();
  const after = before ? parseCursor(before) : undefined;
  const actor = alias(user, "actor");
  const subject = alias(comment, "subject");
  const parent = alias(comment, "parent");
  const rows = await getDb()
    .select({
      id: alert.id,
      kind: alert.kind,
      projectId: alert.projectId,
      projectTitle: sql<string | null>`json_extract(${project.data}, '$.title')`,
      subjectId: alert.subjectId,
      actor: actor.username,
      milestone: alert.milestone,
      createdAt: alert.createdAt,
      readAt: alert.readAt,
      subject: subject.text,
      parent: parent.text,
    })
    .from(alert)
    .innerJoin(project, eq(project.id, alert.projectId))
    .leftJoin(actor, eq(actor.id, alert.actorId))
    .leftJoin(subject, eq(subject.id, alert.subjectId))
    .leftJoin(parent, eq(parent.id, subject.parentId))
    .where(
      and(
        eq(alert.userId, userId),
        after &&
          or(
            lt(alert.createdAt, after.createdAt),
            and(eq(alert.createdAt, after.createdAt), lt(alert.id, after.id)),
          ),
      ),
    )
    .orderBy(desc(alert.createdAt), desc(alert.id))
    .limit(pageSize + 1);
  const page = rows.slice(0, pageSize);
  return {
    readAt,
    more: rows.length > pageSize ? cursor(page.at(-1)!) : undefined,
    // A kind no longer in the registry isn't shown.
    alerts: page.flatMap((row): Alert[] =>
      isAlertKind(row.kind)
        ? [
            {
              id: row.id,
              kind: row.kind,
              projectId: row.projectId,
              projectTitle: row.projectTitle ?? "",
              subjectId: row.subjectId,
              actor: row.actor ?? undefined,
              milestone: row.milestone,
              date: row.createdAt.toISOString(),
              read: !!row.readAt,
              subject: short(row.subject),
              parent: short(row.parent),
            },
          ]
        : [],
    ),
  };
}

/**
 * Marks the member's alerts seen, up to a read the list showed, so ones
 * that came after it stay on the badge.
 */
export async function markAlertsSeen(userId: string, until: string) {
  const at = Math.min(Date.parse(until), serverNow().getTime());
  if (!Number.isFinite(at)) throw new HttpError(400, "Ugyldig tidspunkt.");
  await getDb()
    .update(alert)
    .set({ seenAt: serverNow() })
    .where(
      and(
        eq(alert.userId, userId),
        isNull(alert.seenAt),
        sql`${alert.createdAt} <= ${at}`,
      ),
    );
}

/** Marks one alert opened, or, without an id, all of them. */
export async function markAlertsRead(userId: string, id?: string) {
  const now = serverNow();
  await getDb()
    .update(alert)
    .set({ readAt: now, seenAt: sql`coalesce(${alert.seenAt}, ${now.getTime()})` })
    .where(
      and(
        eq(alert.userId, userId),
        isNull(alert.readAt),
        id ? eq(alert.id, id) : undefined,
      ),
    );
}

/**
 * Marks read the member's alerts on a project they've opened and read up
 * to `until` (ms): opening a reply from Nytt or the list reads its alert,
 * as pressing it in Varsler does.
 */
export async function markProjectAlertsRead(
  userId: string,
  projectId: string,
  until: number,
) {
  const now = serverNow();
  await getDb()
    .update(alert)
    .set({ readAt: now, seenAt: sql`coalesce(${alert.seenAt}, ${now.getTime()})` })
    .where(
      and(
        eq(alert.userId, userId),
        eq(alert.projectId, projectId),
        isNull(alert.readAt),
        sql`${alert.createdAt} <= ${until}`,
      ),
    );
}
