import "server-only";
import {
  aliasedTable,
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  ne,
  not,
  sql,
} from "drizzle-orm";
import type { z } from "zod";
import { getDb } from "../db/client";
import { project, projectSlug, suggestion, user } from "../db/schema";
import { projectSchema } from "../community-rules";
import { blankProject, isPost, ownPhotos, type Project, withPhotos } from "../data";
import { upgradeCorrection, upgradeKeys } from "../timeline";
import {
  agentName,
  agentUserId,
  applyChanges,
  correctionKeys,
  type CorrectionChanges,
  correctionValue,
  type CorrectionKey,
  photoKeys,
  type Suggestion,
  type SuggestionLists,
  tipTitle,
} from "../suggestions";
import type { submitSchema } from "../suggestion-schemas";
import type { AgentDrawingInfo } from "../suggestions";
import { readAgentChange } from "../agent-project";
import { joinNames } from "../raw-input";
import { fields } from "../project-draft";
import { publishAgent } from "./agent-publish";
import { suggestionAlert } from "./alerts";
import { silenceCheck } from "./project-checks";
import { projectSnapshot } from "./project-snapshot";
import { selfPublished } from "./self-published";
import { findProject, saveProject, throttle } from "./community";
import { HttpError } from "./http";
import { publishUploads, requireOwnImages } from "./uploads";
import { serverNow } from "./clock";
import type { Actor } from "./revisions";

type Submission = z.output<typeof submitSchema>;
type Row = typeof suggestion.$inferSelect;

const maxPending = 20;

function projectImages(data: Project) {
  return [data.image, ...(data.images ?? []).map((photo) => photo.src)].filter(
    Boolean,
  );
}

function sameValue(a: unknown, b: unknown) {
  return JSON.stringify(a ?? "") === JSON.stringify(b ?? "");
}

