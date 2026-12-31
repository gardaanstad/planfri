import { z } from "zod";
import {
  budget,
  id,
  image,
  projectFields,
  type ProjectInput,
  projectSchema,
  sourceUrl,
} from "./community-rules";
import { correctionKeys } from "./suggestions";
import { legacyCorrectionKeys } from "./timeline";

const note = z.string().trim().max(500).default("");
const correctionFields = projectFields
  .pick({
    title: true,
    description: true,
    timeline: true,
    nowAt: true,
    updates: true,
    categories: true,
    city: true,
    district: true,
    developer: true,
    plans: true,
    budgetEstimates: true,
    yearEstimates: true,
    crossSections: true,
    mapDrawing: true,
    geometry: true,
    geometryType: true,
    center: true,
    image: true,
    images: true,
    imageCredit: true,
    imageDate: true,
    imageSource: true,
  })
  // Empty: the link removed; the timeline's "Nå" back to where it falls.
  // A budget of 0: removed.
  .extend({
    budget: z.union([budget, z.literal(0)]),
    budgetSource: z.union([sourceUrl, z.literal("")]),
    developerSource: z.union([sourceUrl, z.literal("")]),
    plansSource: z.union([sourceUrl, z.literal("")]),
    website: z.union([sourceUrl, z.literal("")]),
    descriptionSource: z.union([sourceUrl, z.literal("")]),
    nowAt: z.union([z.string().min(1).max(80), z.literal("")]),
    // Empty: no longer part of a programme.
    partOf: z.union([id, z.literal("")]),
    related: z.array(id).max(30),
    sections: z.array(id).max(200),
    // A page loaded before timelines were steps sends these instead; the
    // server reads them as a timeline over the project's (see
    // `upgradeCorrection`).
    status: z.enum(["proposed", "planned", "construction", "completed"]),
    shelved: z.boolean(),
    year: z.string().max(30),
    phaseDates: z.record(z.string(), z.string().max(10)),
    skippedPhases: z.array(z.string().max(20)).max(4),
    phaseSources: z.record(z.string(), z.union([sourceUrl, z.literal("")])),
    // Intersections, which a map drawing took the place of: a page opened before that may still send them. Taken, not kept: it's no `correctionKeys`.
    junctions: z.unknown(),
  })
  .partial()
  .strict();

export const submitSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("project"), project: projectSchema, note }),
  z.object({
    kind: z.literal("correction"),
    projectId: id,
    changes: correctionFields,
    note,
  }),
  z.object({
    kind: z.literal("update"),
    projectId: id,
    text: z.string().trim().min(1, "Skriv tipset først.").max(2000),
    sourceUrl,
    image: image.optional(),
  }),
]);
/** A suggestion as the app sends it; a new project as `ProjectInput`. */
export type SuggestionInput = z.input<typeof submitSchema> extends infer T
  ? T extends { project: unknown }
    ? Omit<T, "project"> & { project: ProjectInput }
    : T
  : never;

export const suggestionMutationSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("submit"), suggestion: submitSchema }),
  z.object({
    action: z.literal("approve"),
    id,
    /** Edit-then-approve: overrides for a new project or a tip. */
    title: z.string().trim().min(3).max(200).optional(),
    description: z.string().trim().max(10_000).optional(),
    text: z.string().trim().min(1).max(10_000).optional(),
    /**
     * A correction's fields to apply; all of them when omitted. A page
     * loaded before timelines were steps names the timeline's old keys.
     */
    keys: z
      .array(z.enum([...correctionKeys, ...legacyCorrectionKeys]))
      .min(1)
      .optional(),
    /** An agent's: the project made or changed from it in the editor. */
    projectId: id.optional(),
  }),
  z.object({
    action: z.literal("reject"),
    id,
    reason: z.string().trim().max(300).default(""),
  }),
  /** What the agent published without review: it stands, a moderator has looked. */
  z.object({ action: z.literal("confirm"), id }),
  /** What the agent published without review, taken back. */
  z.object({
    action: z.literal("unpublish"),
    id,
    reason: z.string().trim().max(300).default(""),
  }),
]);
export type SuggestionMutation = z.input<typeof suggestionMutationSchema> extends infer T
  ? T extends { action: "submit" }
    ? { action: "submit"; suggestion: SuggestionInput }
    : T
  : never;
