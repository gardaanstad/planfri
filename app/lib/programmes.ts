import {
  centroid,
  datedPhases,
  datePeriod,
  dateTime,
  finishYear,
  type PhaseDates,
  type Point,
  type ListProject,
  type Project,
  type Status,
  statusOrder,
} from "./data";
import { projectPoints } from "./project-filters";

/*
 * Programmes and their sections. A programme (InterCity on Vestfoldbanen,
 * E39 without ferries) is a project of its own kind: its own title,
 * description, developer, link and categories, but no drawing. It lists its
 * sections, in order, in `sections`: the one place membership is stored.
 * Each section's `partOf` is read off that list, so the two never disagree;
 * a project is a section of one programme at most. Where a programme stands
 * (its status, years and place) is read off its sections each time projects
 * are read, so it never goes stale as they change.
 */

/** When a section starts: its first dated phase, else when it's done. */
function startOf(project: ListProject) {
  for (const phase of datedPhases) {
    const date = project.phaseDates?.[phase];
    if (date) return datePeriod(date)[0];
  }
  const year = finishYear(project);
  return year ? datePeriod(year)[0] : Infinity;
}

/**
 * Which programme lists each project, by id. A project two programmes list
 * (which saving never leaves) belongs to the first; a programme or a project
 * that's gone is no one's section.
 */
export function membership(projects: ListProject[]) {
  const byId = new Map(projects.map((project) => [project.id, project]));
  const owner = new Map<string, string>();
  for (const programme of projects)
    if (programme.programme)
      for (const id of programme.sections ?? []) {
        const section = byId.get(id);
        if (section && !section.programme && !owner.has(id))
          owner.set(id, programme.id);
      }
  return owner;
}

/**
 * Where a programme stands, from its sections: done once all are, under
 * construction while any is being built (or some are done and others not),
 * planned while any is, else proposed.
 */
export function programmeStatus(sections: ListProject[]): Status {
  const statuses = sections.map((section) => section.status);
  if (statuses.every((status) => status === "completed")) return "completed";
  if (statuses.some((status) => status === "construction" || status === "completed"))
    return "construction";
  if (statuses.includes("planned")) return "planned";
  return "proposed";
}

/** The year the last section that says is done or due, if any. */
function lastYear(sections: ListProject[]) {
  return sections
    .map((section) => finishYear(section))
    .filter((year) => /^\d{4}$/.test(year))
    .sort()
    .at(-1);
}

/**
 * When a programme is done or due: when its last section is, once every
 * section says. While any doesn't, nothing can say when all of it is.
 */
function finishOf(sections: ListProject[]) {
  return sections.every((section) => finishYear(section))
    ? (lastYear(sections) ?? "")
    : "";
}

/** A programme as read: where it stands taken from its sections, in order. */
function withSections<P extends ListProject>(programme: P, ordered: P[]): P {
  const base = {
    ...programme,
    partOf: undefined,
    sections: ordered.map((section) => section.id),
  };
  if (!ordered.length) return base;
  const status = programmeStatus(ordered);
  const phaseDates: PhaseDates = {};
  for (const phase of datedPhases) {
    const first = ordered
      .map((section) => section.phaseDates?.[phase])
      .filter((date): date is string => Boolean(date))
      .sort((a, b) => datePeriod(a)[0] - datePeriod(b)[0])[0];
    if (first) phaseDates[phase] = first;
  }
  return {
    ...base,
    status,
    shelved: undefined,
    year: status === "proposed" ? "" : finishOf(ordered),
    phaseDates,
    skippedPhases: undefined,
    nowAt: undefined,
    center: centroid(ordered.map((section) => section.center)),
  };
}

// A section as read, kept while neither it nor its programme changes, so
// the map doesn't redraw it on every read.
const readSections = new WeakMap<ListProject, ListProject>();
function asSection<P extends ListProject>(project: P, partOf: string | undefined): P {
  if (project.partOf === partOf) return project;
  const held = readSections.get(project);
  if (held && held.partOf === partOf) return held as P;
  const read = { ...project, partOf };
  readSections.set(project, read);
  return read;
}

/**
 * The projects as read: each section with the programme that lists it, each
 * programme with its sections (those that are there, in its order) and its
 * standing read off them. Unchanged projects keep their reference; with no
 * programmes, the list does too.
 */
export function withProgrammes<P extends ListProject>(projects: P[]): P[] {
  if (!projects.some((project) => project.programme || project.partOf))
    return projects;
  const owner = membership(projects);
  const byId = new Map(projects.map((project) => [project.id, project]));
  return projects.map((project) => {
    if (!project.programme) return asSection(project, owner.get(project.id));
    const ordered = (project.sections ?? [])
      .filter((id) => owner.get(id) === project.id)
      .map((id) => asSection(byId.get(id)!, project.id));
    return withSections(project, ordered);
  });
}

