import "server-only";
import { cleanDrawing, withSections } from "../map-drawing/model";
import { createHash } from "node:crypto";
import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import type { BatchItem, BatchResponse } from "drizzle-orm/batch";
import { alias } from "drizzle-orm/sqlite-core";
import { getDb } from "../db/client";
import {
  alert,
  comment,
  placeFollow,
  project,
  projectView,
  rateLimit,
  suggestion,
  user,
  vote,
  projectSlug,
} from "../db/schema";
import { pickSlug, slugBase, slugOwners, withSlug } from "../db/slugs";
import { projectEvents, type Comment, type Project } from "../data";
import type {
  CommentList,
  CommunityData,
  ProjectActivity,
} from "../community";
import type { WireList } from "../project-wire";
import { HttpError } from "./http";
import { membershipChanges } from "../programmes";
import { credit, readCredits } from "./credits";
import { serverNow } from "./clock";
import { dropCommentAlerts, followAlerts, replyAlert, unseenAlertsQuery } from "./alerts";
import { findPlace } from "../places";
import { seriousProjects } from "../project-checks";
import { checkRows, silencesFrom, silencesQuery, type Silences } from "./project-checks";
import { projectSnapshot, projectsWritten, type ProjectSnapshot } from "./project-snapshot";
import { changed, generation } from "./changes";
import { selfPublished } from "./self-published";
import {
  commentsQuery,
  latestQuery,
  summarizeUnread,
  viewsQuery,
  type CommentRow,
  type ProjectViewRow,
} from "./unread";
import type { Unread } from "../unread";
import {
  type Actor,
  recordedAfter,
  revisionInsert,
  withRecorded,
} from "./revisions";

const week = 7 * 24 * 60 * 60 * 1000;

/** Comment counts per project: all, and the past week's. One project's if `projectId` is given. */
async function readActivity(projectId?: string) {
  const weekAgo = new Date(serverNow().getTime() - week).toISOString();
  const rows = await getDb()
    .select({
      projectId: comment.projectId,
      comments: sql<number>`count(*)`,
      recent: sql<number>`coalesce(sum(${comment.date} >= ${weekAgo}), 0)`,
    })
    .from(comment)
    // Deleted comments keep their place in threads with their text emptied.
    .where(
      and(
        ne(comment.text, ""),
        projectId ? eq(comment.projectId, projectId) : undefined,
      ),
    )
    .groupBy(comment.projectId);
  return Object.fromEntries(
    rows.map(({ projectId, ...counts }) => [projectId, counts]),
  ) as Record<string, ProjectActivity>;
}

/**
 * Every project's comment counts, as every page and poll reads them: kept
 * while nothing is written (`generation`), and a minute at most, as the
 * week's counts move with the clock.
 */
let heldActivity: { generation: number; at: number; activity: Promise<Record<string, ProjectActivity>> } | undefined;
function everyonesActivity() {
  const now = Date.now();
  const at = generation();
  if (!heldActivity || heldActivity.generation !== at || now - heldActivity.at > 60_000) {
    const entry = { generation: at, at: now, activity: readActivity() };
    heldActivity = entry;
    entry.activity.catch(() => {
      if (heldActivity === entry) heldActivity = undefined;
    });
  }
  return heldActivity.activity;
}

/** Who reads the community: a member, a moderator acting as one, or anyone. */
export type Viewer = { userId?: string; moderator?: boolean };

/** A community read, with the tag the client sends back to ask if it changed. */
export type CommunityRead = {
  data: CommunityData;
  /** All but the projects. */
  rest: Omit<CommunityData, "projects">;
  /** The projects as they travel, and the hash that names them (see `lib/project-wire.ts`). */
  wire: WireList;
  list: string;
  etag: string;
  /** `data` as JSON, the projects' part as the snapshot holds it. */
  json: () => string;
  /** As the explorer polls it: the list's hash in the projects' place. */
  pollJson: () => string;
};

/** What a member's own reads in the community, and with `unread`, their unread marks. */
export type MemberRead = {
  userId: string;
  moderator: boolean;
  views: ProjectViewRow[];
  votes: { commentId: string; value: number }[];
  pending: number;
  alerts: number;
  /** The places they follow, the latest last. */
  follows: string[];
  silences?: Silences;
  unread?: { comments: CommentRow[]; latest: { projectId: string; latest: string }[] };
};

