import "server-only";
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { suggestion, user } from "../db/schema";
import type { Project } from "../data";

/** The approved suggestions credits come from, their members' usernames. */
export function creditRows() {
  return getDb()
    .select({
      kind: suggestion.kind,
      projectId: suggestion.projectId,
      updateId: sql<string | null>`json_extract(${suggestion.data}, '$.updateId')`,
      username: user.username,
    })
    .from(suggestion)
    .innerJoin(user, eq(user.id, suggestion.userId))
    .where(
      and(
        eq(suggestion.status, "approved"),
        isNotNull(suggestion.projectId),
        isNotNull(user.username),
      ),
    )
    .orderBy(asc(suggestion.reviewedAt));
}

export type Credits = {
  projects: Map<string, string[]>;
  updates: Map<string, string>;
};

/** Credits by project and by update, from `creditRows`. */
export function creditsFrom(
  rows: Awaited<ReturnType<typeof creditRows>>,
): Credits {
  const projects = new Map<string, string[]>();
  const updates = new Map<string, string>();
  for (const { kind, projectId, updateId, username } of rows) {
    if (!projectId || !username) continue;
    if (kind === "update") {
      if (updateId) updates.set(updateId, username);
      continue;
    }
    const names = projects.get(projectId) ?? [];
    if (!names.includes(username)) projects.set(projectId, [...names, username]);
  }
  return { projects, updates };
}

/**
 * Usernames of members whose approved suggestions shaped each project, and
 * of those whose tips became updates. Deleted or renamed accounts follow.
 */
export async function readCredits() {
  return creditsFrom(await creditRows());
}

/** Lays credits over projects as they are read; never stored with them. */
export function credit(
  data: Project,
  credits: Credits,
): Project {
  const contributors = credits.projects.get(data.id);
  const tipped = data.updates.some((update) => credits.updates.has(update.id));
  if (!contributors && !tipped) return data;
  return {
    ...data,
    contributors,
    updates: tipped
      ? data.updates.map((update) => {
          const via = credits.updates.get(update.id);
          return via ? { ...update, via } : update;
        })
      : data.updates,
  };
}
