import "server-only";
import { and, desc, eq, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { alias } from "drizzle-orm/sqlite-core";
import { getDb } from "../db/client";
import { alert, comment, placeFollow, project, projectView, suggestion, user } from "../db/schema";
import { isAlertKind, type Alert, type AlertData, type AlertKind, type AlertPage } from "../alerts";
import type { Project } from "../data";
import { placesAt } from "../places";
import { type ProjectChange, projectChanges, standsAnew } from "../project-changes";
import { agentUserId } from "../suggestions";
import { standingOf } from "../timeline";
import type { Actor } from "./revisions";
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

type NewAlert = typeof alert.$inferInsert;

/** Rows in statements of so many: SQLite binds a limited number of values in one. */
const rowsAtOnce = 500;

/**
 * What a project's save tells those who follow it, as statements for its
 * own batch: that it stands somewhere new, that its year or its budget moved,
 * to those who saved it (or the programme it's in, of `programmes`); that it's
 * there at all (`before` undefined), or stands somewhere new, to those who
 * follow its place. Neither who made the save nor the member whose
 * suggestion it was is told of it.
 *
 * A change not yet seen is told as one with the next of its kind: a year put
 * wrong and then right within the hour is one alert, from what it was before
 * either, and none if it's back where it was.
 */
export async function followAlerts(
  db: Db,
  {
    before,
    after,
    programmes,
    by,
    at,
  }: { before?: Project; after: Project; programmes: Project[]; by: Actor; at: Date },
): Promise<BatchItem<"sqlite">[]> {
  const changes = before ? projectChanges(before, after) : [];
  // A programme's sections are told of themselves.
  const added = !before && !after.programme && standsAnew(after, at.getTime());
  if (!changes.length && !added) return [];
  const anew = added || (changes.some(({ kind }) => kind === "phase") && standsAnew(after, at.getTime()));
  const places = anew ? placesAt(after.center) : [];
  const ids = [after.id, ...programmes.filter((item) => item.sections?.includes(after.id)).map((item) => item.id)];
  const [savers, followers, [author]] = await db.batch([
    db
      .selectDistinct({ userId: projectView.userId })
      .from(projectView)
      .where(and(inArray(projectView.projectId, changes.length ? ids : []), eq(projectView.saved, true))),
    db
      .select({ userId: placeFollow.userId, place: placeFollow.place })
      .from(placeFollow)
      .where(inArray(placeFollow.place, places)),
    db
      .select({ userId: suggestion.userId })
      .from(suggestion)
      .where(eq(suggestion.id, by.suggestionId ?? "")),
  ]);
  const knows = new Set([by.userId, author?.userId]);
  const told = new Set(savers.map((row) => row.userId).filter((id) => !knows.has(id)));
  // By the smallest place of its they follow: the city before the county.
  const near = new Map<string, string>();
  for (const place of places)
    for (const row of followers)
      if (row.place === place && !told.has(row.userId) && !knows.has(row.userId) && !near.has(row.userId))
        near.set(row.userId, place);
  if (!told.size && !near.size) return [];

  const kinds = changes.map(({ kind }) => kind);
  const unseen = kinds.length
    ? await db
        .select({ id: alert.id, userId: alert.userId, kind: alert.kind, data: alert.data })
        .from(alert)
        .where(and(eq(alert.projectId, after.id), isNull(alert.seenAt), inArray(alert.kind, kinds)))
    : [];
  const rows: NewAlert[] = [];
  const replaced: string[] = [];
  const add = (userId: string, kind: AlertKind, data: AlertData) =>
    rows.push({
      id: crypto.randomUUID(),
      userId,
      kind,
      projectId: after.id,
      // Each save's own: the same change can come again.
      subjectId: `${after.id}:${at.getTime()}`,
      data,
      createdAt: at,
    });
  const tell = (userId: string, change: ProjectChange, place?: string) => {
    const { kind, ...data } = change;
    const earlier = unseen.filter((row) => row.userId === userId && row.kind === kind);
    replaced.push(...earlier.map((row) => row.id));
    const from = earlier[0]?.data?.from ?? data.from;
    if (from !== data.to) add(userId, kind, { ...data, from, ...(place && { place }) });
  };
  for (const userId of told) for (const change of changes) tell(userId, change);
  for (const [userId, place] of near) {
    if (added) add(userId, "project", { place, to: standingOf(after) });
    for (const change of changes) if (change.kind === "phase") tell(userId, change, place);
  }
  const statements: BatchItem<"sqlite">[] = [];
  for (let i = 0; i < replaced.length; i += rowsAtOnce)
    statements.push(db.delete(alert).where(inArray(alert.id, replaced.slice(i, i + rowsAtOnce))));
  for (let i = 0; i < rows.length; i += rowsAtOnce)
    statements.push(db.insert(alert).values(rows.slice(i, i + rowsAtOnce)).onConflictDoNothing());
  return statements;
}

/** What a suggestion is called when its member hears of it. */
const suggestionNames = { project: "Nytt prosjekt", correction: "Rettelse", update: "Tips" };

/**
 * Tells a member what became of what they sent in; for the batch that
 * reviews it. None for an agent's.
 */
export function suggestionAlert(
  db: Db,
  row: Pick<typeof suggestion.$inferSelect, "id" | "kind" | "userId" | "data" | "note">,
  {
    approved,
    projectId,
    at,
    reason,
    updateId,
  }: { approved: boolean; projectId: string | null; at: Date; reason?: string; updateId?: string },
) {
  if (row.kind === "agent" || row.userId === agentUserId) return null;
  const { data } = row;
  const tip = "text" in data ? data.text : undefined;
  return db
    .insert(alert)
    .values({
      id: crypto.randomUUID(),
      userId: row.userId,
      kind: approved ? "approved" : "rejected",
      projectId,
      subjectId: row.id,
      data: {
        about: [suggestionNames[row.kind], tip && short(tip)].filter(Boolean).join(": "),
        // The project's own name, once it has one.
        ...("project" in data && !projectId && { title: data.project.title }),
        ...(row.note && { note: short(row.note) }),
        ...(reason && { reason }),
        ...(updateId && { updateId }),
      },
      createdAt: at,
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
export const unseenAlertsQuery = (userId: string) =>
  getDb()
    .select({ count: sql<number>`count(*)` })
    .from(alert)
    .where(and(eq(alert.userId, userId), isNull(alert.seenAt)));

const cursor = (row: { createdAt: Date; id: string }) =>
  `${row.createdAt.getTime()}.${row.id}`;
function parseCursor(value: string) {
  const at = value.indexOf(".");
  const time = Number(value.slice(0, at));
  // Past what a date can hold (8.64e15 ms), it is none.
  if (at < 1 || !Number.isInteger(time) || Number.isNaN(new Date(time).getTime()))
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
      data: alert.data,
      createdAt: alert.createdAt,
      readAt: alert.readAt,
      subject: subject.text,
      parent: parent.text,
    })
    .from(alert)
    .leftJoin(project, eq(project.id, alert.projectId))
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
    // A kind no longer in the registry isn't shown, nor a project that's gone.
    alerts: page.flatMap((row): Alert[] =>
      isAlertKind(row.kind) && (!row.projectId || row.projectTitle !== null)
        ? [
            {
              id: row.id,
              kind: row.kind,
              projectId: row.projectId ?? undefined,
              projectTitle: row.projectTitle ?? row.data?.title ?? "",
              subjectId: row.subjectId,
              actor: row.actor ?? undefined,
              milestone: row.milestone,
              data: row.data ?? undefined,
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

/** Marks opened, and so seen, the member's unread alerts `which` picks. */
function markRead(userId: string, which?: SQL) {
  const now = serverNow();
  return getDb()
    .update(alert)
    .set({ readAt: now, seenAt: sql`coalesce(${alert.seenAt}, ${now.getTime()})` })
    .where(and(eq(alert.userId, userId), isNull(alert.readAt), which));
}

/** Marks one alert opened, or, without an id, all of them. */
export async function markAlertsRead(userId: string, id?: string) {
  await markRead(userId, id ? eq(alert.id, id) : undefined);
}

/**
 * Marks read the member's alerts on a project they've opened and read up
 * to `until` (ms): opening a reply from Nytt or the list reads its alert,
 * as pressing it in Varsler does. A statement, for the batch that marks the
 * project read.
 */
export function projectAlertsRead(
  userId: string,
  projectId: string,
  until: number,
) {
  return markRead(
    userId,
    and(eq(alert.projectId, projectId), sql`${alert.createdAt} <= ${until}`),
  );
}