/**
 * Everything the member's own in the community, in one batch: one round
 * trip, rather than one per query. With `unread`, the comments their unread
 * marks are counted from too (`unreadOf`).
 */
export async function readMember(
  { userId, moderator }: { userId: string; moderator: boolean },
  { unread = false } = {},
): Promise<MemberRead> {
  const db = getDb();
  const count = sql<number>`count(*)`;
  const core = [
    viewsQuery(userId),
    db.select({ commentId: vote.commentId, value: vote.value }).from(vote).where(eq(vote.userId, userId)),
    db
      .select({ count })
      .from(suggestion)
      .where(
        moderator
          ? // The queue, and what the agent published that no one has looked over.
            or(eq(suggestion.status, "pending"), selfPublished)
          : and(eq(suggestion.status, "pending"), eq(suggestion.userId, userId)),
      ),
    unseenAlertsQuery(userId),
    db
      .select({ place: placeFollow.place })
      .from(placeFollow)
      .where(eq(placeFollow.userId, userId))
      .orderBy(placeFollow.createdAt),
  ] as const;
  const more: BatchItem<"sqlite">[] = [
    ...(unread ? [commentsQuery(userId), latestQuery(userId)] : []),
    ...(moderator ? [silencesQuery()] : []),
  ];
  const results = (await db.batch([...core, ...more])) as unknown[];
  const [views, votes, [pending], [alerts], follows] = results as unknown as BatchResponse<typeof core>;
  let rest = results.slice(core.length);
  let unreadRows: MemberRead["unread"];
  if (unread) {
    unreadRows = {
      comments: rest[0] as CommentRow[],
      latest: rest[1] as { projectId: string; latest: string }[],
    };
    rest = rest.slice(2);
  }
  return {
    userId,
    moderator,
    views,
    votes,
    pending: pending?.count ?? 0,
    alerts: alerts?.count ?? 0,
    follows: follows.map((row) => row.place),
    silences: moderator ? silencesFrom(rest[0] as Awaited<ReturnType<typeof silencesQuery>>) : undefined,
    unread: unreadRows,
  };
}

/** The member's unread marks, from a `readMember` with `unread`. */
export function unreadOf(member: MemberRead, snapshot: ProjectSnapshot): Unread | null {
  if (!member.unread) return null;
  const { comments, latest } = member.unread;
  return summarizeUnread(member.userId, serverNow().toISOString(), member.views, comments, latest, snapshot.rows);
}

/**
 * Everything the explorer shows. `suggestions` counts pending suggestions:
 * the whole queue for moderators, the viewer's own for everyone else.
 * Approved suggestions credit their members on projects and updates.
 *
 * What's the same for everyone is asked for at once, while `viewer` (the
 * session) is still being read; the member's own once it is, in one batch
 * (`readMember`), or from `member`, the caller's read of it.
 */
export async function readCommunity(
  viewer: Viewer | Promise<Viewer>,
  { member }: { member?: Promise<MemberRead | null> } = {},
): Promise<CommunityRead> {
  const shared = Promise.all([projectSnapshot(), everyonesActivity()]);
  // Awaited below; a failed session read mustn't leave it unhandled.
  shared.catch(() => {});
  const own =
    member ??
    Promise.resolve(viewer).then(({ userId, moderator = false }) =>
      userId ? readMember({ userId, moderator }) : null,
    );
  const [[snapshot, activity], read] = await Promise.all([shared, own]);
  // All but the projects: the member's own, and the comment counts.
  const rest: Omit<CommunityData, "projects"> = {
    activity,
    saved: read ? read.views.filter((row) => row.saved).map((row) => row.projectId) : [],
    votes: Object.fromEntries((read?.votes ?? []).map((row) => [row.commentId, row.value])),
    suggestions: read?.pending ?? 0,
    alerts: read?.alerts ?? 0,
    follows: read?.follows ?? [],
    checks: read?.silences
      ? seriousProjects(
          checkRows(
            snapshot.rows.map((row) => row.data),
            read.silences,
          ),
        )
      : 0,
  };
  const restJson = JSON.stringify(rest);
  return {
    data: { projects: snapshot.list, ...rest },
    rest,
    wire: snapshot.wire,
    list: snapshot.hash,
    // The same for both forms: each names the same projects and the rest.
    etag: `"${createHash("sha1")
      .update(snapshot.hash)
      .update(restJson)
      .digest("base64url")}"`,
    json: () => `{"projects":${snapshot.projectsJson()},${restJson.slice(1)}`,
    pollJson: () =>
      `{"list":${JSON.stringify(snapshot.hash)},${restJson.slice(1)}`,
  };
}

