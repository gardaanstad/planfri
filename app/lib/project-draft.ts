/**
 * A project as the editors hold it while it's written (a draft: dates as
 * typed, fallbacks read as empty) and as it saves: every editable part,
 * what it stores, how a review shows it and what's wrong with it, then how
 * a draft is finalized, compared and turned into the changes to save. Pure,
 * so the server reads an agent's research into a project exactly as the
 * editor would (see `agent-project.ts`).
 */
import {
  categoryLabels,
  centroid,
  type Estimate,
  formatBudget,
  formatEventDate,
  formatPhaseDate,
  isDot,
  isPost,
  ownPhotos,
  type PhaseStep,
  photoCredit,
  projectPlace,
  type Project,
  type Status,
  statusOrder,
  unknownDeveloper,
  type ProjectUpdate,
  withEvents,
} from "./data";
import { nowIndex, standing, standingLabel, stepLabels } from "./timeline";
import { consultationSummary, isDay } from "./consultations";
import { type Junction, cleanJunction, hasJunctionLayout, junctionsChange, junctionsSummary } from "./junction";
import { projectPlans } from "./plans";
import { type CrossSection, cleanSection, hasLayout, sectionsChange, sectionsSummary } from "./street";

export type FieldId =
  | "title"
  | "description"
  | "crossSections"
  | "junctions"
  | "images"
  | "timeline"
  | "categories"
  | "place"
  | "developer"
  | "budget"
  | "plans"
  | "website"
  | "partOf"
  | "sections"
  | "related"
  | "geometry";

export const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** A link as the site takes one: https, to a named host. */
export const httpsLink = (url: string) => /^https:\/\/[^\s/]+\.[^\s]+$/.test(url);

/** A fact's source, when given, as https. */
const sourceError = (url: string | undefined) =>
  !url || httpsLink(url) ? undefined : "Bruk en https-lenke som kilde";

/** A fact as the review of a change shows it, with its source after it. */
const withSource = (value: string, source: string | undefined) =>
  source ? `${value} · Kilde: ${source}` : value;

const minimumPoints = (project: Project) =>
  project.geometryType === "area" ? 3 : 2;

/**
 * The events the timeline edits: those only named on it, never the posts
 * among them. They're what a change to `updates` carries (see `withEvents`).
 */
export const timelineEvents = (project: Pick<Project, "updates">) =>
  project.updates.filter((update) => !isPost(update));

/** Every editable part of a project: what it stores, how it reads, what's wrong. */
export const fields: Record<
  FieldId,
  {
    label: string;
    keys: (keyof Project)[];
    /** `title` names another project by its id, where one is shown. */
    show: (project: Project, title?: (id: string) => string) => string;
    /** What a change does, in words, where old and new side by side wouldn't tell it. */
    change?: (before: Project, after: Project) => string;
    error?: (project: Project) => string | undefined;
  }