export async function submitSuggestion(userId: string, input: Submission) {
  await throttle(userId, {
    key: `suggest:${userId}`,
    limit: 10,
    window: 3_600_000,
    message: "Du har sendt mange forslag. Prøv igjen om en time.",
  });
  const db = getDb();
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)` })
    .from(suggestion)
    .where(and(eq(suggestion.userId, userId), eq(suggestion.status, "pending")));
  if (count >= maxPending)
    throw new HttpError(
      429,
      "Du har mange forslag som venter. Vent til noen er behandlet.",
    );
  const base = {
    id: crypto.randomUUID(),
    userId,
    note: "note" in input ? input.note : "",
    createdAt: serverNow(),
  };
  switch (input.kind) {
    case "project": {
      // Identity, history and labels are the server's, never the member's.
      const now = serverNow().toISOString();
      const data: Project = {
        ...input.project,
        id: `prosjekt-${crypto.randomUUID().slice(0, 8)}`,
        // Its timeline's events; posts are moderators' to write.
        updates: input.project.updates.filter((update) => !isPost(update)),
        comments: 0,
        updated: now,
        created: undefined,
        example: undefined,
      };
      await requireOwnImages(projectImages(data), userId);
      await db
        .insert(suggestion)
        .values({ ...base, kind: "project", data: { project: data } });
      return;
    }
    case "correction": {
      const current = await findProject(input.projectId);
      // A page loaded before timelines were steps sends the old keys.
      const proposed: CorrectionChanges = upgradeCorrection(
        { ...input.changes },
        undefined,
        current,
      ).changes;
      // The timeline's events alone: a correction never touches a post.
      if (proposed.updates)
        proposed.updates = proposed.updates.filter((update) => !isPost(update));
      if (photoKeys.some((key) => key in proposed)) {
        // Photos the project has keep their captions and credits; the
        // member credits only the ones they add.
        const next = applyChanges(current, proposed);
        proposed.image = next.image;
        // None left travels as an empty list, which storage keeps.
        if (next.images || current.images) proposed.images = next.images ?? [];
        else delete proposed.images;
        proposed.imageCredit = next.imageCredit;
        proposed.imageDate = next.imageDate;
        proposed.imageSource = next.imageSource;
        await requireOwnImages(projectImages(next), userId);
      }
      const changes: CorrectionChanges = {};
      for (const key of correctionKeys)
        if (
          key in proposed &&
          !sameValue(proposed[key], correctionValue(current, key))
        )
          Object.assign(changes, { [key]: proposed[key] });
      // The centre follows the drawing and never changes on its own.
      delete changes.center;
      // The photos and their credits travel together.
      if (photoKeys.some((key) => key in changes))
        for (const key of photoKeys)
          if (key in proposed) Object.assign(changes, { [key]: proposed[key] });
      if (!Object.keys(changes).length)
        throw new HttpError(400, "Forslaget endrer ingenting.");
      projectSchema.parse(applyChanges(current, changes));
      const before = Object.fromEntries(
        Object.keys(changes).map((key) => [
          key,
          correctionValue(current, key as CorrectionKey),
        ]),
      );
      await db.insert(suggestion).values({
        ...base,
        kind: "correction",
        projectId: current.id,
        data: { changes, base: before },
      });
      return;
    }
    case "update": {
      await findProject(input.projectId);
      if (input.image) await requireOwnImages([input.image], userId);
      await db.insert(suggestion).values({
        ...base,
        kind: "update",
        projectId: input.projectId,
        data: {
          text: input.text,
          sourceUrl: input.sourceUrl,
          image: input.image,
        },
      });
      return;
    }
  }
}

/** The agent account, made on its first use. */
export async function ensureAgentUser() {
  const now = serverNow();
  await getDb()
    .insert(user)
    .values({
      id: agentUserId,
      name: agentName,
      email: "agent@planfri.invalid",
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();
}

/**
 * An agent's research (the research skill's JSON), as the agent account's
 * suggestion: a new project, or with `projectId` changes to that one.
 */
export async function submitAgentSuggestion(input: {
  raw: string;
  /** The project it changes: its id, its address or the slug in it. */
  project?: string;
  /** Without `project`: one by this title is the project it changes. */
  title?: string;
  note: string;
  /** How its drawing was made, by the research script. */
  drawing?: AgentDrawingInfo;
  /**
   * Publish a new project at once, or a change's drawing, if its drawing
   * is sure; a change's other fields go up regardless (see `publishAgent`).
   */
  publish?: boolean;
  /** Take the place of the agent's suggestion about it still waiting, if any. */
  replace?: boolean;
}) {
  const db = getDb();
  let projectId: string | undefined;
  let matched = false;
  if (input.project) {
    const last =
      input.project.replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").at(-1) ?? "";
    let key = last;
    try {
      key = decodeURIComponent(last);
    } catch {}
    const [bySlug] = await db
      .select({ id: projectSlug.projectId })
      .from(projectSlug)
      .where(eq(projectSlug.slug, key));
    projectId = (await findProject(bySlug?.id ?? key)).id;
  } else if (input.title) {
    const [same] = await db
      .select({ id: project.id })
      .from(project)
      .where(
        sql`lower(trim(json_extract(${project.data}, '$.title'))) = lower(${input.title.trim()})`,
      )
      .limit(1);
    projectId = same?.id;
    matched = Boolean(same);
  }
  // What a change changes, as the editor would save it.
  const changes = async (raw: string) => {
    if (!projectId) return undefined;
    const change = readAgentChange(raw, await findProject(projectId), (await projectSnapshot()).open());
    if ("error" in change) throw new HttpError(400, change.error);
    return change;
  };
  // A change that changes nothing would only cost a moderator a look.
  const change = await changes(input.raw);
  const changed = change?.ids;
  if (changed?.length === 0 && projectId) {
    // But it has been looked into, and stands: its page says when.
    await ensureAgentUser();
    await silenceCheck(agentUserId, projectId, "stale");
    throw new HttpError(422, "Planfri har alt dette forslaget sier; det er ikke sendt.");
  }
  /** What it changes, by the editor's names for the fields, and what of it couldn't be read, over what the project has. */
  const changing = change && { changes: change.ids.map((id) => fields[id].label.toLowerCase()), warnings: change.warnings };
  // One suggestion per project from the agent at a time: a second waiting
  // beside the first would have the moderator compare them.
  const waiting = (
    await db
      .select({ id: suggestion.id, data: suggestion.data, createdAt: suggestion.createdAt })
      .from(suggestion)
      .where(
        and(
          eq(suggestion.kind, "agent"),
          eq(suggestion.status, "pending"),
          projectId ? eq(suggestion.projectId, projectId) : isNull(suggestion.projectId),
        ),
      )
  ).filter(
    (row) =>
      projectId ||
      ("raw" in row.data &&
        input.title !== undefined &&
        rawTitle(row.data.raw).toLocaleLowerCase("nb") === input.title.trim().toLocaleLowerCase("nb")),
  );
  if (waiting.length && !input.replace) {
    const [first] = waiting;
    const ids = "raw" in first.data ? (await changes(first.data.raw).catch(() => undefined))?.ids : undefined;
    const what = ids?.length ? `, endrer ${joinNames(ids.map((id) => fields[id].label.toLowerCase()))}` : "";
    throw new HttpError(
      409,
      `Agenten har alt et forslag om dette som venter i Forslag (sendt ${first.createdAt.toISOString().slice(0, 10)}${what}).`,
    );
  }
  if (waiting.length)
    await db.delete(suggestion).where(
      and(
        eq(suggestion.status, "pending"),
        inArray(
          suggestion.id,
          waiting.map((row) => row.id),
        ),
      ),
    );
  const now = serverNow();
  await ensureAgentUser();
  const id = crypto.randomUUID();
  const data = { raw: input.raw, ...(input.drawing && { drawing: input.drawing }) };
  await db.insert(suggestion).values({
    id,
    kind: "agent",
    userId: agentUserId,
    projectId,
    note: input.note,
    data,
    createdAt: now,
  });
  // A change to a project goes up at once if it may; a new project only
  // when asked, with a sure drawing.
  if (!input.publish && !projectId) return { id, projectId, matched, published: false, ...changing };
  const publication = await publishAgent({
    id,
    raw: input.raw,
    projectId,
    drawing: input.drawing,
    publish: input.publish ?? false,
  });
  if (publication.published) {
    // Its drawing, when it may not go up, waits for a moderator.
    if (publication.waiting)
      await db.insert(suggestion).values({
        id: crypto.randomUUID(),
        kind: "agent",
        userId: agentUserId,
        projectId: publication.projectId,
        note: input.note,
        data: {
          raw: publication.waiting.raw,
          ...(input.drawing && { drawing: input.drawing }),
          held: publication.waiting.held,
        },
        createdAt: now,
      });
    return {
      id,
      projectId: publication.projectId,
      matched,
      published: true,
      url: publication.url,
      ...(publication.waiting && { held: publication.waiting.held }),
      ...changing,
    };
  }
  // Waiting for a moderator, who sees why it wasn't published.
  await db
    .update(suggestion)
    .set({ data: { ...data, held: publication.held } })
    .where(eq(suggestion.id, id));
  return { id, projectId, matched, published: false, held: publication.held, ...changing };
}

/** Claims a pending suggestion so two moderators never apply it twice. */
async function claim(
  id: string,
  reviewerId: string,
  status: "approved" | "rejected",
  reason = "",
) {
  const [row] = await getDb()
    .update(suggestion)
    .set({ status, reason, reviewerId, reviewedAt: serverNow() })
    .where(and(eq(suggestion.id, id), eq(suggestion.status, "pending")))
    .returning();
  if (row) return row;
  const [exists] = await getDb()
    .select({ id: suggestion.id })
    .from(suggestion)
    .where(eq(suggestion.id, id));
  throw exists
    ? new HttpError(409, "Forslaget er allerede behandlet.")
    : new HttpError(404, "Forslaget finnes ikke.");
}

export async function rejectSuggestion(
  reviewerId: string,
  id: string,
  reason: string,
) {
  const row = await claim(id, reviewerId, "rejected", reason);
  await suggestionAlert(getDb(), row, {
    approved: false,
    projectId: row.projectId,
    at: row.reviewedAt ?? serverNow(),
    reason,
  });
}

export async function approveSuggestion(
  reviewerId: string,
  input: {
    id: string;
    title?: string;
    description?: string;
    text?: string;
    /** A correction's to apply; a page loaded before timelines were steps names the old ones. */
    keys?: string[];
    /** An agent's: the project the moderator made or changed from it. */
    projectId?: string;
  },
) {
  const row = await claim(input.id, reviewerId, "approved");
  try {
    await apply(row, input, { userId: reviewerId, suggestionId: row.id });
  } catch (error) {
    await getDb()
      .update(suggestion)
      // As it was before the approval, should the project have been saved.
      .set({
        status: "pending",
        reviewerId: null,
        reviewedAt: null,
        projectId: row.projectId,
        data: row.data,
      })
      .where(eq(suggestion.id, row.id));
    throw error;
  }
}

async function apply(
  row: Row,
  input: Parameters<typeof approveSuggestion>[1],
  by: Actor,
) {
  const [author] = await getDb()
    .select({ username: user.username })
    .from(user)
    .where(eq(user.id, row.userId));
  // Photo credits are the one place the data model names a contributor.
  const credit = author?.username ? `@${author.username}` : undefined;
  const data = row.data;
  /** Tells the member it's approved, in the batch that saves the project. */
  const approved = (projectId: string, updateId?: string) => {
    const alert = suggestionAlert(getDb(), row, { approved: true, projectId, at: serverNow(), updateId });
    return alert ? [alert] : [];
  };
  if (row.kind === "agent") {
    // The moderator has already saved the project from it in the editor.
    const projectId = input.projectId ?? row.projectId;
    if (!projectId) throw new HttpError(400, "Lagre prosjektet først.");
    await findProject(projectId);
    await record(row, { projectId });
    return;
  }
  if (row.kind === "project" && "project" in data) {
    // Photos the member didn't name a source for are credited to them.
    const next: Project = {
      ...data.project,
      title: input.title ?? data.project.title,
      description: input.description ?? data.project.description,
      ...withPhotos(
        data.project,
        ownPhotos(data.project).map((photo) => ({
          ...photo,
          credit: photo.credit || credit,
        })),
      ),
    };
    // A new project brings its programme, or a programme its sections.
    await saveProject(projectSchema.parse(next) as Project, true, by, true, [
      record(row, { projectId: next.id }),
      ...approved(next.id),
    ]);
    await publishUploads(projectImages(next));
    return;
  }
  if (!row.projectId) throw new HttpError(404, "Prosjektet finnes ikke.");
  const current = await findProject(row.projectId);
  if (row.kind === "correction" && "changes" in data) {
    // One sent, or chosen, by a page loaded before timelines were steps
    // names the timeline by its old keys.
    const read = upgradeCorrection(data.changes, data.base, current);
    const proposed = read.changes;
    const keys = upgradeKeys<CorrectionKey>(
      input.keys ?? Object.keys(proposed),
    );
    const changes: CorrectionChanges = {};
    for (const key of keys)
      if (key in proposed) Object.assign(changes, { [key]: proposed[key] });
    // A drawing and its kind travel together.
    if (changes.geometry || changes.geometryType) {
      changes.geometry = proposed.geometry ?? current.geometry;
      changes.geometryType = proposed.geometryType ?? current.geometryType;
    }
    // So do the cover, the further photos and their credits.
    if (photoKeys.some((key) => key in changes)) {
      changes.image = proposed.image ?? current.image;
      changes.images = "images" in proposed ? proposed.images : current.images;
      for (const key of ["imageCredit", "imageDate", "imageSource"] as const)
        if (key in proposed) changes[key] = proposed[key];
    }
    if (!Object.keys(changes).length)
      throw new HttpError(400, "Velg minst én endring.");
    const next = applyChanges(current, changes, { credit });
    // Moved into or out of a programme, or a programme's sections changed:
    // every programme concerned changes with it, in one batch.
    await saveProject(
      projectSchema.parse(next) as Project,
      false,
      by,
      "partOf" in changes || "sections" in changes,
      [
        record(row, {
          data: {
            ...data,
            changes: proposed,
            base: read.base ?? {},
            applied: Object.keys(changes) as CorrectionKey[],
          },
        }),
        ...approved(current.id),
      ],
      current.updated,
    );
    await publishUploads(projectImages(next));
    return;
  }
  if (row.kind === "update" && "text" in data) {
    const date = serverNow().toISOString();
    const text = input.text ?? data.text;
    const updateId = crypto.randomUUID();
    await saveProject(
      projectSchema.parse({
        ...current,
        updates: [
          {
            id: updateId,
            title: input.title ?? tipTitle(text),
            body: text,
            date,
            sourceUrl: data.sourceUrl,
            images: data.image ? [{ src: data.image, credit }] : undefined,
          },
          ...current.updates,
        ],
      }) as Project,
      false,
      by,
      false,
      [record(row, { data: { ...data, updateId } }), ...approved(current.id, updateId)],
      current.updated,
    );
    if (data.image) await publishUploads([data.image]);
    return;
  }
  throw new HttpError(400, "Ugyldig forslag.");
}

/**
 * Keeps what an approval produced, which credits the member: the project
 * it made, or what it applied. Written in the project's batch.
 */
function record(row: Row, set: { projectId?: string; data?: Row["data"] }) {
  return getDb().update(suggestion).set(set).where(eq(suggestion.id, row.id));
}

/** The member's reviews they haven't seen; returns their ids. */
export async function markSeen(userId: string) {
  const rows = await getDb()
    .update(suggestion)
    .set({ seenAt: serverNow() })
    .where(
      and(
        eq(suggestion.userId, userId),
        isNotNull(suggestion.reviewedAt),
        isNull(suggestion.seenAt),
      ),
    )
    .returning({ id: suggestion.id });
  return new Set(rows.map((row) => row.id));
}

const author = aliasedTable(user, "author");
function select() {
  return getDb()
    .select({
      row: suggestion,
      author: sql<string>`coalesce(${author.username}, 'slettet_bruker')`,
      project: project.data,
    })
    .from(suggestion)
    .innerJoin(author, eq(author.id, suggestion.userId))
    .leftJoin(project, eq(project.id, suggestion.projectId));
}

function toView({
  row,
  author,
  project: current,
}: Awaited<ReturnType<ReturnType<typeof select>["all"]>>[number]): Suggestion {
  const base = {
    id: row.id,
    status: row.status,
    note: row.note,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
    reviewedAt: row.reviewedAt?.toISOString(),
    fresh: !!row.reviewedAt && !row.seenAt,
    author,
    projectId: row.projectId ?? undefined,
    ...(row.data.agentReview && { agentReview: row.data.agentReview }),
    ...(row.data.agentEdited && { agentEdited: row.data.agentEdited }),
    ...(row.status === "rejected" && row.reviewerId === agentUserId && { byAgent: true }),
  };
  const data = row.data;
  if (row.kind === "agent" && "raw" in data)
    return {
      ...base,
      author: agentName,
      kind: "agent",
      title: current?.title ?? rawTitle(data.raw),
      data,
      project: current ?? undefined,
      ...(row.status === "approved" && row.reviewerId === agentUserId && { selfPublished: true }),
    };
  if (row.kind === "project" && "project" in data)
    return {
      ...base,
      kind: "project",
      title: current?.title ?? data.project.title,
      data,
    };
  const title = current?.title ?? "Slettet prosjekt";
  if (row.kind === "correction" && "changes" in data) {
    // One sent by a page loaded before timelines were steps, or stored by
    // the code before them, reads with its timeline over the project's.
    const read = upgradeCorrection(
      data.changes,
      data.base,
      current ?? { timeline: blankProject.timeline },
    );
    return {
      ...base,
      kind: "correction",
      title,
      data: {
        ...data,
        changes: read.changes,
        base: read.base ?? {},
        ...(data.applied && { applied: upgradeKeys<CorrectionKey>(data.applied) }),
      },
      project: current ?? undefined,
    };
  }
  return {
    ...base,
    kind: "update",
    title,
    data: data as Extract<Suggestion, { kind: "update" }>["data"],
  };
}

/**
 * How moderators took the agent's suggestions in the last `days`: those
 * turned down or taken back with why, those approved, and how many wait.
 */
export async function agentFeedback(days: number) {
  const since = new Date(serverNow().getTime() - days * 86_400_000);
  const rows = await getDb()
    .select({
      status: suggestion.status,
      reason: suggestion.reason,
      reviewerId: suggestion.reviewerId,
      reviewedAt: suggestion.reviewedAt,
      createdAt: suggestion.createdAt,
      data: suggestion.data,
      title: sql<string | null>`json_extract(${project.data}, '$.title')`,
    })
    .from(suggestion)
    .leftJoin(project, eq(project.id, suggestion.projectId))
    .where(and(eq(suggestion.kind, "agent"), gte(suggestion.createdAt, since)))
    .orderBy(desc(suggestion.createdAt));
  const count = (test: (row: (typeof rows)[number]) => boolean) => rows.filter(test).length;
  return {
    days,
    waiting: count((row) => row.status === "pending"),
    /** Published at once, not yet looked over. */
    published: count((row) => row.status === "approved" && row.reviewerId === agentUserId),
    /** Approved by a moderator, or published and looked over. */
    approved: count((row) => row.status === "approved" && row.reviewerId !== agentUserId),
    /** Turned down, or published and taken back, and why. */
    turnedDown: rows
      .filter((row) => row.status === "rejected" && row.reviewerId !== agentUserId)
      .map((row) => ({
        title: row.title ?? ("raw" in row.data ? rawTitle(row.data.raw) : "Uten navn"),
        reason: row.reason,
        at: (row.reviewedAt ?? row.createdAt).toISOString().slice(0, 10),
      })),
  };
}

/** A new project's name in an agent's research. */
export function rawTitle(raw: string) {
  try {
    const { title } = JSON.parse(raw) as { title?: unknown };
    if (typeof title === "string" && title.trim()) return title.trim();
  } catch {}
  return "Uten navn";
}

export async function readSuggestions(
  userId: string,
  moderator: boolean,
): Promise<SuggestionLists> {
  const mine = await select()
    .where(eq(suggestion.userId, userId))
    .orderBy(desc(suggestion.createdAt))
    .limit(100);
  if (!moderator) return { mine: mine.map((row) => toView(row)) };
  const [queue, published, handled] = await Promise.all([
    select()
      .where(eq(suggestion.status, "pending"))
      .orderBy(desc(suggestion.createdAt))
      .limit(200),
    select()
      .where(selfPublished)
      .orderBy(desc(suggestion.reviewedAt))
      .limit(200),
    select()
      .where(and(ne(suggestion.status, "pending"), not(selfPublished)))
      .orderBy(desc(suggestion.reviewedAt))
      .limit(50),
  ]);
  return {
    mine: mine.map((row) => toView(row)),
    queue: queue.map((row) => toView(row)),
    published: published.map((row) => toView(row)),
    handled: handled.map((row) => toView(row)),
  };
}
