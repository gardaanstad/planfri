import "server-only";
import { and, eq, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { getDb } from "../db/client";
import { comment, project, projectView } from "../db/schema";
import { projectPosts } from "../data";
import type { ProjectNews, Unread } from "../unread";
import { HttpError } from "./http";
import { serverNow } from "./clock";
import { projectAlertsRead } from "./alerts";
import { projectSnapshot, type StoredProject } from "./project-snapshot";

/** One unread item on a project the user has opened. */
export type UnreadItem = {
  projectId: string;
  kind: "update" | "comment" | "reply";
  date: string;
  updateId?: string;
  commentId?: string;
};

/** A project the user has opened: how far they've read it, whether they saved it. */
export type ProjectViewRow = { projectId: string; saved: boolean; seenAt: Date };

// Some stored dates have no time zone and are read as server-local time, so
// the database pre-filter reaches a day further back than needed.
const slack = 24 * 60 * 60 * 1000;
const time = (date: string) => Date.parse(date) || 0;

const viewsQuery = (userId: string) =>
  getDb()
    .select({
      projectId: projectView.projectId,
      saved: projectView.saved,
      seenAt: projectView.seenAt,
    })
    .from(projectView)
    .where(eq(projectView.userId, userId));

/** The projects the user has opened, saved or not. */
export async function readViews(userId: string): Promise<ProjectViewRow[]> {
  return viewsQuery(userId);
}

/**
 * Comments on the projects the user has opened, from the day before each
 * was last seen; asked without first reading which those are.
 */
function commentsQuery(userId: string) {
  const parent = alias(comment, "parent");
  return getDb()
    .select({
      id: comment.id,
      projectId: comment.projectId,
      date: comment.date,
      userId: comment.userId,
      parentUserId: parent.userId,
    })
    .from(comment)
    .innerJoin(
      projectView,
      and(
        eq(projectView.projectId, comment.projectId),
        eq(projectView.userId, userId),
      ),
    )
    .leftJoin(parent, eq(comment.parentId, parent.id))
    .where(
      and(
        ne(comment.text, ""),
        sql`${comment.date} >= strftime('%Y-%m-%d', max(${projectView.seenAt} - ${slack}, 0) / 1000, 'unixepoch')`,
      ),
    );
}

/** The newest comment's date on each project the user has opened. */
function latestQuery(userId: string) {
  return getDb()
    .select({
      projectId: comment.projectId,
      latest: sql<string>`max(${comment.date})`,
    })
    .from(comment)
    .where(
      and(
        sql`${comment.projectId} in (select ${projectView.projectId} from ${projectView} where ${projectView.userId} = ${userId})`,
        ne(comment.text, ""),
      ),
    )
    .groupBy(comment.projectId);
}

type CommentRow = Awaited<ReturnType<typeof commentsQuery>>[number];

function unreadItems(
  userId: string,
  views: ProjectViewRow[],
  comments: CommentRow[],
  projects: StoredProject[],
) {
  const seen = new Map(
    views.map((row) => [row.projectId, row.seenAt.getTime()]),
  );
  const items: UnreadItem[] = [];
  const isNew = (projectId: string, date: string) =>
    time(date) > (seen.get(projectId) ?? Infinity);
  for (const row of comments)
    if (row.userId !== userId && isNew(row.projectId, row.date))
      items.push({
        projectId: row.projectId,
        kind: row.parentUserId === userId ? "reply" : "comment",
        date: row.date,
        commentId: row.id,
      });
  for (const { data } of projects)
    if (seen.has(data.id))
      for (const update of projectPosts(data))
        if (isNew(data.id, update.date))
          items.push({
            projectId: data.id,
            kind: "update",
            date: update.date,
            updateId: update.id,
          });
  return items.sort((a, b) => time(a.date) - time(b.date));
}

/**
 * Everything on the projects the user has opened since each was last seen:
 * new updates, and comments by others (replies to the user's own comments
 * marked as such). Oldest first. A notification digest can reuse this.
 */
export async function unreadActivity(userId: string) {
  const [views, comments, snapshot] = await Promise.all([
    viewsQuery(userId),
    commentsQuery(userId),
    projectSnapshot(),
  ]);
  return unreadItems(userId, views, comments, snapshot.rows);
}

function summarize(
  userId: string,
  readAt: string,
  views: ProjectViewRow[],
  comments: CommentRow[],
  latestComments: { projectId: string; latest: string }[],
  rows: StoredProject[],
): Unread {
  if (views.length === 0) return { projects: [], readAt };
  const opened = new Set(views.map((row) => row.projectId));
  const projects = rows.filter((row) => opened.has(row.data.id));
  const summaries = new Map<string, ProjectNews>(
    projects.map(({ data }) => [
      data.id,
      {
        projectId: data.id,
        latest: projectPosts(data)[0]?.date,
        comments: 0,
        replies: 0,
        updates: 0,
      },
    ]),
  );
  for (const row of latestComments) {
    const summary = summaries.get(row.projectId);
    if (summary && time(row.latest) > time(summary.latest ?? ""))
      summary.latest = row.latest;
  }
  for (const item of unreadItems(userId, views, comments, projects)) {
    const summary = summaries.get(item.projectId);
    if (!summary) continue;
    if (item.kind === "update") summary.updates += 1;
    else if (item.kind === "reply") summary.replies += 1;
    else summary.comments += 1;
    summary.first ??= item.updateId
      ? { updateId: item.updateId }
      : { commentId: item.commentId };
  }
  return { projects: [...summaries.values()], readAt };
}

/**
 * Each opened project with its unread counts and latest activity, in one
 * round of queries. `views` may come from the caller, which reads saved
 * projects off the same rows (see `readCommunity`).
 */
export async function readUnread(
  userId: string,
  { views }: { views?: Promise<ProjectViewRow[]> } = {},
): Promise<Unread> {
  const readAt = serverNow().toISOString();
  const [viewed, comments, latest, snapshot] = await Promise.all([
    views ?? viewsQuery(userId),
    commentsQuery(userId),
    latestQuery(userId),
    projectSnapshot(),
  ]);
  return summarize(userId, readAt, viewed, comments, latest, snapshot.rows);
}

/**
 * Marks a project opened and read up to a given read, and answers with the
 * unread marks as they then are. Never moves back, and never past the
 * server's clock, so later activity stays unread. The first time, this
 * starts keeping the project's read state. One batch: the mark, only if
 * the project is there; the alerts it reads; the marks read after them.
 */
export async function markProjectSeen(
  userId: string,
  projectId: string,
  readAt: string,
): Promise<Unread> {
  const until = Math.min(Date.parse(readAt), serverNow().getTime());
  if (!Number.isFinite(until)) throw new HttpError(400, "Ugyldig tidspunkt.");
  const db = getDb();
  const now = serverNow().toISOString();
  const [snapshot, [marked, , views, comments, latest]] = await Promise.all([
    projectSnapshot(),
    db.batch([
      db.run(sql`
        insert into ${projectView} (user_id, project_id, saved, created_at, seen_at)
        select ${userId}, ${project.id}, 0, ${until}, ${until}
        from ${project} where ${project.id} = ${projectId}
        on conflict (user_id, project_id) do update
        set seen_at = max(${projectView.seenAt}, ${until})`),
      // What it has read of the project, its alerts there have been opened.
      projectAlertsRead(userId, projectId, until),
      viewsQuery(userId),
      commentsQuery(userId),
      latestQuery(userId),
    ]),
  ]);
  if (!marked.rowsAffected) throw new HttpError(404, "Prosjektet finnes ikke.");
  return summarize(userId, now, views, comments, latest, snapshot.rows);
}
