import { z } from "zod";
import {
  categories,
  isCategoryName,
  normalizeCategories,
  type Project,
  statusOrder,
} from "./data";
import { upgradeProject, withTimeline } from "./timeline";
export const id = z.string().min(1).max(100);
export const sourceUrl = z
  .url()
  .max(2000)
  .refine((url) => url.startsWith("https://"), "Bruk en https-lenke.");
const point = z.tuple([
  z.number().min(-90).max(90),
  z.number().min(-180).max(180),
]);
/** Bundled example photos, or images uploaded through /api/uploads. */
export const image = z
  .string()
  .regex(
    /^(\/images\/[a-z0-9-]+\.(jpg|png|webp)|\/api\/uploads\/[a-f0-9]{32})$/,
  );
/** When a photo was taken or published: a year, a month or a day. */
const photoDate = z
  .string()
  .regex(/^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/);
const photo = z.object({
  src: image,
  alt: z.string().max(300).optional(),
  credit: z.string().max(300).optional(),
  date: photoDate.optional(),
  source: sourceUrl.optional(),
});
/** A year or a month: `2027`, `2027-03`. */
/** Whole kroner, up to 10 000 mrd. */
export const budget = z.number().int().min(100_000).max(1e13);
const phaseDate = /^\d{4}(-(0[1-9]|1[0-2]))?$/;
/** A consultation's day: when it opened, or its deadline. */
const consultationDay = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
/** An earlier figure, given when (a year or a month) and where. */
const estimate = <T extends z.ZodType>(value: T) =>
  z.object({
    value,
    date: z.string().regex(phaseDate, "Bruk år, eller måned og år."),
    source: sourceUrl,
  });
export const budgetEstimates = z.array(estimate(budget)).max(30);
export const yearEstimates = z
  .array(estimate(z.string().regex(/^\d{4}$/, "Bruk fire sifre for året.")))
  .max(30);
/** A step on a project's timeline (see `PhaseStep`). */
const step = z.object({
  id: z.string().trim().min(1).max(40),
  phase: z.enum(statusOrder),
  date: z.string().regex(phaseDate, "Bruk år, eller måned og år.").optional(),
  source: sourceUrl.optional(),
  shelved: z.literal(true).optional(),
  now: z.literal(true).optional(),
});
/** A project's timeline: its steps in order, one of them where it is now. */
export const timeline = z
  .array(step)
  .min(1, "Tidslinjen trenger minst én fase.")
  .max(40)
  .refine(
    (steps) => steps.filter((item) => item.now).length === 1,
    "Velg hvor prosjektet er nå.",
  )
  .refine(
    (steps) => new Set(steps.map((item) => item.id)).size === steps.length,
    "To faser har samme id.",
  )
  .refine(
    (steps) => steps.every((item) => !item.shelved || item.phase === "proposed"),
    "Bare et forslag kan legges på is.",
  );
