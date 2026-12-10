import {
  centroid,
  isPost,
  ownPhotos,
  photoCredit,
  projectPhotos,
  type Project,
  withEvents,
  withPhotos,
} from "./data";
import { withTimeline } from "./timeline";

export type SuggestionKind = "project" | "correction" | "update" | "agent";
export type SuggestionStatus = "pending" | "approved" | "rejected";

/** Project fields a correction may change. */
export const correctionKeys = [
  "title",
  "description",
  "descriptionSource",
  "timeline",
  "nowAt",
  "updates",
  "categories",
  "city",
  "district",
  "developer",
  "budget",
  "budgetSource",
  "developerSource",
  "plans",
  "plansSource",
  "partOf",
  "related",
  "sections",
  "budgetEstimates",
  "yearEstimates",
  "website",
  "geometry",
  "geometryType",
  "center",
  "image",
  "images",
  "imageCredit",
  "imageDate",
  "imageSource",
] as const;
/** The cover's credit, kept apart from the other photos'. */
const coverCreditKeys = ["imageCredit", "imageDate", "imageSource"] as const;
/** The keys that carry the project's own photos, which travel together. */
export const photoKeys = ["image", "images", ...coverCreditKeys] as const;
export type CorrectionKey = (typeof correctionKeys)[number];
/**
 * An empty website or description source means the link is removed, a
 * budget of 0 that the budget is, an empty `partOf` that it's no longer
 * part of a programme, and an empty list of earlier estimates that they
 * are. `updates` carries the timeline's events
 * alone; a correction never touches a post.
 */
export type CorrectionChanges = Partial<Pick<Project, CorrectionKey>>;

type CorrectionData = {
  changes: CorrectionChanges;
  base: CorrectionChanges;
  /** The fields a moderator applied. */
  applied?: CorrectionKey[];
};
type TipData = {
  text: string;
  sourceUrl: string;
  image?: string;
  /** The update an approved tip became; credits it. */
  updateId?: string;
};
/**
 * An agent's research, as the research skill writes it (see `readRawInput`):
 * a new project, or with `projectId` changes to one. It has no drawing; the
 * moderator opens it in the editor, draws it and saves.
 */
type AgentData = { raw: string };
export type SuggestionData =
  | { project: Project }
  | CorrectionData
  | TipData
  | AgentData;

type SuggestionBase = {
  id: string;
  status: SuggestionStatus;
  note: string;
  reason: string;
  createdAt: string;
  reviewedAt?: string;
  author: string;
  /** The existing project, or the published one once a new project is approved. */
  projectId?: string;
  title: string;
  /** Reviewed since the member last opened their suggestions. */
  fresh?: boolean;
};
export type Suggestion = SuggestionBase &
  (
    | { kind: "project"; data: { project: Project } }
    | {
        kind: "correction";
        data: CorrectionData;
        /** The project as it is now. */
        project?: Project;
      }
    | { kind: "update"; data: TipData }
    | {
        kind: "agent";
        data: AgentData;
        /** A change's project as it is now. */
        project?: Project;
      }
  );
export type SuggestionLists = {
  mine: Suggestion[];
  /** Moderators only. */
  queue?: Suggestion[];
  handled?: Suggestion[];
};

export const kindLabels: Record<SuggestionKind, string> = {
  project: "Nytt prosjekt",
  correction: "Rettelse",
  update: "Tips",
  agent: "Fra agent",
};
/** Agents' suggestions are the agent account's; it never signs in. */
export const agentUserId = "agent";
export const agentName = "Agent";
export const statusLabels: Record<SuggestionStatus, string> = {
  pending: "Venter",
  approved: "Godkjent",
  rejected: "Avvist",
};

/** A tip's update headline: its first sentence or line, shortened. */
export function tipTitle(text: string) {
  const first = text.trim().split(/(?<=[.!?])\s|\n/)[0].trim();
  return first.length > 80 ? `${first.slice(0, 79).trimEnd()}…` : first;
}

/** A project's value for a correction key, as a correction carries it. */
export function correctionValue(project: Project, key: CorrectionKey) {
  return key === "updates"
    ? project.updates.filter((update) => !isPost(update))
    : project[key];
}

/**
 * Lays changes over a project the way a moderator's edit would save. With
 * `trusted`, a moderator's own, photos are credited as the changes have it;
 * otherwise, a member's, photos the project has keep what it knows of them
 * and new ones keep the member's credit, named `credit` when it names no one.
 */
export function applyChanges(
  current: Project,
  changes: CorrectionChanges,
  { credit, trusted = false }: { credit?: string; trusted?: boolean } = {},
): Project {
  const next = { ...current, ...changes };
  if (photoKeys.some((key) => key in changes)) {
    // A new cover sent without a credit doesn't take the old cover's.
    const stale =
      next.image !== current.image &&
      !coverCreditKeys.some((key) => key in changes);
    const proposed = ownPhotos(
      stale
        ? { ...next, imageCredit: undefined, imageDate: undefined, imageSource: undefined }
        : next,
    );
    const known = new Map(projectPhotos(current).map((photo) => [photo.src, photo]));
    Object.assign(
      next,
      withPhotos(
        current,
        proposed.map((photo) => {
          if (trusted) return photo;
          const was = known.get(photo.src);
          if (was) return { ...was, alt: was.alt ?? current.title };
          const named = photo.credit?.trim() || credit;
          return {
            src: photo.src,
            alt: current.title,
            ...photoCredit({ ...photo, credit: named }),
          };
        }),
      ),
    );
  }
  if ("website" in changes) next.website = changes.website || undefined;
  if ("budget" in changes) next.budget = changes.budget || undefined;
  for (const key of ["budgetSource", "developerSource", "plansSource"] as const)
    if (key in changes) next[key] = changes[key] || undefined;
  if ("plans" in changes) next.plans = changes.plans?.length ? changes.plans : undefined;
  // None left travels as an empty list.
  if ("budgetEstimates" in changes && !changes.budgetEstimates?.length)
    next.budgetEstimates = undefined;
  if ("yearEstimates" in changes && !changes.yearEstimates?.length)
    next.yearEstimates = undefined;
  if ("descriptionSource" in changes)
    next.descriptionSource = changes.descriptionSource || undefined;
  if ("nowAt" in changes) next.nowAt = changes.nowAt || undefined;
  if ("partOf" in changes) next.partOf = changes.partOf || undefined;
  if ("related" in changes)
    next.related = changes.related?.length ? changes.related : undefined;
  if ("updates" in changes)
    next.updates = withEvents(current, changes.updates ?? []);
  if (changes.city !== undefined || changes.district !== undefined)
    next.district = next.district.trim() || next.city;
  if (changes.geometry) next.center = centroid(changes.geometry);
  // Where it stands follows its timeline.
  return withTimeline(next);
}

// The schemas live apart, so the client gets these rules without zod.
export type {
  SuggestionInput,
  SuggestionMutation,
} from "./suggestion-schemas";
