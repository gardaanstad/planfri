import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { project, suggestion, user } from "../db/schema";
import { readAgentChange } from "../agent-project";
import { projectSchema } from "../community-rules";
import { blankProject, formatBudget, type Project } from "../data";
import { changedFields, fields, finalize, toDraft } from "../project-draft";
import { readRawInput } from "../raw-input";
import { formatResearch, projectResearch, type ResearchJson } from "../research-json";
import {
  agentUserId,
  type AgentDrawingInfo,
  type CorrectionChanges,
  type SuggestionData,
} from "../suggestions";
import { publishAgent } from "./agent-publish";
import { findProject } from "./community";
import { HttpError } from "./http";
import { serverNow } from "./clock";
import { projectSnapshot } from "./project-snapshot";
import { rawTitle } from "./suggestions";

/**
 * What waits in Forslag, for agents: they list it, read one, and work on
 * it as a moderator would but for approving. An agent's own suggestion it
 * may replace with better research (and, with a sure drawing, publish as
 * it could have at first); a member's new project it may fill in (a
 * drawing, facts with their pages), which still waits for a moderator; any
 * suggestion it may assess for the moderator, or turn down with why. What
 * an agent did shows in Forslag beside the suggestion.
 */

type Row = typeof suggestion.$inferSelect;

/** The keys of research that place it on the map, kept when a replacement names none. */
const placeKeys = ["drawing", "geometry", "shape", "point", "address"];

function parse(raw: string): ResearchJson {
  try {
    return JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as ResearchJson;
  } catch {
    return {};
  }
}

/** Whether what a suggestion holds is on the map yet. */
function drawnIn(row: Row): boolean {
  const data = row.data;
  if ("raw" in data) {
    const raw = parse(data.raw);
    return raw.geometry !== undefined || raw.point !== undefined;
  }
  if ("project" in data) return data.project.geometry.length > 0;
  return true;
}

function kindOf(row: Row) {
  return row.kind === "agent" ? (row.projectId ? "agent change" : "agent project") : row.kind;
}

async function pendingRows() {
  return getDb()
    .select({
      row: suggestion,
      author: sql<string>`coalesce(${user.username}, ${user.name})`,
      title: sql<string | null>`json_extract(${project.data}, '$.title')`,
    })
    .from(suggestion)
    .innerJoin(user, eq(user.id, suggestion.userId))
    .leftJoin(project, eq(project.id, suggestion.projectId))
    .where(eq(suggestion.status, "pending"))
    .orderBy(asc(suggestion.createdAt));
}

const titleOf = (row: Row, current: string | null) => {
  const data = row.data;
  if (current) return current;
  if ("raw" in data) return rawTitle(data.raw);
  if ("project" in data) return data.project.title;
  return "Slettet prosjekt";
};

/** Everything waiting, oldest first: a line's worth each. */
export async function agentQueue() {
  const rows = await pendingRows();
  return rows.map(({ row, author, title }) => ({
    id: row.id,
    kind: kindOf(row),
    title: titleOf(row, title),
    ...(row.projectId && { projectId: row.projectId }),
    author: row.userId === agentUserId ? "Agent" : author,
    createdAt: row.createdAt.toISOString().slice(0, 10),
    drawn: drawnIn(row),
    ...("drawing" in row.data && row.data.drawing && { grade: row.data.drawing.grade }),
    ...(row.data.agentReview && { reviewed: true }),
  }));
}

async function pending(id: string) {
  const [found] = (await pendingRows()).filter(({ row }) => row.id === id);
  if (!found) {
    const [any] = await getDb().select({ status: suggestion.status }).from(suggestion).where(eq(suggestion.id, id));
    throw any
      ? new HttpError(409, "Forslaget er allerede behandlet.")
      : new HttpError(404, "Forslaget finnes ikke.");
  }
  return found;
}

/** A correction's values as research shows them: budgets as written, the rest as stored. */
function correctionLines(changes: CorrectionChanges, before: Partial<Project>) {
  const show = (key: string, value: unknown) =>
    key === "budget" && typeof value === "number" ? formatBudget(value, true) : value;
  return Object.entries(changes)
    .filter(([key]) => key !== "center" && key !== "geometry")
    .map(
      ([key, value]) =>
        `  ${key}: ${JSON.stringify(show(key, before[key as keyof Project]))} → ${JSON.stringify(show(key, value))}`,
    );
}

