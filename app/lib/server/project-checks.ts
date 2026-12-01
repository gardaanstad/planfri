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

async function readSilences() {
  const rows = await getDb().select().from(checkSilence);
  const silences: Record<string, CheckSilence[]> = {};
  for (const row of rows)
    (silences[row.projectId] ??= []).push({
      check: row.check as CheckId,
      fingerprint: row.fingerprint,
      until: row.until?.getTime(),
    });
  return silences;
}

/** The queue over `projects`, as the server reads it now. */
export async function checkRows(projects: Project[]) {
  return checkQueue(projects, serverNow().getTime(), await readSilences());
}

/** Every project with issues no moderator has silenced. */
export async function readCheckQueue(): Promise<CheckQueueRow[]> {
  const projects = await getDb()
    .select({ data: project.data, slug: project.slug })
    .from(project);
  const slugs = new Map(projects.map((row) => [row.data.id, row.slug ?? undefined]));
  const rows = await checkRows(projects.map((row) => row.data));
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
      phaseDates: data.phaseDates,
      skippedPhases: data.skippedPhases,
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
}

/** Takes a "Ser riktig ut" back. */
export async function unsilenceCheck(projectId: string, check: CheckId) {
  await getDb()
    .delete(checkSilence)
    .where(
      and(eq(checkSilence.projectId, projectId), eq(checkSilence.check, check)),
    );
}