const author = sql<string>`coalesce(${user.username}, ${comment.seedAuthor}, 'slettet_bruker')`;

/**
 * A list of comments, oldest first. References to updates that are gone,
 * and to parents that are, read as none. A deleted comment that others
 * replied to stays in its project's list, without author or text.
 *
 * `{ slug }` reads the discussion of the project a page's address names,
 * now or before a rename, without first asking which project that is.
 */
export async function readComments(
  list: CommentList | { slug: string },
): Promise<Comment[]> {
  const db = getDb();
  const parent = alias(comment, "parent");
  let which;
  if (typeof list !== "string")
    which = eq(
      comment.projectId,
      db
        .select({ id: projectSlug.projectId })
        .from(projectSlug)
        .where(eq(projectSlug.slug, list.slug)),
    );
  else {
    const key = list.slice(list.indexOf(":") + 1);
    which = list.startsWith("project:")
      ? eq(comment.projectId, key)
      : and(sql`${author} = ${key}`, ne(comment.text, ""));
  }
  const [rows, snapshot] = await Promise.all([
    db
      .select({
        id: comment.id,
        projectId: comment.projectId,
        updateId: comment.updateId,
        parentId: parent.id,
        author,
        text: comment.text,
        date: comment.date,
        votes: sql<number>`${comment.seedVotes} + coalesce(sum(${vote.value}), 0)`,
      })
      .from(comment)
      .leftJoin(user, eq(comment.userId, user.id))
      .leftJoin(parent, eq(comment.parentId, parent.id))
      .leftJoin(vote, eq(vote.commentId, comment.id))
      .where(which)
      .groupBy(comment.id)
      .orderBy(comment.date, comment.id),
    projectSnapshot(),
  ]);
  const updateIds = new Map<string, Set<string>>();
  const updatesOf = (projectId: string) => {
    let ids = updateIds.get(projectId);
    if (!ids) {
      const data = snapshot.rows.find((row) => row.data.id === projectId)?.data;
      ids = new Set(data ? projectEvents(data).map((update) => update.id) : []);
      updateIds.set(projectId, ids);
    }
    return ids;
  };
  return rows.map((row) => ({
    ...row,
    updateId: updatesOf(row.projectId).has(row.updateId)
      ? row.updateId
      : undefined,
    parentId: row.parentId ?? undefined,
    ...(!row.text && { author: "", votes: 0, deleted: true }),
  }));
}

/**
 * Atomic per-key throttling that works across server instances: at most
 * `limit` requests per `window` milliseconds. Its rows share a table with
 * Better Auth's limits, which clears away those last asked for more than a
 * minute ago, so `lastRequest` holds when the window ends: an hour's count
 * lasts the hour.
 */
export async function throttle(
  userId: string,
  {
    key = `community:${userId}`,
    limit = 40,
    window = 60_000,
    message = "Litt mange endringer på kort tid. Vent et minutt og prøv igjen.",
  } = {},
) {
  const now = serverNow().getTime();
  const ends = now + window;
  const expired = sql`${rateLimit.lastRequest} <= ${now}`;
  const [row] = await getDb()
    .insert(rateLimit)
    .values({ id: key, key, count: 1, lastRequest: ends })
    .onConflictDoUpdate({
      target: rateLimit.key,
      set: {
        count: sql`case when ${expired} then 1 else ${rateLimit.count} + 1 end`,
        lastRequest: sql`case when ${expired} then ${ends} else ${rateLimit.lastRequest} end`,
      },
    })
    .returning();
  if (row.count > limit) throw new HttpError(429, message);
}