/**
 * One suggestion waiting: a line saying what it is, and what it holds. An
 * agent's or a member's new project as research JSON, to correct in place
 * and send back (`suggestion` names it); a correction or a tip as text.
 */
export async function agentQueueItem(id: string) {
  const { row, author, title } = await pending(id);
  const data = row.data;
  const projects = (await projectSnapshot()).open();
  const by = row.userId === agentUserId ? "the agent" : `@${author}`;
  const drawn = drawnIn(row) ? "drawn: kept unless you give a drawing" : "not drawn: a `drawing` adds one";
  const notes = [
    row.note && `Note: ${row.note}`,
    "held" in data && data.held?.length ? `Not published, as: ${data.held.join("; ")}` : "",
    "drawing" in data && data.drawing ? `Drawing (${data.drawing.grade}): ${data.drawing.how}` : "",
    data.agentReview && `Assessed: ${data.agentReview.text}`,
  ].filter(Boolean);
  const head = (what: string) => [`${what}, sent ${row.createdAt.toISOString().slice(0, 10)} by ${by}`, ...notes].join("\n");
  if ("raw" in data) {
    const raw = Object.fromEntries(
      Object.entries(parse(data.raw)).filter(([key]) => !["geometry", "point", "shape"].includes(key)),
    );
    return {
      head: head(
        row.projectId
          ? `Changes to «${titleOf(row, title)}» (${row.projectId}), ${drawn}`
          : `A new project, ${drawn}`,
      ),
      research: formatResearch({
        planfri: 2,
        suggestion: row.id,
        ...(row.projectId && { project: row.projectId }),
        ...raw,
      }),
    };
  }
  if ("project" in data) {
    // Not on Planfri yet: its id names nothing there.
    const research = { ...projectResearch(data.project, projects), project: undefined };
    return {
      head: head(`A member's new project, ${drawn}`),
      research: formatResearch(JSON.parse(JSON.stringify({ planfri: 2, suggestion: row.id, ...research }))),
    };
  }
  if ("changes" in data) {
    const current = row.projectId ? await findProject(row.projectId).catch(() => null) : null;
    return {
      head: head(`A member's correction to «${titleOf(row, title)}» (${row.projectId})`),
      text: correctionLines(data.changes, current ?? data.base).join("\n"),
    };
  }
  return {
    head: head(`A member's tip about «${titleOf(row, title)}» (${row.projectId})`),
    text: `${data.text}\nSource: ${data.sourceUrl}${data.image ? `\nPhoto: ${data.image}` : ""}`,
  };
}

/**
 * Replaces what a suggestion holds with an agent's research: an agent's
 * own, wholly (its drawing kept when the research names none), and
 * published as when sent: a change to a project at once (its drawing with
 * `publish`, if sure), a new project with `publish` and a sure drawing, if
 * the site's checks agree;
 * a member's new project, filled in, to wait for a moderator. A member's
 * correction or tip isn't the agent's to change.
 */
