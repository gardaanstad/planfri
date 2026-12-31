/**
 * An agent's research (the research skill's JSON) read as a project, the
 * way the editor reads a paste: a new project as it would save, or a change
 * as what it changes of a project as it is now. Forslag shows and approves
 * them with these, and the server publishes them with these (see
 * `server/agent-publish.ts`), so both read it the same way.
 */
import { blankProject, type ListProject, type Project } from "./data";
import { alongRedrawn } from "./line-redrawn";
import { withRecord } from "./list-project";
import {
  changedFields,
  changesToSave,
  type FieldId,
  finalize,
  invalidFields,
  toDraft,
} from "./project-draft";
import { readRawInput } from "./raw-input";
import { applyChanges } from "./suggestions";

/** A project as the explorer reads it: the list's form over its record. */
export function asListed(record: Project, projects: ListProject[]) {
  const listed = projects.find((item) => item.id === record.id);
  return listed ? withRecord(listed, record) : record;
}

/**
 * An agent's change to a project, read as the editor reads it: what it
 * would change of the project as it is now, as the editor would save it.
 */
export type AgentChange = {
  before: Project;
  draft: Project;
  ids: FieldId[];
  /** Fields the editor wouldn't save as they are. */
  invalid: FieldId[];
  warnings: string[];
};

export function readAgentChange(
  raw: string,
  record: Project,
  projects: ListProject[],
): AgentChange | { error: string } {
  const before = asListed(record, projects);
  const start = toDraft(before);
  const read = readRawInput(raw, start, projects);
  if ("error" in read) return read;
  const draft = { ...start, ...read.patch };
  const ids = changedFields(draft, before);
  return {
    before,
    draft,
    ids,
    invalid: invalidFields(draft).filter((id) => ids.includes(id)),
    warnings: read.warnings,
  };
}

/**
 * The project with an agent's change applied, but for the fields left out.
 * A line drawn anew takes the sections cut across it along, as in the
 * editor, unless the change places them itself.
 */
export function appliedAgentChange(change: AgentChange, included: FieldId[]) {
  const changes = changesToSave(change.draft, included);
  const project = applyChanges(change.before, changes, { trusted: true });
  return {
    project:
      "geometry" in changes && !("crossSections" in changes) && project.crossSections
        ? { ...project, ...alongRedrawn({ ...project, geometry: change.before.geometry }, project.geometry) }
        : project,
    changes,
    membership: "partOf" in changes || "sections" in changes,
  };
}

/**
 * An agent's new project with its drawing (a dot on its address, or a line
 * or area the research script drew), saved as it reads: approved in
 * Forslag, or published by the server, without drawing it in the editor.
 * None without a drawing.
 */
export type AgentProject = {
  project: Project;
  /** Fields the editor wouldn't save as they are. */
  invalid: FieldId[];
  warnings: string[];
  address?: string;
};

export function readAgentProject(
  raw: string,
  projects: ListProject[],
  /** The new project's id; a fresh one by default. */
  id = `prosjekt-${crypto.randomUUID().slice(0, 8)}`,
  now = new Date(),
): AgentProject | null {
  const read = readRawInput(raw, blankProject, projects);
  // A programme has none: its sections are drawn.
  if ("error" in read || (!read.filled.includes("geometry") && !read.patch.programme)) return null;
  const draft = { ...blankProject, ...read.patch } as Project;
  const project = finalize(draft);
  return {
    project: {
      ...project,
      id,
      center: read.patch.center ?? project.center,
      updated: now.toISOString(),
    },
    invalid: invalidFields(draft),
    warnings: read.warnings,
    address: read.address,
  };
}

/** The projects on Planfri an agent's research says it's another than, though they lie together. */
export function distinctOf(raw: string): string[] {
  try {
    const { distinct } = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as { distinct?: unknown };
    return Array.isArray(distinct) ? distinct.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** The keys of an agent's research that place it on the map. */
const drawingKeys = ["drawing", "geometry", "shape", "point", "address"];

/**
 * An agent's change split in two: its drawing alone, for a moderator when
 * it may not be published at once, and the rest, published. No rest when it
 * changes only the drawing.
 */
export function splitDrawing(raw: string): { drawing: string; rest?: string } {
  let research: Record<string, unknown>;
  try {
    research = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
  } catch {
    return { drawing: raw };
  }
  const entries = Object.entries(research);
  const kept = (drawn: boolean) =>
    Object.fromEntries(
      entries.filter(([key]) => key === "planfri" || drawingKeys.includes(key) === drawn),
    );
  const rest = kept(false);
  return {
    drawing: JSON.stringify(kept(true), null, 2),
    ...(Object.keys(rest).some((key) => key !== "planfri" && key !== "project") && {
      rest: JSON.stringify(rest, null, 2),
    }),
  };
}
