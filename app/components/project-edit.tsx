"use client";
import { createContext, useContext, useId, type ReactNode } from "react";
import { AlertCircle, ArrowRight, Check, ChevronUp, RotateCcw } from "lucide-react";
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
} from "../lib/data";
import { nowIndex, standing, standingLabel, stepLabels } from "../lib/timeline";
import { consultationSummary, isDay } from "../lib/consultations";
import { projectPlans } from "../lib/plans";
import { cx } from "../lib/cn";
import { EdgeBlur } from "./edge-blur";
import { useCommunity } from "./community-provider";
import { reducedMotion } from "../lib/media";
import { button, dangerTone, filledButton, primaryTone } from "../lib/ui";

export type FieldId =
  | "title"
  | "description"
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

const plural = (count: number, one: string, many: string) =>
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
const timelineEvents = (project: Pick<Project, "updates">) =>
  project.updates.filter((update) => !isPost(update));

/** Every editable part of a project: what it stores, how it reads, what's wrong. */
export const fields: Record<
  FieldId,
  {
    label: string;
    keys: (keyof Project)[];
    /** `title` names another project by its id, where one is shown. */
    show: (project: Project, title?: (id: string) => string) => string;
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
const fieldOrder = Object.keys(fields) as FieldId[];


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

/** The posts as they are, then the named events, oldest first. */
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
    .filter((event) => event.title)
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
  };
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

function fieldError(draft: Project, id: FieldId) {
  return fields[id].error?.(finalize(draft));
}

/** The fields of a draft that can't be saved as they are, in form order. */
export function invalidFields(draft: Project) {
  return fieldOrder.filter((id) => fieldError(draft, id));
}

