import type { Project } from "./data";
import { agentName, type SuggestionKind } from "./suggestions";

/**
 * What a revision recorded: the state a project was in when history began
 * (`baseline`), was created, edited, or deleted. A deleted project's
 * revisions stay in the table as a trail; nothing reads them.
 */
export type RevisionKind = "baseline" | "create" | "edit" | "delete";

export type Revision = {
  id: string;
  kind: RevisionKind;
  /** The project as stored after the change; for a deletion, as deleted. */
  data: Project;
  at: string;
  /** From an approved suggestion: its kind and the member it credits. */
  suggestion?: { kind: SuggestionKind; via?: string };
  /** The moderator who made it; shown to moderators only. */
  by?: string;
};

export type ProjectHistory = {
  projectId: string;
  /** Newest first. */
  revisions: Revision[];
  /** Older revisions are left out. */
  more: boolean;
};

/** Who a change is credited to, as the history reads it. */
export function revisionAuthor(revision: Revision) {
  if (revision.kind === "baseline") return undefined;
  if (revision.suggestion?.kind === "agent") return { name: agentName };
  if (revision.suggestion) {
    const via = revision.suggestion.via;
    return via ? { username: via } : { name: "slettet bruker" };
  }
  return { name: "Redaksjonen" };
}

const kindLabels: Record<RevisionKind, string> = {
  baseline: "Historikken begynner",
  create: "Opprettet",
  edit: "Endret",
  delete: "Slettet",
};

/** What happened, as a revision's heading says it. */
export function revisionLabel(revision: Revision) {
  if (revision.suggestion?.kind === "project") return "Opprettet fra forslag";
  // Published by an agent without review.
  if (revision.suggestion?.kind === "agent")
    return revision.kind === "create" ? "Lagt til av agent" : "Tegnet av agent";
  if (revision.suggestion?.kind === "correction") return "Rettelse";
  if (revision.suggestion?.kind === "update") return "Tips publisert";
  return kindLabels[revision.kind];
}
