import "server-only";
import { and, asc, desc, eq, ne, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { project, projectRevision, suggestion, user } from "../db/schema";
import type { Project, Recorded } from "../data";
import { type RevisionFigures, summarizeRecorded } from "../drift";
import type { ProjectHistory, Revision, RevisionKind } from "../history";
import { HttpError } from "./http";
import { serverNow } from "./clock";

/** Who made a change, and the approved suggestion it came from, if any. */
export type Actor = { userId: string | null; suggestionId?: string };

type Db = ReturnType<typeof getDb>;

/**
 * The statement that records a project's state, to run in the same batch
 * as the change itself.
 */
export function revisionInsert(
  db: Db,
  kind: RevisionKind,
  data: Project,
  by: Actor,
  { at = serverNow() }: { at?: Date } = {},
) {
  return db.insert(projectRevision).values({
    id: crypto.randomUUID(),
    projectId: data.id,
    kind,
    data: stored(data),
    createdAt: at,
    userId: by.userId,
    suggestionId: by.suggestionId ?? null,
  });
}

/** The project as stored: what reading lays over it left off. */
function stored(data: Project): Project {
  const rest: Project = { ...data };
  delete rest.contributors;
  delete rest.recorded;
  delete rest.looked;
  delete rest.slug;
  return {
    ...rest,
    updates: rest.updates.map((update) => {
      const plain = { ...update };
      delete plain.via;
      return plain;
    }),
  };
}


/** A project's revisions' budget and year, oldest first; deletions left out. */
async function revisionFigures(projectId: string): Promise<RevisionFigures[]> {
  const rows = await getDb()
    .select({
      at: projectRevision.createdAt,
      budget: sql<
        number | null
      >`json_extract(${projectRevision.data}, '$.budget')`,
      year: sql<string | null>`json_extract(${projectRevision.data}, '$.year')`,
      via: sql<
        string | null
      >`(select u.username from suggestion s join user u on u.id = s.user_id where s.id = "project_revision"."suggestion_id")`,
    })
    .from(projectRevision)
    .where(
      and(
        eq(projectRevision.projectId, projectId),
        ne(projectRevision.kind, "delete"),
      ),
    )
    .orderBy(asc(projectRevision.createdAt), asc(projectRevision.id));
  return rows.map((row) => ({ ...row, at: row.at.toISOString() }));
}

/**
 * The project's recorded budgets and years once `next` is recorded at
 * `at` by `by`: worked out as a revision is written, and stored on the
 * project with it, so the community read never scans the revisions. Reads
 * the one project's revisions, at write time only.
 */
export async function recordedAfter(next: Project, at: Date, by: Actor) {
  const [figures, via] = await Promise.all([
    revisionFigures(next.id),
    by.suggestionId
      ? getDb()
          .select({ username: user.username })
          .from(suggestion)
          .innerJoin(user, eq(user.id, suggestion.userId))
          .where(eq(suggestion.id, by.suggestionId))
          .then(([row]) => row?.username ?? null)
      : null,
  ]);
  return summarizeRecorded([
    ...figures,
    { at: at.toISOString(), budget: next.budget, year: next.year, via },
  ]);
}

/** Lays the stored recorded figures over a project as it's read. */
export function withRecorded(data: Project, recorded: Recorded | null) {
  return recorded ? { ...data, recorded } : data;
}

const historyLimit = 200;

/**
 * A project's history, newest first: each revision with who made it, and
 * for one from a suggestion, the member it credits. Public: moderators read
 * as the editors, members by their username.
 */
export async function readHistory(
  projectId: string,
  moderator: boolean,
): Promise<ProjectHistory> {
  const db = getDb();
  // A deleted project's revisions stay, as a trail, but nothing shows them.
  const [current] = await db
    .select({ id: project.id })
    .from(project)
    .where(eq(project.id, projectId));
  if (!current) throw new HttpError(404, "Prosjektet finnes ikke.");
  const rows = await db
    .select({
      id: projectRevision.id,
      kind: projectRevision.kind,
      data: projectRevision.data,
      createdAt: projectRevision.createdAt,
      suggestionId: projectRevision.suggestionId,
      via: sql<
        string | null
      >`(select u.username from user u where u.id = "suggestion"."user_id")`,
      suggestionKind: suggestion.kind,
      moderator: user.username,
    })
    .from(projectRevision)
    .leftJoin(suggestion, eq(suggestion.id, projectRevision.suggestionId))
    .leftJoin(user, eq(user.id, projectRevision.userId))
    .where(eq(projectRevision.projectId, projectId))
    .orderBy(desc(projectRevision.createdAt), desc(projectRevision.id))
    .limit(historyLimit);
  const revisions: Revision[] = rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    data: row.data,
    at: row.createdAt.toISOString(),
    ...(row.suggestionId && {
      suggestion: {
        kind: row.suggestionKind ?? "correction",
        via: row.via ?? undefined,
      },
    }),
    // Who on the editors made it, for the other moderators only.
    ...(moderator && row.moderator && { by: row.moderator }),
  }));
  return {
    projectId,
    revisions,
    more: rows.length === historyLimit,
  };
}