/** Scrolls a field into view and puts the cursor in it. */
export function focusField(id: FieldId, root: ParentNode = document) {
  // The drawing's tools stand over the explorer's map, outside the form.
  const field =
    root.querySelector(`[data-field="${id}"]`) ??
    document.querySelector(`[data-field="${id}"]`);
  if (!field) return;
  field.scrollIntoView({
    block: "center",
    behavior: reducedMotion() ? "auto" : "smooth",
  });
  // The part that's wrong, in a field of several.
  (
    field.querySelector<HTMLElement>("[aria-invalid=true]") ??
    field.querySelector<HTMLElement>(
      "input, textarea, select, button:not([data-revert])",
    )
  )?.focus({ preventScroll: true });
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
type ProjectEdit = {
  draft: Project;
  original: Project;
  /** `changedFields(draft, original)`, computed once per render; none for a new project. */
  changed: FieldId[];
  /** A patch, or one worked out from the latest draft. */
  change: (
    patch: Partial<Project> | ((draft: Project) => Partial<Project>),
  ) => void;
  revert: (id: FieldId) => void;
  /** Photos still uploading hold back saving. */
  uploading: boolean;
  onUploading: (uploading: boolean) => void;
  /** Whether fields say what's wrong: a new project waits until saving is tried. */
  showErrors: boolean;
};
export const ProjectEditContext = createContext<ProjectEdit | null>(null);
/** Names a project by its id: its title, or the id when it's gone. */
export function useProjectTitle() {
  const { projects } = useCommunity();
  return (id: string) => projects.find((project) => project.id === id)?.title ?? id;
}
/** The open edit session, or null outside edit mode. */
export const useProjectEdit = () => useContext(ProjectEditContext);

/**
 * The rail in the gutter beside an editable part, the one mark of editing:
 * ink while focused, accent once changed,
 * danger when it can't be saved. Fields themselves have no box, so a
 * project being written reads as the page it will be.
 */
export const rail = cx(
  "relative before:pointer-events-none before:absolute before:inset-y-1 before:-left-3 before:w-0.5 before:rounded-full max-md:before:-left-2.5",
  "before:bg-transparent before:transition-colors before:duration-150 motion-reduce:before:transition-none",
  "focus-within:before:bg-ink/40!",
  "data-changed:before:bg-accent! data-invalid:before:bg-danger!",
);

/**
 * A field with no box of its own, on the page as the text it holds:
 * `bareText` with its width and ink (`bareFill`), which a field of another
 * width or ink sets instead.
 */
export const bareText = cx(
  "block border-0 bg-transparent p-0 outline-none",
  "placeholder:text-muted/75 aria-invalid:placeholder:text-danger/60",
);
export const bareFill = "w-full min-w-0 text-ink";
export const bareField = cx(bareText, bareFill);

/** A fact row's field: reading size, 16px on phones so iOS doesn't zoom. */
export const factInput = cx(bareField, "min-h-11 text-body max-md:text-base");

function RevertButton({ id, className }: { id: FieldId; className?: string }) {
  const edit = useProjectEdit();
  return (
    <button
      type="button"
      className={cx(
        "relative inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-accent",
        "hover:bg-accent/10 hover:text-accent-strong",
        "after:absolute after:-inset-1.5 pointer-coarse:size-9",
        className,
      )}
      aria-label={`Tilbakestill ${fields[id].label.toLowerCase()}`}
      data-tooltip="Tilbakestill"
      data-revert=""
      onClick={() => edit?.revert(id)}
    >
      <RotateCcw size={16} aria-hidden="true" />
    </button>
  );
}

function useFieldState(id: FieldId) {
  const edit = useProjectEdit();
  if (!edit) return null;
  return {
    changed: edit.changed.includes(id),
    error: edit.showErrors ? fieldError(edit.draft, id) : undefined,
  };
}

function FieldError({ id, error }: { id: FieldId; error?: string }) {
  if (!error) return null;
  return (
    <p
      id={`field-${id}-error`}
      className="mt-1 mb-1.5 flex items-center gap-1 text-xs leading-normal text-danger [&>svg]:shrink-0"
    >
      <AlertCircle size={14} aria-hidden="true" />
      {error}
    </p>
  );
}

/**
 * One editable part on its rail. Without a label (the title) the revert
 * sits beside the control; with one, a section's heading leads it.
 */
export function EditField({
  id,
  label,
  optional = false,
  className,
  children,
}: {
  id: FieldId;
  /** A section heading over it; none for the title. */
  label?: string;
  optional?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const state = useFieldState(id);
  if (!state) return null;
  const { changed, error } = state;
  return (
    <div
      className={cx(rail, className)}
      data-field={id}
      data-changed={changed || undefined}
      data-invalid={error ? true : undefined}
    >
      {label ? (
        <>
          <div className="mb-2 flex min-h-8 items-center gap-2">
            <h3 className="text-item">{label}</h3>
            {changed ? (
              <span className="text-xs font-medium text-accent">Endret</span>
            ) : (
              optional && <span className="text-xs text-muted">Valgfritt</span>
            )}
            {changed && <RevertButton id={id} className="-mr-1.5 ml-auto" />}
          </div>
          {children}
        </>
      ) : (
        <div className="flex items-start gap-1">
          <div className="min-w-0 flex-1">{children}</div>
          {changed && <RevertButton id={id} className="mt-1" />}
        </div>
      )}
      <FieldError id={id} error={error} />
    </div>
  );
}

/**
 * A fact as a row: its icon and name, then the value written in place,
 * hairlines between rows. Changed, it ends in a revert.
 */
export function FactRow({
  id,
  label,
  icon,
  children,
}: {
  id: FieldId;
  label: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  const state = useFieldState(id);
  if (!state) return null;
  const { changed, error } = state;
  return (
    <div
      className={cx(
        rail,
        "grid grid-cols-[7.5rem_minmax(0,1fr)_auto] items-center gap-x-3 border-b border-border max-xs:grid-cols-[6.25rem_minmax(0,1fr)_auto]",
        "transition-colors duration-150 motion-reduce:transition-none",
      )}
      data-field={id}
      data-changed={changed || undefined}
      data-invalid={error ? true : undefined}
    >
      <span
        className={cx(
          "flex min-h-11 items-center gap-2 self-start text-ui [&>svg]:shrink-0",
          error ? "text-danger" : changed ? "text-ink" : "text-muted",
        )}
        aria-hidden="true"
      >
        {icon}
        {label}
      </span>
      <div className="min-w-0">{children}</div>
      <div className="flex min-h-11 items-center self-start">
        {changed && <RevertButton id={id} className="-mr-1.5" />}
      </div>
      {error && (
        <div className="col-start-2 col-end-4 -mt-1">
          <FieldError id={id} error={error} />
        </div>
      )}
    </div>
  );
}

/** What's wrong with a field, once it's time to say. */
export const useFieldError = (id: FieldId) => useFieldState(id)?.error;

/** Props tying a field to its error, once there is one to show. */
export function useInvalidProps(id: FieldId) {
  const state = useFieldState(id);
  return state?.error
    ? { "aria-invalid": true, "aria-describedby": `field-${id}-error` }
    : {};
}

const plainList = (items: string[]) =>
  items.length > 1
    ? `${items.slice(0, -1).join(", ")} og ${items.at(-1)}`
    : (items[0] ?? "");

const dockSize = "min-h-10 shrink-0 rounded-xl text-sm whitespace-nowrap pointer-coarse:min-h-11";
export const primaryDockButton = filledButton(primaryTone, cx(dockSize, "px-4"));
export const quietDockButton = button(
  "border border-transparent text-muted hover:bg-ink/[0.05] hover:text-ink",
  cx(dockSize, "px-3"),
);
const dangerDockButton = filledButton(dangerTone, cx(dockSize, "px-4"));
/** A status that jumps to the first field needing attention. */
const dockProblem = cx(
  "inline-flex min-h-10 min-w-0 items-center gap-2 rounded-xl px-2.5 text-ui font-medium text-danger",
  "hover:bg-danger-soft pointer-coarse:min-h-11 [&>svg]:shrink-0",
);

/**
 * Floats over the end of a form, out of the page's way: a card with what
 * there is to say on the left and the actions on the right, its tray of
 * changes unfolding above them.
 */
function Dock({
  label,
  stage,
  tray,
  trayId,
  children,
}: {
  label: string;
  stage: string;
  tray?: ReactNode;
  trayId?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cx(
        "pointer-events-none sticky bottom-0 z-30 mt-auto px-3 pt-8 pb-[calc(12px+env(safe-area-inset-bottom))] md:px-4",
      )}
      data-base-ui-swipe-ignore
    >
      {/* The page passes under a blur at the bottom edge, as under a
          header: from the dock's foot to the gap above it, so the dock
          stands clear of the text running on behind it. Inside the
          scroller, so already clear of its scrollbar. */}
      <EdgeBlur edge="bottom" shown flush className="inset-y-0 [--edge-in:1]" />
      <div
        className="pointer-events-auto relative mx-auto max-w-xl overflow-hidden rounded-2xl border border-border bg-surface shadow-float dark:border-border-strong"
        role="region"
        aria-label={label}
        data-stage={stage}
        data-edit-dock=""
      >
        {trayId && (
          <div
            id={trayId}
            className={cx(
              "grid transition-[grid-template-rows,opacity] duration-250 ease-out-soft motion-reduce:transition-none",
              tray ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
            )}
            inert={!tray}
          >
            <div className="min-h-0 overflow-hidden">
              {tray && <div className="border-b border-border">{tray}</div>}
            </div>
          </div>
        )}
        <div
          key={stage}
          className="flex min-h-14 items-center gap-1 py-2 pr-2 pl-2 motion-safe:animate-preview-in pointer-coarse:min-h-15"
        >
          {children}
        </div>
      </div>
    </div>
  );
}

export type EditStage = "edit" | "review" | "discard";

/**
 * Floats under a project being edited: how many changes, Forkast and Lagre.
 * The count opens a tray listing each change, old beside new, to adjust or
 * revert. A moderator's Lagre saves at once; a member's Send opens the tray
 * for a note to the moderators, and sends from there.
 */
export function EditBar({
  stage,
  saving,
  onStage,
  onConfirm,
  onDiscard,
  suggestion,
}: {
  stage: EditStage;
  saving: boolean;
  onStage: (stage: EditStage) => void;
  onConfirm: () => void;
  onDiscard: () => void;
  /** Members send their changes as a suggestion, with an optional note. */
  suggestion?: { note: string; onNote: (note: string) => void };
}) {
  const edit = useProjectEdit();
  const trayId = useId();
  const title = useProjectTitle();
  if (!edit) return null;
  const { changed } = edit;
  const invalid = invalidFields(edit.draft);
  const count = plural(changed.length, "endring", "endringer");
  const reviewing = stage === "review" && changed.length > 0;
  const blocked = invalid.length > 0 || edit.uploading;

  const tray = reviewing && (
    <div className="px-2 pt-2 pb-2.5">
      {suggestion && (
        <div className="px-2.5 pt-1.5 pb-2">
          <h2 className="text-item">Foreslå {count}</h2>
          <p className="mt-0.5 text-xs leading-normal text-muted">
            En moderator ser over før noe endres.
          </p>
        </div>
      )}
      <ul
        className="max-h-[min(40dvh,320px)] overflow-y-auto overscroll-contain scroller"
        aria-label="Endringer"
      >
        {changed.map((id) => (
          <li key={id} className="flex items-start gap-1 rounded-xl py-1.5 pr-1 pl-2.5 hover:bg-ink/[0.03]">
            <button
              type="button"
              className="min-w-0 flex-1 rounded-lg py-0.5 text-left"
              aria-label={`Gå til ${fields[id].label.toLowerCase()}`}
              onClick={() => {
                onStage("edit");
                requestAnimationFrame(() => focusField(id));
              }}
            >
              <span className="block text-xs leading-normal font-medium text-muted">
                {fields[id].label}
              </span>
              <span className="mt-0.5 flex flex-col gap-0.5 text-ui leading-snug wrap-anywhere">
                <del className="text-muted decoration-muted/50">
                  {fields[id].show(edit.original, title)}
                </del>
                <ins className="flex items-baseline gap-1.5 font-medium text-ink no-underline">
                  <ArrowRight
                    size={12}
                    className="shrink-0 translate-y-px self-center text-accent"
                    aria-label="til"
                  />
                  <span className="min-w-0">{fields[id].show(finalize(edit.draft), title)}</span>
                </ins>
              </span>
            </button>
            <RevertButton id={id} />
          </li>
        ))}
      </ul>
      {suggestion && (
        <textarea
          className={cx(
            "mx-0.5 mt-2 block field-sizing-content max-h-40 min-h-11 w-[calc(100%-4px)] resize-none rounded-xl bg-surface-muted px-3 py-2.5 text-ui text-ink outline-none max-md:text-base",
            "placeholder:text-muted focus:ring-3 focus:ring-accent/12",
          )}
          aria-label="Merknad"
          placeholder="Merknad til moderator (valgfritt)"
          maxLength={500}
          rows={1}
          value={suggestion.note}
          onChange={(event) => suggestion.onNote(event.target.value)}
        />
      )}
    </div>
  );

  return (
    <Dock
      label="Redigering"
      stage={reviewing ? "review" : stage}
      tray={tray}
      trayId={trayId}
    >
      {stage === "discard" ? (
        <>
          <p className="mr-auto min-w-0 truncate pl-2 text-sm font-medium text-ink">
            Forkaste {count}?
          </p>
          <button
            type="button"
            className={quietDockButton}
            onClick={() => onStage("edit")}
          >
            Behold
          </button>
          <button type="button" className={dangerDockButton} onClick={onDiscard}>
            Forkast
          </button>
        </>
      ) : (
        <>
          <div className="mr-auto flex min-w-0" role="status">
            {invalid.length ? (
              <button
                type="button"
                className={dockProblem}
                onClick={() => focusField(invalid[0])}
              >
                <AlertCircle size={16} aria-hidden="true" />
                <span className="truncate">
                  {plural(invalid.length, "felt", "felter")} må rettes
                </span>
              </button>
            ) : changed.length ? (
              <button
                type="button"
                className="group inline-flex min-h-10 min-w-0 items-center gap-2 rounded-xl pr-2.5 pl-1.5 text-sm font-medium text-ink hover:bg-ink/[0.05] pointer-coarse:min-h-11"
                aria-expanded={reviewing}
                aria-controls={trayId}
                onClick={() => onStage(reviewing ? "edit" : "review")}
              >
                <span
                  key={changed.length}
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-on-accent tabular-nums motion-safe:animate-preview-in"
                >
                  {changed.length}
                </span>{" "}
                <span className="truncate">
                  {changed.length === 1 ? "endring" : "endringer"}
                </span>
                <ChevronUp
                  size={16}
                  className="shrink-0 text-muted transition-transform duration-250 ease-out-soft group-aria-expanded:rotate-180 motion-reduce:transition-none"
                  aria-hidden="true"
                />
              </button>
            ) : (
              <p className="truncate pl-2 text-sm text-muted">Ingen endringer</p>
            )}
          </div>
          {changed.length ? (
            <button
              type="button"
              className={quietDockButton}
              onClick={() => onStage("discard")}
            >
              Forkast
            </button>
          ) : (
            <button type="button" className={quietDockButton} onClick={onDiscard}>
              Avbryt
            </button>
          )}
          <button
            type="button"
            className={primaryDockButton}
            disabled={!changed.length || blocked || saving}
            onClick={() =>
              suggestion && !reviewing ? onStage("review") : onConfirm()
            }
          >
            {suggestion
              ? saving
                ? "Sender …"
                : reviewing
                  ? "Send forslag"
                  : "Send"
              : saving
                ? "Lagrer …"
                : "Lagre"}
          </button>
        </>
      )}
    </Dock>
  );
}

/** What a new project can't be without, in the order the ring fills. */
const required: FieldId[] = ["title", "categories", "place", "geometry"];

/** How much of what's required is in place, as a ring that closes. */
function ProgressRing({ done, total }: { done: number; total: number }) {
  const complete = done === total;
  const r = 9;
  const length = 2 * Math.PI * r;
  return (
    <span className="relative inline-flex size-6 shrink-0 items-center justify-center" aria-hidden="true">
      <svg viewBox="0 0 24 24" className="absolute inset-0 -rotate-90">
        <circle cx="12" cy="12" r={r} fill="none" strokeWidth="2.5" className="stroke-ink/10" />
        <circle
          cx="12"
          cy="12"
          r={r}
          fill="none"
          strokeWidth="2.5"
          strokeLinecap="round"
          className="stroke-accent transition-[stroke-dashoffset] duration-450 ease-out-soft motion-reduce:transition-none"
          strokeDasharray={length}
          strokeDashoffset={length * (1 - done / total)}
        />
      </svg>
      <span
        className={cx(
          "inline-flex size-6 items-center justify-center rounded-full bg-accent text-on-accent",
          "transition-[opacity,transform] duration-250 ease-out-soft motion-reduce:transition-none",
          complete ? "scale-100 opacity-100" : "scale-50 opacity-0",
        )}
      >
        <Check size={14} />
      </span>
    </span>
  );
}

/**
 * Floats under a new project: a ring of what's required filling in, what's
 * still to do (pressed, it goes there), Avbryt and the one action.
 */
export function CreateBar({
  discarding,
  saving,
  saveError,
  suggest,
  onFocusField,
  onKeep,
  onDiscard,
  onCancel,
}: {
  discarding: boolean;
  saving: boolean;
  saveError: string;
  suggest: boolean;
  onFocusField: (id: FieldId) => void;
  onKeep: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}) {
  const edit = useProjectEdit();
  if (!edit) return null;
  const invalid = invalidFields(edit.draft);
  const missing = required.filter((id) => invalid.includes(id));
  const other = invalid.filter((id) => !required.includes(id));
  return (
    <Dock label="Nytt prosjekt" stage={discarding ? "discard" : "edit"}>
      {discarding ? (
        <>
          <p className="mr-auto min-w-0 truncate pl-2 text-sm font-medium text-ink">
            Forkaste utkastet?
          </p>
          <button type="button" className={quietDockButton} onClick={onKeep}>
            Behold
          </button>
          <button type="button" className={dangerDockButton} onClick={onDiscard}>
            Forkast
          </button>
        </>
      ) : (
        <>
          <div className="mr-auto flex min-w-0" role="status">
            {saveError ? (
              <p className="flex min-w-0 items-center gap-2 pl-2 text-ui font-medium text-danger [&>svg]:shrink-0">
                <AlertCircle size={16} aria-hidden="true" />
                <span className="truncate">{saveError}</span>
              </p>
            ) : missing.length ? (
              <button
                type="button"
                className="inline-flex min-h-10 min-w-0 items-center gap-2.5 rounded-xl pr-2.5 pl-1.5 text-ui hover:bg-ink/[0.05] pointer-coarse:min-h-11"
                onClick={() => onFocusField(missing[0])}
              >
                <ProgressRing done={required.length - missing.length} total={required.length} />
                <span className="line-clamp-2 min-w-0 text-left leading-snug text-muted">
                  Gjenstår{" "}
                  <span className="font-medium text-ink">
                    {plainList(missing.map((id) => fields[id].label.toLowerCase()))}
                  </span>
                </span>
              </button>
            ) : other.length ? (
              <button
                type="button"
                className={dockProblem}
                onClick={() => onFocusField(other[0])}
              >
                <AlertCircle size={16} aria-hidden="true" />
                <span className="truncate">
                  {plural(other.length, "felt", "felter")} må rettes
                </span>
              </button>
            ) : (
              <p className="flex min-w-0 items-center gap-2.5 pl-1.5 text-ui font-medium text-ink">
                <ProgressRing done={required.length} total={required.length} />
                <span className="truncate">
                  {suggest ? "Klar til å sendes" : "Klar til å legges ut"}
                </span>
              </p>
            )}
          </div>
          {/* Phones close it from the header's ✕; the status needs the room. */}
          <button type="button" className={cx(quietDockButton, "max-md:hidden")} onClick={onCancel}>
            Avbryt
          </button>
          <button
            type="submit"
            className={primaryDockButton}
            disabled={saving || edit.uploading}
          >
            {saving
              ? suggest
                ? "Sender …"
                : "Lagrer …"
              : suggest
                ? "Send forslag"
                : "Legg til prosjekt"}
          </button>
        </>
      )}
    </Dock>
  );
}