export async function findProject(id: string) {
  const [row] = await getDb()
    .select({ data: project.data })
    .from(project)
    .where(eq(project.id, id));
  if (!row) throw new HttpError(404, "Prosjektet finnes ikke.");
  return row.data;
}

/**
 * Saves a project, and with `membership` which programme it's a section of
 * (`partOf`) or, for a programme, which sections it lists and in what order
 * (`sections`). Membership is stored in programmes' lists alone, so one save
 * can change several projects: this one, and the programmes gaining or
 * losing a section. They're written together in one batch, each with a
 * revision crediting `by` and what its revisions now say of its budget and
 * year, and each is returned, this one first. Without `membership`, a
 * project's membership stays as stored, whatever `partOf` and `sections` say.
 * `also` joins the batch: what an approved suggestion records of itself,
 * which credits its member, lands with the revision that tells readers of
 * the projects to read them again (see `projectSnapshot`). So do the alerts
 * to those who follow the project or its place (`followAlerts`).
 *
 * `base` is the `updated` of the record the change was made to: with one, a
 * project someone has saved since is refused (409), and the change is made
 * again to what it is now (`editProject` in community-provider.tsx).
 *
 * One at a time, so what a save reads is what it writes over. Edit and
 * creation times always come from the server.
 */
export function saveProject(...save: Parameters<typeof writeProject>) {
  const saved = saving.then(() => writeProject(...save));
  saving = saved.catch(() => {});
  return saved;
}
let saving: Promise<unknown> = Promise.resolve();

async function writeProject(
  data: Project,
  create: boolean,
  by: Actor,
  membership = false,
  also: BatchItem<"sqlite">[] = [],
  base?: string,
): Promise<Project[]> {
  const db = getDb();
  const at = serverNow();
  const now = at.toISOString();
  const existing = create ? undefined : await findProject(data.id);
  if (existing && base !== undefined && existing.updated !== base)
    throw new HttpError(409, "Noen andre har endret prosjektet i mellomtiden. Prøv igjen.");
  if (create) {
    const [taken] = await db
      .select({ id: project.id })
      .from(project)
      .where(eq(project.id, data.id));
    if (taken) throw new HttpError(409, "Prosjektet finnes allerede.");
  }
  // Every programme, as stored: those a save may change.
  const programmes = (
    await db
      .select({ data: project.data })
      .from(project)
      .where(sql`json_extract(${project.data}, '$.programme') = 1`)
  ).map((row) => row.data);
  // The slug follows the title; kept while the title reads the same.
  const [current] = create
    ? []
    : await db.select({ slug: project.slug }).from(project).where(eq(project.id, data.id));
  const slug =
    current?.slug && existing && slugBase(existing.title) === slugBase(data.title)
      ? current.slug
      : pickSlug(data.title, data.id, await slugOwners(db, data.title));
  const stored: Project = {
    ...data,
    // Its own column's; never in the data.
    slug: undefined,
    partOf: undefined,
    sections: data.programme ? (existing?.sections ?? []) : undefined,
    // Its roads that follow a section do, whoever sent it: a page opened before there were map drawings too.
    mapDrawing: data.mapDrawing && cleanDrawing(withSections(data.mapDrawing, data.crossSections)),
    updated: now,
    created: create ? now : existing?.created,
  };
  let changed: Project[] = [];
  if (membership) {
    if (data.programme) {
      const ids = [...new Set(data.sections ?? [])];
      const found = ids.length
        ? await db
            .select({ id: project.id, data: project.data })
            .from(project)
            .where(inArray(project.id, ids))
        : [];
      if (
        found.length !== ids.length ||
        found.some((row) => row.data.programme || row.id === data.id)
      )
        throw new HttpError(400, "Bare prosjekter som finnes kan være delstrekninger.");
      stored.sections = ids;
    } else if (
      data.partOf &&
      !programmes.some((programme) => programme.id === data.partOf)
    )
      throw new HttpError(400, "Programmet finnes ikke.");
    changed = membershipChanges({ ...stored, partOf: data.partOf }, programmes).map(
      (programme) => ({ ...programme, updated: now }),
    );
  }
  const saved = [stored, ...changed];
  const recorded = await Promise.all(
    saved.map((item) => recordedAfter(item, at, by)),
  );
  const alerts = await followAlerts(db, { before: existing, after: stored, programmes, by, at });
  const write = (item: Project, index: number) =>
    db
      .update(project)
      .set({ data: item, recorded: recorded[index] })
      .where(eq(project.id, item.id));
  await db.batch([
    db.insert(projectSlug).values({ slug, projectId: stored.id }).onConflictDoNothing(),
    create
      ? db
          .insert(project)
          .values({ id: stored.id, data: stored, recorded: recorded[0], slug })
      : db
          .update(project)
          .set({ data: stored, recorded: recorded[0], slug })
          .where(eq(project.id, stored.id)),
    revisionInsert(db, create ? "create" : "edit", stored, by, { at }),
    ...changed.flatMap((item, index) => [
      write(item, index + 1),
      revisionInsert(db, "edit", item, by, { at }),
    ]),
    ...alerts,
    ...also,
  ]);
  projectsWritten();
  const [credits, slugs] = await Promise.all([
    readCredits(),
    db
      .select({ id: project.id, slug: project.slug })
      .from(project)
      .where(inArray(project.id, saved.map((item) => item.id))),
  ]);
  return saved.map((item, index) =>
    withSlug(
      withRecorded(credit(item, credits), recorded[index]),
      slugs.find((row) => row.id === item.id)?.slug,
    ),
  );
}