> = {
  title: {
    label: "Prosjektnavn",
    keys: ["title"],
    show: (p) => p.title,
    error: (p) => (p.title.length < 3 ? "Minst tre tegn" : undefined),
  },
  description: {
    label: "Beskrivelse",
    keys: ["description", "descriptionSource"],
    show: (p) =>
      [
        p.description.length > 90
          ? `${p.description.slice(0, 90).trimEnd()} …`
          : p.description || "–",
        p.descriptionSource && `Kilde: ${p.descriptionSource}`,
      ]
        .filter(Boolean)
        .join(" · "),
    error: (p) =>
      !p.descriptionSource || httpsLink(p.descriptionSource)
        ? undefined
        : "Bruk en https-lenke som kilde",
  },
  crossSections: {
    label: "Gatesnitt",
    keys: ["crossSections"],
    show: (p) => sectionsSummary(p.crossSections),
    change: (before, after) => sectionsChange(before.crossSections, after.crossSections) || "Rekkefølgen",
    error: (p) => {
      for (const section of p.crossSections ?? []) {
        if (section.source && !httpsLink(section.source)) return "Bruk en https-lenke som kilde";
        const levels = [...(section.beforeDecks ?? []), ...(section.afterDecks ?? [])].flatMap(({ tubes }) => tubes.flat());
        if ([...(section.before ?? []), ...(section.after ?? []), ...levels].some((lane) => !(lane.width >= 0.1)))
          return "Gi hvert felt en bredde";
      }
      return undefined;
    },
  },
  junctions: {
    label: "Kryss",
    keys: ["junctions"],
    show: (p) => junctionsSummary(p.junctions),
    change: (before, after) => junctionsChange(before.junctions, after.junctions) || "Rekkefølgen",
    error: (p) => {
      for (const { source, before, after } of p.junctions ?? []) {
        if (source && !httpsLink(source)) return "Bruk en https-lenke som kilde";
        for (const layout of [before, after])
          if (layout && layout.form !== "interchange" && (layout.arms.length < 2 || layout.arms.some((arm) => !arm.lanes.length))) return "Et kryss trenger minst to armer, hver med felt";
      }
      return undefined;
    },
  },
  images: {
    label: "Bilder",
    keys: ["image", "images", "imageCredit", "imageDate", "imageSource"],
    show: (p) => {
      const photos = ownPhotos(p);
      const credited = photos.filter((photo) => photoCredit(photo)).length;
      if (!photos.length) return "–";
      return [
        plural(photos.length, "bilde", "bilder"),
        credited && `${credited} kreditert`,
      ]
        .filter(Boolean)
        .join(", ");
    },
  },
  timeline: {
    label: "Tidslinje",
    // Where it stands (status, shelved, year) is read off `timeline`.
    keys: ["timeline", "nowAt", "updates", "yearEstimates"],
    show: (p) => {
      const labels = stepLabels(p.timeline);
      const absent = statusOrder.filter(
        (phase) => !p.timeline.some((step) => step.phase === phase),
      );
      return [
        standingLabel(standing(p.timeline)),
        p.timeline
          .map((step, index) =>
            [labels[index], step.date && formatPhaseDate(step.date)]
              .filter(Boolean)
              .join(" "),
          )
          .join(" → "),
        absent.length &&
          `Uten ${absent.map((phase) => absentNames[phase]).join(" og ")}`,
        p.nowAt &&
          `Nå ved ${
            p.nowAt === "phase"
              ? labels[nowIndex(p.timeline)].toLowerCase()
              : (p.updates.find((update) => update.id === p.nowAt)?.title ??
                "–")
          }`,
        ...timelineEvents(p).map((event) =>
          event.consultation ? [
            consultationSummary(event),
            `åpnet ${formatEventDate(event.date)}`,
            event.body &&
              (event.body.length > 60
                ? `«${event.body.slice(0, 60).trimEnd()} …»`
                : `«${event.body}»`),
            event.sourceUrl && `lenke ${event.sourceUrl}`,
          ]
            .filter(Boolean)
            .join(", ") : [
            `${event.title} ${formatPhaseDate(event.date)}`,
            event.body &&
              (event.body.length > 60
                ? `«${event.body.slice(0, 60).trimEnd()} …»`
                : `«${event.body}»`),
            event.sourceUrl && `kilde ${event.sourceUrl}`,
          ]
            .filter(Boolean)
            .join(", "),
        ),
        ...p.timeline.flatMap((step, index) =>
          step.source
            ? [`Kilde for ${labels[index].toLowerCase()}: ${step.source}`]
            : [],
        ),
        ...(p.yearEstimates ?? []).map(
          (estimate) =>
            `Ferdig ${estimate.value} ifølge anslag fra ${formatPhaseDate(estimate.date)}`,
        ),
      ]
        .filter(Boolean)
        .join(" · ");
    },
    error: (p) =>
      !p.timeline.every((step) => validDate(step.date ?? "0000")) ||
      !timelineEvents(p).every(validEventDate)
        ? "Bruk år, eller måned.år"
        : timelineEvents(p).some((event) => !event.title)
          ? "Gi hendelsen et navn"
        : ![
              ...p.timeline.map((step) => step.source),
              ...timelineEvents(p).map((event) => event.sourceUrl),
            ].every((url) => !url || httpsLink(url))
          ? "Bruk https-lenker som kilder"
          : (p.yearEstimates ?? []).some(
                (estimate) =>
                  !/^\d{4}$/.test(estimate.value) || !estimateFine(estimate),
              )
            ? "Gi hvert tidligere ferdigår år, når det ble gitt og en https-kilde"
            : consultationError(timelineEvents(p)),
  },
  categories: {
    label: "Kategori",
    keys: ["categories"],
    show: (p) => categoryLabels(p.categories).join(", "),
    error: (p) => (p.categories.length ? undefined : "Velg en kategori"),
  },
  place: {
    label: "Sted",
    keys: ["city", "district"],
    show: projectPlace,
    error: (p) => (p.city ? undefined : "Skriv inn et sted"),
  },
  developer: {
    label: "Utvikler",
    keys: ["developer", "developerSource"],
    show: (p) =>
      withSource(p.developer === unknownDeveloper ? "–" : p.developer, p.developerSource),
    error: (p) => sourceError(p.developerSource),
  },
  budget: {
    label: "Budsjett",
    keys: ["budget", "budgetSource", "budgetEstimates"],
    show: (p) =>
      [
        withSource(
          p.budget === undefined || Number.isNaN(p.budget)
            ? "–"
            : formatBudget(p.budget),
          p.budgetSource,
        ),
        ...(p.budgetEstimates ?? []).map(
          (estimate) =>
            `${Number.isNaN(estimate.value) ? "?" : formatBudget(estimate.value)} i ${formatPhaseDate(estimate.date)}`,
        ),
      ].join(" · "),
    error: (p) =>
      p.budget !== undefined && Number.isNaN(p.budget)
        ? "Skriv beløpet som 850 mill. eller 4,2 mrd."
        : sourceError(p.budgetSource) ??
          ((p.budgetEstimates ?? []).some(
              (estimate) =>
                estimate.value === undefined ||
                Number.isNaN(estimate.value) ||
                !estimateFine(estimate),
            )
          ? "Gi hvert tidligere anslag beløp, år og en https-kilde"
          : undefined),
  },
  plans: {
    label: "Planer",
    keys: ["plans", "plansSource"],
    show: (p) => withSource(p.plans?.length ? p.plans.join(", ") : "–", p.plansSource),
    error: (p) => sourceError(p.plansSource),
  },
  website: {
    label: "Nettside",
    keys: ["website"],
    show: (p) => p.website || "–",
    error: (p) =>
      !p.website || httpsLink(p.website) ? undefined : "Bruk en https-lenke",
  },
  partOf: {
    label: "Del av",
    keys: ["partOf"],
    show: (p, title = (id) => id) => (p.partOf ? title(p.partOf) : "–"),
  },
  sections: {
    label: "Delstrekninger",
    keys: ["sections"],
    show: (p, title = (id) => id) =>
      p.sections?.length ? p.sections.map(title).join(", ") : "–",
  },
  related: {
    label: "Henger sammen med",
    keys: ["related"],
    show: (p, title = (id) => id) =>
      p.related?.length ? p.related.map(title).join(", ") : "–",
  },
  geometry: {
    label: "Kart",
    keys: ["geometry", "geometryType"],
    show: (p) =>
      isDot(p)
        ? "Punkt"
        : `${p.geometryType === "area" ? "Område" : "Trasé"} · ${p.geometry.length} punkter`,
    // A programme is drawn by its sections; a dot stands on its address.
    error: (p) =>
      p.programme || isDot(p) || p.geometry.length >= minimumPoints(p)
        ? undefined
        : `Minst ${minimumPoints(p)} punkter`,
  },
};
export const fieldOrder = Object.keys(fields) as FieldId[];