/** The plans that fund or start it, by name, each once. */
export const plans = z.array(z.string().trim().min(2).max(120)).max(20);
export const projectFields = z.object({
  id,
  title: z.string().trim().min(3).max(160),
  district: z.string().trim().max(100),
  city: z.string().trim().min(1).max(100),
  // Retired names are accepted and read as what they became.
  categories: z
    .array(z.string().refine(isCategoryName, "Ukjent kategori."))
    .min(1, "Velg minst én kategori.")
    .max(categories.length * 2)
    .transform(normalizeCategories),
  // Read off the timeline as it's saved; what's sent is never kept.
  status: z.enum(statusOrder).optional(),
  shelved: z.boolean().optional(),
  image: z.union([image, z.literal("")]),
  images: z.array(photo).max(20).optional(),
  imageCredit: z.string().max(300).optional(),
  imageDate: photoDate.optional(),
  imageSource: z
    .url()
    .refine((url) => url.startsWith("https://"))
    .optional(),
  website: sourceUrl.optional(),
  example: z.boolean().optional(),
  description: z.string().trim().max(10_000),
  descriptionSource: sourceUrl.optional(),
  center: point,
  // A programme has none; its sections are drawn.
  geometry: z.array(point).max(2000),
  geometryType: z.enum(["area", "line"]),
  year: z.string().max(30).optional(),
  timeline,
  nowAt: z.string().min(1).max(80).optional(),
  updated: z.string().min(1).max(40),
  comments: z.number().int().nonnegative(),
  developer: z.string().max(200),
  budget: budget.optional(),
  budgetSource: sourceUrl.optional(),
  developerSource: sourceUrl.optional(),
  plansSource: sourceUrl.optional(),
  plans: plans.optional(),
  programme: z.boolean().optional(),
  partOf: id.optional(),
  related: z.array(id).max(30).optional(),
  sections: z.array(id).max(200).optional(),
  budgetEstimates: budgetEstimates.optional(),
  yearEstimates: yearEstimates.optional(),
  updates: z
    .array(
      z.object({
        id,
        title: z.string().trim().min(1).max(200),
        // A post's, dated by the moment it was published; an event, dated
        // by its year or month, may be told in full too or only named.
        body: z.string().trim().min(1).max(10_000).optional(),
        date: z.string().min(1).max(40),
        origin: z.boolean().optional(),
        sourceUrl: sourceUrl.optional(),
        images: z.array(photo).max(10).optional(),
        // A public consultation, open from its date through its deadline.
        consultation: z
          .object({
            deadline: z.string().regex(consultationDay),
            by: z.string().trim().max(200).optional(),
          })
          .strict()
          .optional(),
      })
      .refine(
        (update) =>
          update.body ||
          phaseDate.test(update.date) ||
          (update.consultation && consultationDay.test(update.date)),
        "En hendelse dateres med år, eller måned og år.",
      )
      .refine(
        (update) =>
          !update.consultation ||
          (update.sourceUrl &&
            (phaseDate.test(update.date) ||
              consultationDay.test(update.date)) &&
            update.consultation.deadline >= update.date.slice(0, 10)),
        "En høring trenger en lenke, og fristen kan ikke komme før den åpnet.",
      ),
    )
    .max(500),
});
/**
 * A project as a page sends it to be saved: one loaded before timelines
 * were steps sends the old form's keys, read as a timeline first (see
 * `upgradeProject`). Where it stands is read off its timeline as it's
 * saved.
 */
export const projectSchema = z.preprocess(
  (value) =>
    value && typeof value === "object" ? upgradeProject(value, "legacy") : value,
  projectFields
  .refine(
    (p) =>
      p.programme ||
      // An area of one point is a dot, on its address.
      (p.geometryType === "area" && p.geometry.length === 1) ||
      p.geometry.length >= (p.geometryType === "area" ? 3 : 2),
    "Tegn prosjektet i kartet.",
  )
  .refine(
    (p) => !p.programme || !p.partOf,
    "Et program kan ikke være del av et annet.",
  )
  .refine(
    (p) => p.partOf !== p.id && !p.related?.includes(p.id),
    "Et prosjekt kan ikke henge sammen med seg selv.",
  )
  .refine(
    (p) => p.programme || !p.sections?.length,
    "Bare et program har delstrekninger.",
  )
  .transform((p) => withTimeline(p) as Project),
);
export const mutationSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("comment"),
    projectId: id,
    updateId: id.optional(),
    text: z.string().trim().min(1, "Skriv en kommentar først.").max(2000),
    parentId: id.optional(),
  }),
  z.object({
    action: z.literal("delete-comment"),
    commentId: id,
  }),
  z.object({
    action: z.literal("save"),
    projectId: id,
    saved: z.boolean(),
  }),
  z.object({
    action: z.literal("vote"),
    commentId: id,
    value: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
  }),
  z.object({
    action: z.literal("project"),
    project: projectSchema,
    create: z.boolean(),
    /** Its `partOf`, or a programme's `sections`, are to be saved too. */
    membership: z.boolean().optional(),
    /**
     * The `updated` of the record the change was made to: refused (409) once
     * someone has saved it since, rather than undoing what they did.
     */
    base: z.string().max(40).optional(),
  }),
  z.object({
    action: z.literal("delete-project"),
    projectId: id,
  }),
]);
/**
 * A project as the app sends it to be saved: the schema also reads one in
 * the old form (see `projectSchema`), which leaves its input unknown.
 */
export type ProjectInput = z.input<typeof projectFields>;
/** A mutation as the app sends it, its project as `ProjectInput`. */
type WithProject<T> = T extends { project: unknown }
  ? Omit<T, "project"> & { project: ProjectInput }
  : T;
export type CommunityMutation = WithProject<z.input<typeof mutationSchema>>;