/**
 * Deletes a project with everything that hangs on it: its discussion and
 * votes, members' views and saves, and suggestions about it. Spelled out
 * rather than left to the foreign keys, which a connection may not enforce.
 */
export async function deleteProject(id: string, by: Actor) {
  const existing = await findProject(id);
  const db = getDb();
  const comments = db
    .select({ id: comment.id })
    .from(comment)
    .where(eq(comment.projectId, id));
  await db.batch([
    db.delete(vote).where(inArray(vote.commentId, comments)),
    db.delete(alert).where(eq(alert.projectId, id)),
    db.delete(comment).where(eq(comment.projectId, id)),
    db.delete(projectView).where(eq(projectView.projectId, id)),
    db.delete(suggestion).where(eq(suggestion.projectId, id)),
    db.delete(project).where(eq(project.id, id)),
    // Its names are free for others.
    db.delete(projectSlug).where(eq(projectSlug.projectId, id)),
    // Its last state, to restore it from.
    revisionInsert(db, "delete", existing, by),
  ]);
  projectsWritten();
}

export async function castVote(
  userId: string,
  commentId: string,
  value: -1 | 0 | 1,
) {
  const db = getDb();
  const [target] = await db
    .select({ id: comment.id })
    .from(comment)
    .where(eq(comment.id, commentId));
  if (!target) throw new HttpError(404, "Kommentaren finnes ikke.");
  if (value === 0)
    await db
      .delete(vote)
      .where(and(eq(vote.userId, userId), eq(vote.commentId, commentId)));
  else
    await db
      .insert(vote)
      .values({ userId, commentId, value })
      .onConflictDoUpdate({
        target: [vote.userId, vote.commentId],
        set: { value },
      });
  const [total] = await db
    .select({
      votes: sql<number>`${comment.seedVotes} + coalesce(sum(${vote.value}), 0)`,
    })
    .from(comment)
    .leftJoin(vote, eq(vote.commentId, comment.id))
    .where(eq(comment.id, commentId))
    .groupBy(comment.id);
  changed({ kind: "votes" });
  return total.votes;
}

/** A first view of a project, now: nothing before it is unread. */
function newView(userId: string, projectId: string, saved = false) {
  const now = serverNow();
  return { userId, projectId, saved, createdAt: now, seenAt: now };
}

/** Saving keeps the read state of a project already opened. */
export async function setSaved(
  userId: string,
  projectId: string,
  saved: boolean,
) {
  await findProject(projectId);
  await getDb()
    .insert(projectView)
    .values(newView(userId, projectId, saved))
    .onConflictDoUpdate({
      target: [projectView.userId, projectView.projectId],
      set: { saved },
    });
}

/** Follows a place the site lists, or stops. */
export async function setFollow(userId: string, place: string, following: boolean) {
  if (!findPlace(place)) throw new HttpError(404, "Stedet finnes ikke.");
  const db = getDb();
  if (following)
    await db.insert(placeFollow).values({ userId, place, createdAt: serverNow() }).onConflictDoNothing();
  else
    await db.delete(placeFollow).where(and(eq(placeFollow.userId, userId), eq(placeFollow.place, place)));
}