/** Phases a timeline has none of, as the review of a change lists them. */
const absentNames: Record<Status, string> = {
  proposed: "Foreslått",
  planned: "Planlegges",
  construction: "Under bygging",
  completed: "Ferdig",
};

export const validDate = (date: string) =>
  /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(date);

/** An event's date as stored: a year or a month, or a consultation's day. */
export const validEventDate = (event: Pick<ProjectUpdate, "date" | "consultation">) =>
  validDate(event.date) || (Boolean(event.consultation) && isDay(event.date));

/** What's wrong with the consultations among `events`, if anything. */
function consultationError(events: ProjectUpdate[]) {
  for (const event of events) {
    if (!event.consultation) continue;
    const deadline = event.consultation.deadline;
    if (!isDay(deadline)) return `Velg en høringsfrist for «${event.title}»`;
    if (!event.sourceUrl) return `Legg til lenken til høringen «${event.title}»`;
    if (validEventDate(event) && deadline < event.date.slice(0, 10))
      return `Fristen for «${event.title}» kommer før høringen åpnet`;
  }
  return undefined;
}

/** An earlier estimate's date and source, as saved. */
const estimateFine = (estimate: Estimate<unknown>) =>
  validDate(estimate.date) && httpsLink(estimate.source);

/** `2024-03` as typed in a field: `03.2024`. */
export const typedDate = (date: string) => date.split("-").reverse().join(".");