/** A programme's sections, in order; none for another project. */
export function sectionsOf<P extends ListProject>(project: ListProject | undefined, projects: P[]) {
  if (!project?.programme || !project.sections?.length) return [];
  const byId = new Map(projects.map((item) => [item.id, item]));
  return project.sections
    .map((id) => byId.get(id))
    .filter((section): section is P => Boolean(section));
}

/** The programme a section belongs to, if it's there. */
export function programmeOf<P extends ListProject>(project: ListProject, projects: P[]) {
  if (!project.partOf || project.programme) return undefined;
  return projects.find((item) => item.id === project.partOf && item.programme);
}

/**
 * The projects it hangs together with, either way round: those it names,
 * and those that name it.
 */
export function relatedOf<P extends ListProject>(project: ListProject, projects: P[]) {
  const named = new Set(project.related ?? []);
  return projects.filter(
    (item) =>
      item.id !== project.id &&
      (named.has(item.id) || item.related?.includes(project.id)),
  );
}

/** The points that frame a project, or all of a programme's sections. */
export function framePoints(project: ListProject, projects: ListProject[]): Point[] {
  const sections = sectionsOf(project, projects);
  return sections.length ? sections.flatMap(projectPoints) : projectPoints(project);
}

/** A stretch of a section's timeline in one phase, in ms. */
export type PhaseSpan = { phase: Status; from: number; to: number };

/**
 * A section's phases as stretches of time: each from its start to the next
 * phase's, construction to when it's done, the phase it's in up to now. A
 * phase with no start, or none to end it, has no stretch; a finished
 * section's end is `done`.
 */
export function phaseSpans(
  project: ListProject,
  now: number,
): { spans: PhaseSpan[]; done?: number } {
  const finish = finishYear(project);
  const done = finish ? dateTime(finish) : undefined;
  const current = statusOrder.indexOf(project.status);
  const starts = datedPhases
    .map((phase) => {
      const date = project.phaseDates?.[phase];
      return date ? { phase, at: datePeriod(date)[0] } : undefined;
    })
    .filter((start): start is { phase: Status & (typeof datedPhases)[number]; at: number } =>
      Boolean(start),
    );
  const spans: PhaseSpan[] = [];
  starts.forEach(({ phase, at }, index) => {
    const next = starts[index + 1]?.at;
    const to =
      next ??
      (phase === "construction" && done !== undefined
        ? done
        : statusOrder.indexOf(phase) === current
          ? Math.max(now, at)
          : undefined);
    if (to !== undefined && to > at) spans.push({ phase, from: at, to });
  });
  return { spans, done: project.status === "completed" ? done : undefined };
}

/**
 * For a programme with no year it's done (a section says none): the year
 * its first section entered the phase it's in, "Under bygging siden 2020",
 * once that year has come. None for a finished programme, another project,
 * or a phase with no date.
 */
export function programmeSince(project: ListProject, now = Date.now()) {
  const { status } = project;
  if (!project.programme || finishYear(project) || status === "completed") return undefined;
  const date = project.phaseDates?.[status];
  const start = date ? datePeriod(date)[0] : Infinity;
  return start <= now ? String(new Date(start).getUTCFullYear()) : undefined;
}

/** What a programme's sections add up to: their budgets and their span. */
export function programmeTotals(sections: ListProject[]) {
  const budgets = sections
    .map((section) => section.budget)
    .filter((budget): budget is number => budget !== undefined);
  const starts = sections
    .map((section) => startOf(section))
    .filter(Number.isFinite);
  const first = starts.length ? new Date(Math.min(...starts)).getUTCFullYear() : undefined;
  return {
    budget: budgets.reduce((sum, budget) => sum + budget, 0),
    /** Sections with no budget given. */
    unbudgeted: sections.length - budgets.length,
    first: first === undefined ? undefined : String(first),
    last: lastYear(sections),
    /** Sections with no year they're done or due. */
    undated: sections.filter((section) => !finishYear(section)).length,
  };
}

/** A programme's own budget, else what its sections' add up to, if any. */
export function programmeBudget(project: ListProject, sections: ListProject[]) {
  return (
    project.budget ??
    (sections.length ? programmeTotals(sections).budget || undefined : undefined)
  );
}

/**
 * The other programmes that change when `project` is saved with its
 * membership: for a programme, those losing a section it now lists; for
 * another project, the programme its `partOf` names gaining it at the end,
 * and any other listing it losing it. `programmes` are as stored.
 */
export function membershipChanges(project: Project, programmes: Project[]) {
  const changed: Project[] = [];
  for (const other of programmes) {
    if (other.id === project.id) continue;
    const listed = other.sections ?? [];
    const sections = project.programme
      ? listed.filter((id) => !project.sections?.includes(id))
      : other.id === project.partOf
        ? listed.includes(project.id)
          ? listed
          : [...listed, project.id]
        : listed.filter((id) => id !== project.id);
    if (sections.join() !== listed.join()) changed.push({ ...other, sections });
  }
  return changed;
}