export async function addComment(
  userId: string,
  input: {
    projectId: string;
    updateId?: string;
    parentId?: string;
    text: string;
  },
) {
  const target = await findProject(input.projectId);
  if (
    input.updateId &&
    !projectEvents(target).some((update) => update.id === input.updateId)
  )
    throw new HttpError(400, "Oppdateringen finnes ikke.");
  const db = getDb();
  let recipientId: string | null = null;
  if (input.parentId) {
    const [parent] = await db
      .select({ projectId: comment.projectId, userId: comment.userId })
      .from(comment)
      .where(eq(comment.id, input.parentId));
    if (!parent || parent.projectId !== input.projectId)
      throw new HttpError(400, "Svaret må tilhøre den samme samtalen.");
    recipientId = parent.userId;
  }
  const id = crypto.randomUUID();
  const at = serverNow();
  // A reply alerts the author of what it answers, in the same batch.
  const alerted = replyAlert(db, {
    id,
    projectId: input.projectId,
    actorId: userId,
    recipientId,
    at,
  });
  // Identity and timestamps always come from the verified session and server.
  // Commenting counts as having opened the project; an earlier view keeps
  // its read state.
  await db.batch([
    db.insert(comment).values({
      id,
      projectId: input.projectId,
      // A reply lives in its thread, wherever that is.
      updateId: (!input.parentId && input.updateId) || "",
      parentId: input.parentId,
      text: input.text,
      date: at.toISOString(),
      userId,
    }),
    db
      .insert(projectView)
      .values(newView(userId, input.projectId))
      .onConflictDoNothing(),
    ...(alerted ? [alerted] : []),
  ]);
  changed({ kind: "discussion", projectId: input.projectId });
  const [comments, activity] = await Promise.all([
    readComments(`project:${input.projectId}`),
    readActivity(input.projectId),
  ]);
  return { comments, activity: activity[input.projectId] };
}

/**
 * Deletes a member's own comment. One that others replied to stays as a
 * placeholder holding its thread together; a placeholder left without
 * replies goes too.
 */
export async function deleteComment(userId: string, commentId: string) {
  const db = getDb();
  const [target] = await db
    .select({ projectId: comment.projectId, userId: comment.userId })
    .from(comment)
    .where(eq(comment.id, commentId));
  if (!target || !target.userId)
    throw new HttpError(404, "Kommentaren finnes ikke.");
  if (target.userId !== userId)
    throw new HttpError(403, "Du kan bare slette dine egne kommentarer.");
  let id: string | null = commentId;
  let own = true;
  while (id) {
    const [reply] = await db
      .select({ id: comment.id })
      .from(comment)
      .where(eq(comment.parentId, id))
      .limit(1);
    if (reply) {
      if (own)
        await db.batch([
          db
            .update(comment)
            .set({ text: "", userId: null, seedAuthor: null, seedVotes: 0 })
            .where(eq(comment.id, id)),
          db.delete(vote).where(eq(vote.commentId, id)),
          ...dropCommentAlerts(db, id),
        ]);
      break;
    }
    const [row] = await db
      .select({ parentId: comment.parentId })
      .from(comment)
      .where(eq(comment.id, id));
    await db.batch([
      db.delete(vote).where(eq(vote.commentId, id)),
      ...dropCommentAlerts(db, id),
      db.delete(comment).where(eq(comment.id, id)),
    ]);
    // Up the thread: only a placeholder parent, now perhaps without replies.
    const parentId: string | null = row?.parentId ?? null;
    if (!parentId) break;
    const [parent] = await db
      .select({ text: comment.text })
      .from(comment)
      .where(eq(comment.id, parentId));
    id = parent && !parent.text ? parentId : null;
    own = false;
  }
  changed({ kind: "discussion", projectId: target.projectId });
  const [comments, activity] = await Promise.all([
    readComments(`project:${target.projectId}`),
    readActivity(target.projectId),
  ]);
  return {
    projectId: target.projectId,
    comments,
    activity: activity[target.projectId] ?? { comments: 0, recent: 0 },
  };
}