/** What's typed (`2024`, `3.2024`) as stored (`2024-03`); unclear text stays. */
export function storedDate(text: string) {
  const typed = text.trim();
  const month = /^(\d{1,2})[./-](\d{4})$/.exec(typed);
  if (month) return `${month[2]}-${month[1].padStart(2, "0")}`;
  // A consultation's day: `15.1.2027`.
  const day = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(typed);
  if (day)
    return `${day[3]}-${day[2].padStart(2, "0")}-${day[1].padStart(2, "0")}`;
  return typed;
}

/** Fallback values read as empty fields while editing. */
export function toDraft(project: Project): Project {
  return {
    ...project,
    district: project.district === project.city ? "" : project.district,
    developer: project.developer === unknownDeveloper ? "" : project.developer,
    timeline: project.timeline.map((step) =>
      step.date ? { ...step, date: typedDate(step.date) } : step,
    ),
    updates: project.updates.map((update) =>
      isPost(update) ? update : { ...update, date: typedDate(update.date) },
    ),
    budgetEstimates: project.budgetEstimates?.map((estimate) => ({
      ...estimate,
      date: typedDate(estimate.date),
    })),
    yearEstimates: project.yearEstimates?.map((estimate) => ({
      ...estimate,
      date: typedDate(estimate.date),
    })),
  };
}

/**
 * Earlier estimates as saved: trimmed, dates stored, rows left blank gone,
 * oldest first; none left reads as none.
 */
function finalEstimates<T>(
  estimates: Estimate<T>[] | undefined,
  blank: (value: T) => boolean,
) {
  const kept = (estimates ?? [])
    .map((estimate) => ({
      value:
        typeof estimate.value === "string"
          ? (estimate.value.trim() as T)
          : estimate.value,
      date: storedDate(estimate.date),
      source: estimate.source.trim(),
    }))
    .filter(
      (estimate) => !blank(estimate.value) || estimate.date || estimate.source,
    )
    .sort((a, b) => a.date.localeCompare(b.date));
  return kept.length ? kept : undefined;
}

/** The posts as they are, then the events with anything written in them, oldest first. */
function finalUpdates(project: Project) {
  const named = timelineEvents(project)
    .map((event) => ({
      ...event,
      title: event.title.trim(),
      date: storedDate(event.date),
      body: event.body?.trim() || undefined,
      sourceUrl: event.sourceUrl?.trim() || undefined,
      ...(event.consultation && {
        consultation: {
          deadline: event.consultation.deadline,
          by: event.consultation.by?.trim() || undefined,
        },
      }),
    }))
    // One added and left as it came is no event; one with something in it
    // but no name says what it lacks.
    .filter(
      (event) =>
        event.title ||
        event.body ||
        event.sourceUrl ||
        event.consultation?.deadline ||
        event.consultation?.by,
    )
    // Unclear dates sort last; the field says what's wrong with them.
    .sort((a, b) =>
      validEventDate(a) && validEventDate(b)
        ? a.date.localeCompare(b.date)
        : Number(!validEventDate(a)) - Number(!validEventDate(b)),
    );
  return withEvents(project, named);
}

/**
 * The timeline's steps as saved: dates as stored (unclear ones kept as
 * typed, for the field to say what's wrong), sources trimmed, one "Nå". A
 * proposal has no year: a Ferdig ahead of a Foreslått step has no date.
 */
