import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { checkSilence, project } from "../db/schema";
import type { Project } from "../data";
import {
  type CheckId,
  type CheckQueueRow,
  type CheckSilence,
  checkQueue,
  silenceFor,
} from "../project-checks";
import { HttpError } from "./http";
import { serverNow } from "./clock";
import { projectSnapshot, projectsWritten } from "./project-snapshot";

export type Silences = Record<string, CheckSilence[]>;

export const silencesQuery = () => getDb().select().from(checkSilence);

/** Moderators' "Ser riktig ut", by project, from `silencesQuery`'s rows. */
export function silencesFrom(rows: Awaited<ReturnType<typeof silencesQuery>>) {
  const silences: Silences = {};
  for (const row of rows)
    (silences[row.projectId] ??= []).push({
      check: row.check as CheckId,
      fingerprint: row.fingerprint,
      until: row.until?.getTime(),
    });
  return silences;
}

/** Moderators' "Ser riktig ut", by project. */
export async function readSilences() {
  return silencesFrom(await silencesQuery());
}

/** The queue over `projects`, as the server reads it now. */
export function checkRows(
  projects: Project[],
  silences: Silences,
) {
  return checkQueue(projects, serverNow().getTime(), silences);
}

/** Every project with issues no moderator has silenced. */
export async function readCheckQueue(): Promise<CheckQueueRow[]> {
  const [snapshot, silences] = await Promise.all([
    projectSnapshot(),
    readSilences(),
  ]);
  const projects = snapshot.rows;
  const slugs = new Map(projects.map((row) => [row.data.id, row.slug ?? undefined]));
  const rows = checkRows(
    projects.map((row) => row.data),
    silences,
  );
  return rows.map(({ project: data, ...row }) => ({
    ...row,
    project: {
      id: data.id,
      slug: slugs.get(data.id),
      title: data.title,
      district: data.district,
      city: data.city,
      status: data.status,
      shelved: data.shelved,
      year: data.year,
      timeline: data.timeline,
      updated: data.updated,
    },
  }));
}

/** "Ser riktig ut": silences one issue of one project, as it is now. */
export async function silenceCheck(
  userId: string,
  projectId: string,
  check: CheckId,
) {
  const db = getDb();
  const [row] = await db
    .select({ data: project.data })
    .from(project)
    .where(eq(project.id, projectId));
  if (!row) throw new HttpError(404, "Prosjektet finnes ikke.");
  const now = serverNow();
  const silence = silenceFor(row.data, check, now.getTime());
  const values = {
    fingerprint: silence.fingerprint,
    until: silence.until === undefined ? null : new Date(silence.until),
    userId,
    createdAt: now,
  };
  await db
    .insert(checkSilence)
    .values({ projectId, check, ...values })
    .onConflictDoUpdate({
      target: [checkSilence.projectId, checkSilence.check],
      set: values,
    });
  projectsWritten();
}

/** Takes a "Ser riktig ut" back. */
export async function unsilenceCheck(projectId: string, check: CheckId) {
  await getDb()
    .delete(checkSilence)
    .where(
      and(eq(checkSilence.projectId, projectId), eq(checkSilence.check, check)),
    );
  projectsWritten();
}
