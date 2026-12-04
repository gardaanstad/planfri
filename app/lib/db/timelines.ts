import type { Client, InStatement } from "@libsql/client";
import { blankProject, type Project } from "../data";
import {
  type CheckId,
  checkFingerprint,
  legacyCheckFingerprint,
  timelineChecks,
} from "../project-checks";
import {
  hasLegacyKeys,
  type LegacyTimeline,
  legacyCorrectionKeys,
  legacyProjectKeys,
  upgradeCorrection,
  upgradeKeys,
  upgradeProject,
} from "../timeline";

/**
 * The migration to timelines of steps (see `lib/timeline.ts`), run in code
 * after the SQL migrations (`scripts/migrate.ts`), as SQL can't read the old
 * form. It works on the rows as stored, never as the app reads them, and
 * runs again any number of times:
 *
 * - Every project without a timeline gets one, read from its old fields
 *   (`timelineFromLegacy`), its status and Ferdig year read off it.
 * - Every suggestion's new project likewise; a correction's changes to the
 *   timeline and their base, read over its project's old fields, keeping
 *   the ids its steps get. What a correction applied names `timeline`.
 * - Ettersyn's silences of the checks that read the timeline, that still
 *   held for the project as it was, hold for it as it is: their
 *   fingerprints are worked out again (`legacyCheckFingerprint`).
 *
 * The old fields stay beside the timeline for a day after its first run:
 * the deploy that runs it migrates before it's built, while the old code
 * still serves, reading them. What the old code saves meanwhile it saves
 * through its own schema, which drops the timeline, so those rows read
 * from their old fields again (as the app reads any such row), until the
 * next run moves them too. Once a day has passed, runs drop the old fields
 * wherever a timeline stands beside them.
 *
 * Revisions stay as they were stored: a record of the past, read as steps.
 */
export const timelinesMigration = "timelines";

/** How long the old fields stay beside the new, from the first run. */
export const legacyGrace = 24 * 3_600_000;

type Row = Record<string, unknown>;

const parse = (text: unknown): Row => JSON.parse(String(text)) as Row;

const pick = (data: Row, keys: readonly string[]) =>
  Object.fromEntries(keys.filter((key) => key in data).map((key) => [key, data[key]]));

const omit = (data: Row, keys: readonly string[]) =>
  Object.fromEntries(Object.entries(data).filter(([key]) => !keys.includes(key)));

const hasTimeline = (data: Row) => Array.isArray(data.timeline);

export type TimelinesResult = {
  /** Projects given a timeline. */
  projects: number;
  /** Suggestions read into the new form. */
  suggestions: number;
  /** Silences moved to the new form's fingerprints. */
  silences: number;
  /** Rows whose old fields, beside a timeline, were dropped. */
  tidied: number;
};

