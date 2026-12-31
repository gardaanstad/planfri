import { cleanDrawing, withSections } from "./map-drawing/model";
import { sentencesOf } from "./sentences";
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
import type { FieldId } from "./project-draft";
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
  "crossSections",
  "mapDrawing",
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
 * How an agent's drawing was made and how far it can be trusted, as the
 * research script graded it (see `app/lib/agent-drawing.ts`).
 */
export type AgentDrawingInfo = {
  /** `sure` may be published without review; `likely` waits; `rough` is a sketch. */
  grade: "sure" | "likely" | "rough";
  /** How it was drawn, in a line: "Fra OpenStreetMap: Follobanen (jernbane), 23 km". */
  how: string;
  /** What kept it from sure. */
  issues: string[];
  /** The OpenStreetMap elements it's made of: `w123`, `r456`. */
  osm?: string[];
};
/**
 * An agent's research, as the research skill writes it (see `readRawInput`):
 * a new project, or with `projectId` changes to one. Its drawing, when it
 * has one, is in `raw` as the script built it (`geometry` or `point`); one
 * without is drawn by the moderator in the editor.
 */
export type AgentData = {
  raw: string;
  drawing?: AgentDrawingInfo;
  /** Asked to be published at once, but held back for a moderator: why. */
  held?: string[];
  /**
   * Published at once as a change to a project: what it replaced, to put
   * back, and the fields it changed (none for an early drawing alone).
   */
  published?: { base: PublishedBase; fields?: FieldId[] };
};
/** What a published change replaced, by key: `null` where the project had none. */
export type PublishedBase = { [K in keyof Project]?: Project[K] | null };

/** A project with what a published change replaced put back. */
export function unpublished(current: Project, base: PublishedBase): Project {
  const next: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(base)) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next as Project;
}
/**
 * What an agent made of a suggestion waiting in Forslag, a member's or an
 * agent's, for the moderator who reviews it (`app/lib/server/agent-queue.ts`):
 * its assessment, and what it added.
 */
export type AgentMarks = {
  /** Its assessment, in Norwegian. */
  agentReview?: { text: string; at: string };
  /** A member's new project the agent filled in: when, and the fields. */
  agentEdited?: { at: string; fields: string[]; how?: string };
};
export type SuggestionData = (
  | { project: Project }
  | CorrectionData
  | TipData
  | AgentData
) &
  AgentMarks;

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
  /** Turned down by an agent rather than a moderator. */
  byAgent?: boolean;
} & AgentMarks;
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
        /** A change's project as it is now; a published one's too. */
        project?: Project;
        /** Published by the agent without review (approved by itself). */
        selfPublished?: boolean;
      }
  );
export type SuggestionLists = {
  mine: Suggestion[];
  /** Moderators only. */
  queue?: Suggestion[];
  /** What the agent published without review, for a moderator to look over. */
  published?: Suggestion[];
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
  const first = sentencesOf(text.trim().split("\n")[0])[0] ?? "";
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
  if ("crossSections" in changes && !changes.crossSections?.length)
    next.crossSections = undefined;
  // Its roads that follow a section do so whichever of the two was changed.
  if (next.mapDrawing) next.mapDrawing = cleanDrawing(withSections(next.mapDrawing, next.crossSections));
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