export function finalSteps(steps: readonly PhaseStep[]): PhaseStep[] {
  const current = nowIndex(steps);
  const proposal = steps[current]?.phase === "proposed";
  return steps.map(({ id, phase, date, source, shelved }, index) => {
    const stored = date?.trim() && storedDate(date);
    const url = source?.trim();
    const step = { id, phase };
    return {
      ...step,
      ...(stored &&
        !(proposal && index > current && step.phase === "completed") && {
          date: stored,
        }),
      ...(url && { source: url }),
      ...(shelved && step.phase === "proposed" && { shelved }),
      ...(index === current && { now: true as const }),
    };
  });
}

/** Plans as saved: their names cleaned, each once; none read as none. */
function finalPlans(plans: string[] | undefined) {
  const kept = projectPlans({ plans });
  return kept.length ? kept : undefined;
}

/** What a draft saves as: trimmed, with the fallbacks new projects get. */
export function finalize(project: Project): Project {
  const city = project.city.trim();
  const timeline = finalSteps(project.timeline);
  const { status, shelved, year } = standing(timeline);
  const updates = finalUpdates(project);
  // A Ferdig year to have been something else: one ahead, or the one it's in.
  const finishing =
    status !== "proposed" &&
    timeline
      .slice(nowIndex(timeline))
      .some((step) => step.phase === "completed");
  return {
    ...project,
    title: project.title.trim(),
    description: project.description.trim(),
    descriptionSource: project.descriptionSource?.trim() || undefined,
    city,
    district: project.district.trim() || city,
    timeline,
    status,
    shelved,
    // An unclear Ferdig date is no year; the field says what's wrong.
    year: /^\d{4}$/.test(year) ? year : "",
    updates,
    // "Nå" by hand stays only while what it's by does.
    nowAt:
      project.nowAt === "phase" ||
      updates.some((update) => update.id === project.nowAt)
        ? project.nowAt
        : undefined,
    developer: project.developer.trim() || unknownDeveloper,
    developerSource: project.developerSource?.trim() || undefined,
    budgetSource: project.budgetSource?.trim() || undefined,
    plans: finalPlans(project.plans),
    plansSource: project.plansSource?.trim() || undefined,
    website: project.website?.trim() || undefined,
    // A programme is no section of another; only a programme has sections.
    partOf: (!project.programme && project.partOf) || undefined,
    sections: project.programme ? (project.sections ?? []) : undefined,
    related: project.related?.length ? project.related : undefined,
    budgetEstimates: finalEstimates(
      project.budgetEstimates,
      (value) => value === undefined || Number.isNaN(value),
    ),
    yearEstimates: finishing
      ? finalEstimates(project.yearEstimates, (value) => !value)
      : undefined,
    crossSections: finalSections(project.crossSections),
    junctions: finalJunctions(project.junctions),
  };
}

/** Sections as saved: cleaned, those with no layout gone; none read as none. */
function finalSections(sections: CrossSection[] | undefined) {
  const kept = (sections ?? []).map(cleanSection).filter(hasLayout);
  return kept.length ? kept : undefined;
}

/** Junctions as saved, as the sections are. */
function finalJunctions(junctions: Junction[] | undefined) {
  const kept = (junctions ?? []).map(cleanJunction).filter(hasJunctionLayout);
  return kept.length ? kept : undefined;
}

const same = (a: Project, b: Project, id: FieldId) =>
  fields[id].keys.every(
    (key) => JSON.stringify(a[key]) === JSON.stringify(b[key]),
  );

export function changedFields(draft: Project, original: Project) {
  const next = finalize(draft);
  const saved = finalize(original);
  return fieldOrder.filter((id) => !same(next, saved, id));
}

/** What's wrong with one field of a draft, if anything. */
export function fieldError(draft: Project, id: FieldId) {
  return fields[id].error?.(finalize(draft));
}

/** The fields of a draft that can't be saved as they are, in form order. */
export function invalidFields(draft: Project) {
  return fieldOrder.filter((id) => fieldError(draft, id));
}


/** The changed fields of a draft, ready to lay over the saved project. */
export function changesToSave(draft: Project, changed: FieldId[]) {
  const next = finalize(draft);
  const patch: Partial<Project> = {};
  for (const id of changed)
    for (const key of fields[id].keys)
      Object.assign(patch, { [key]: next[key] });
  if (patch.updates) patch.updates = timelineEvents({ updates: patch.updates });
  if (changed.includes("geometry")) patch.center = centroid(next.geometry);
  return patch;
}