export async function migrateTimelines(
  client: Client,
  now = Date.now(),
): Promise<TimelinesResult> {
  const result: TimelinesResult = { projects: 0, suggestions: 0, silences: 0, tidied: 0 };
  const [marker] = (
    await client.execute({
      sql: "select ran_at from data_migration where name = ?",
      args: [timelinesMigration],
    })
  ).rows;
  const keepLegacy = !marker || now - Number(marker.ran_at) < legacyGrace;
  const statements: InStatement[] = [];

  // Projects, as stored; the old form of those moved now, for their
  // suggestions and silences.
  const rows = (await client.execute("select id, data from project")).rows.map(
    (row) => ({ id: String(row.id), data: parse(row.data) }),
  );
  const moved = new Map<string, { legacy: Row; project: Project }>();
  const projects = new Map<string, Project>();
  const stored = new Map(rows.map(({ id, data }) => [id, data]));
  for (const { id, data } of rows) {
    if (hasTimeline(data)) {
      projects.set(id, upgradeProject(data) as unknown as Project);
      if (!keepLegacy && hasLegacyKeys(data)) {
        statements.push({
          sql: "update project set data = ? where id = ?",
          args: [JSON.stringify(omit(data, legacyProjectKeys)), id],
        });
        result.tidied++;
      }
      continue;
    }
    const project = upgradeProject(data) as unknown as Project;
    projects.set(id, project);
    moved.set(id, { legacy: data, project });
    statements.push({
      sql: "update project set data = ? where id = ?",
      args: [
        JSON.stringify(
          keepLegacy ? { ...project, ...pick(data, legacyProjectKeys) } : project,
        ),
        id,
      ],
    });
    result.projects++;
  }

  // Silences that held for a project as the old code read it hold for its
  // timeline: one moved now, or one whose old fields stay beside its
  // timeline, which the old code may have silenced while the deploy went
  // out.
  const silences = (
    await client.execute('select project_id, "check", fingerprint from check_silence')
  ).rows;
  for (const silence of silences) {
    const id = String(silence.project_id);
    const check = String(silence.check) as CheckId;
    const row = stored.get(id);
    const legacy =
      moved.get(id)?.legacy ?? (row && hasLegacyKeys(row) ? row : undefined);
    const project = projects.get(id);
    if (!legacy || !project || !timelineChecks.includes(check)) continue;
    if (silence.fingerprint !== legacyCheckFingerprint(legacy, check)) continue;
    statements.push({
      sql: 'update check_silence set fingerprint = ? where project_id = ? and "check" = ?',
      args: [checkFingerprint(project, check), id, check],
    });
    result.silences++;
  }

  // Suggestions: a new project, a correction's changes and base, what
  // an approval applied.
  const suggestions = (
    await client.execute("select id, project_id, data from suggestion")
  ).rows;
  for (const row of suggestions) {
    const data = parse(row.data);
    const next: Row = { ...data };
    let changed = false;
    let tidied = false;
    const proposal = data.project as Row | undefined;
    if (proposal && typeof proposal === "object") {
      if (!hasTimeline(proposal)) {
        const project = upgradeProject(proposal);
        next.project = keepLegacy
          ? { ...project, ...pick(proposal, legacyProjectKeys) }
          : project;
        changed = true;
      } else if (!keepLegacy && hasLegacyKeys(proposal)) {
        next.project = omit(proposal, legacyProjectKeys);
        tidied = true;
      }
    }
    const changes = data.changes as Row | undefined;
    const base = data.base as Row | undefined;
    if (changes && typeof changes === "object") {
      const legacyKeys = legacyCorrectionKeys.some((key) => key in changes);
      if (legacyKeys && !("timeline" in changes)) {
        const projectId = row.project_id ? String(row.project_id) : "";
        const current = projects.get(projectId) ?? {
          ...blankProject,
          timeline: blankProject.timeline,
        };
        // Read over the project's old fields where they're still at hand:
        // moved now, or kept beside its timeline for the day after.
        const kept = stored.get(projectId);
        const legacy = (moved.get(projectId)?.legacy ??
          (kept && hasLegacyKeys(kept) ? kept : undefined)) as
          | LegacyTimeline
          | undefined;
        const read = upgradeCorrection(changes, base, current, legacy);
        next.changes = keepLegacy
          ? { ...read.changes, ...pick(changes, legacyCorrectionKeys) }
          : read.changes;
        if (base)
          next.base = keepLegacy
            ? { ...read.base, ...pick(base, legacyCorrectionKeys) }
            : read.base;
        changed = true;
      } else if (!keepLegacy && legacyKeys) {
        next.changes = omit(changes, legacyCorrectionKeys);
        if (base) next.base = omit(base, legacyCorrectionKeys);
        tidied = true;
      }
    }
    if (Array.isArray(data.applied)) {
      const applied = upgradeKeys(data.applied as string[]);
      if (applied.join() !== data.applied.join()) {
        next.applied = applied;
        changed = true;
      }
    }
    if (!changed && !tidied) continue;
    statements.push({
      sql: "update suggestion set data = ? where id = ?",
      args: [JSON.stringify(next), String(row.id)],
    });
    if (changed) result.suggestions++;
    else result.tidied++;
  }

  // Two deploys may run it at once: the first to record it wins.
  if (!marker)
    statements.push({
      sql: "insert into data_migration (name, ran_at) values (?, ?) on conflict (name) do nothing",
      args: [timelinesMigration, now],
    });
  if (statements.length) await client.batch(statements, "write");
  return result;
}