export async function updateQueued(
  id: string,
  input: { raw: string; note?: string; drawing?: AgentDrawingInfo; publish?: boolean },
) {
  const { row } = await pending(id);
  const data = row.data;
  const db = getDb();
  const projects = (await projectSnapshot()).open();
  const now = serverNow();
  const marks = { agentReview: data.agentReview, agentEdited: data.agentEdited };
  if ("raw" in data) {
    const before = parse(data.raw);
    const next = parse(input.raw);
    delete next.suggestion;
    // A replacement that doesn't place it keeps where it was placed.
    const places = !placeKeys.some((key) => key in next);
    const kept = places
      ? Object.fromEntries(Object.entries(before).filter(([key]) => placeKeys.includes(key)))
      : {};
    const raw = JSON.stringify({ ...next, ...kept }, null, 2);
    const read = readRawInput(raw, blankProject, projects);
    if ("error" in read) throw new HttpError(400, read.error);
    if (row.projectId) {
      const change = readAgentChange(raw, await findProject(row.projectId), projects);
      if ("error" in change) throw new HttpError(400, change.error);
      if (!change.ids.length) throw new HttpError(422, "Planfri har alt dette forslaget sier.");
    }
    // Unchanged is still sent to be published: one held before (for a check
    // since changed, such as a limit) may pass now.
    if (raw === data.raw && input.note === undefined && !input.publish)
      throw new HttpError(422, "Forslaget er det samme som før.");
    const drawing = input.drawing ?? (places ? data.drawing : undefined);
    const stored: SuggestionData = { raw, ...(drawing && { drawing }), ...marks };
    await db
      .update(suggestion)
      .set({ data: stored, ...(input.note !== undefined && { note: input.note }) })
      .where(and(eq(suggestion.id, id), eq(suggestion.status, "pending")));
    // An agent's change to a project goes up at once if it may, as when sent.
    if (!input.publish && !row.projectId) return { id, projectId: undefined, published: false };
    const publication = await publishAgent({
      id,
      raw,
      projectId: row.projectId ?? undefined,
      drawing,
      publish: input.publish ?? false,
    });
    if (publication.published) {
      if (publication.waiting)
        await db.insert(suggestion).values({
          id: crypto.randomUUID(),
          kind: "agent",
          userId: agentUserId,
          projectId: publication.projectId,
          note: input.note ?? row.note,
          data: { raw: publication.waiting.raw, ...(drawing && { drawing }), held: publication.waiting.held },
          createdAt: now,
        });
      return {
        id,
        projectId: publication.projectId,
        published: true,
        url: publication.url,
        ...(publication.waiting && { held: publication.waiting.held }),
      };
    }
    await db.update(suggestion).set({ data: { ...stored, held: publication.held } }).where(eq(suggestion.id, id));
    return { id, projectId: row.projectId ?? undefined, published: false, held: publication.held };
  }
  if ("project" in data) {
    const draft = toDraft(data.project);
    const read = readRawInput(input.raw, draft, projects);
    if ("error" in read) throw new HttpError(400, read.error);
    const ids = changedFields({ ...draft, ...read.patch }, data.project);
    if (!ids.length) throw new HttpError(422, "Forslaget har alt dette.");
    const next = finalize({ ...draft, ...read.patch, id: data.project.id });
    const parsed = projectSchema.safeParse(next);
    if (!parsed.success)
      throw new HttpError(400, `Prosjektet kan ikke lagres slik: ${parsed.error.issues[0]?.message ?? "ugyldig"}`);
    const changed = ids.map((field) => fields[field].label.toLowerCase());
    await db
      .update(suggestion)
      .set({
        data: {
          project: { ...next, center: read.patch.center ?? next.center },
          agentReview: data.agentReview,
          agentEdited: {
            at: now.toISOString(),
            // Added to what it filled in before.
            fields: [...new Set([...(data.agentEdited?.fields ?? []), ...changed])],
            ...((input.drawing?.how ?? data.agentEdited?.how) && {
              how: input.drawing?.how ?? data.agentEdited?.how,
            }),
          },
        },
      })
      .where(and(eq(suggestion.id, id), eq(suggestion.status, "pending")));
    return {
      id,
      published: false,
      changes: changed,
      ...(input.publish && { held: ["Et medlems forslag godkjennes av en moderator"] }),
    };
  }
  throw new HttpError(
    400,
    "Et medlems rettelse eller tips endrer ikke agenten; vurder det (review), avvis det, eller send et eget forslag til prosjektet.",
  );
}

/** An agent's assessment of a suggestion, for the moderator: replaces one it gave before. */
export async function reviewQueued(id: string, text: string) {
  const { row } = await pending(id);
  await getDb()
    .update(suggestion)
    .set({ data: { ...row.data, agentReview: { text, at: serverNow().toISOString() } } })
    .where(and(eq(suggestion.id, id), eq(suggestion.status, "pending")));
}

/** Turned down by the agent, with why; the member sees it as a moderator's. */
export async function rejectQueued(id: string, reason: string) {
  const [row] = await getDb()
    .update(suggestion)
    .set({ status: "rejected", reason, reviewerId: agentUserId, reviewedAt: serverNow() })
    .where(and(eq(suggestion.id, id), eq(suggestion.status, "pending")))
    .returning({ id: suggestion.id });
  if (!row) await pending(id);
}
