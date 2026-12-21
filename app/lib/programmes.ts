import {
  centroid,
  datePeriod,
  dateTime,
  finishYear,
  type ListStep,
  type Point,
  type ListProject,
  type Project,
  type Status,
  statusOrder,
} from "./data";
import { projectPoints } from "./project-filters";
import { finishIndex, nowIndex, standing } from "./timeline";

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

/** When a section starts: its first dated step, else when it's done. */
function startOf(project: ListProject) {
  const first = project.timeline.find(
    (step) => step.date && step.phase !== "completed",
  );
  if (first?.date) return datePeriod(first.date)[0];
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
  // Its way, the usual one: each phase from the first section to go into
  // it (a section set aside is no proposal made), Ferdig when the last is
  // done, "Nå" where its sections put it.
  const first = (phase: Status) =>
    ordered
      .flatMap((section) =>
        section.timeline.flatMap((step) =>
          step.phase === phase && !step.shelved && step.date ? [step.date] : [],
        ),
      )
      .sort((a, b) => datePeriod(a)[0] - datePeriod(b)[0])[0];
  // Done or due once every section says when (see `finishOf`).
  const finish = status === "proposed" ? undefined : finishOf(ordered) || undefined;
  const timeline: ListStep[] = statusOrder.map((phase) => {
    const date = phase === "completed" ? finish : first(phase);
    return {
      id: phase,
      phase,
      ...(date && { date }),
      ...(phase === status && { now: true as const }),
    };
  });
  return {
    ...base,
    timeline,
    ...standing(timeline),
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
 * programmes, the list does too. Worked out once per list, the same list
 * read again giving the same list back, so what's memoized per list after
 * it (`perList` in `lib/memo.ts`) holds across renders and requests.
 */
export function withProgrammes<P extends ListProject>(projects: P[]): P[] {
  let read = readLists.get(projects) as P[] | undefined;
  if (!read) readLists.set(projects, (read = readProgrammes(projects)));
  return read;
}
const readLists = new WeakMap<object, ListProject[]>();

function readProgrammes<P extends ListProject>(projects: P[]): P[] {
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

/** A stretch of a section's timeline in one step, in ms. */
export type PhaseSpan = {
  phase: Status;
  /** Its step's place in the timeline. */
  index: number;
  /** A proposal set aside. */
  shelved?: boolean;
  from: number;
  to: number;
  /** Whether each end is a date of the timeline's, not worked out. */
  dated: { from: boolean; to: boolean };
  /** The one it's in, with no end known. */
  running?: boolean;
};

/**
 * A section's steps as stretches of time, as they stand at `now`: each from
 * its start to the next step's (a building to when it's done).
 *
 * What it has been through happened: a step it has come to with no date is
 * placed evenly between those around it that have one (now, after the last),
 * the one it's in runs up to now, and one still ahead starts no sooner than
 * now, however long ago it was due. A step before any date, one ahead with
 * none, and one with nothing to end it have no stretch. When it was done is
 * `done`, when it's due `due`, neither on the wrong side of now.
 */
export function phaseSpans(
  project: ListProject,
  now: number,
): { spans: PhaseSpan[]; done?: number; due?: number } {
  const steps = project.timeline;
  const current = nowIndex(steps);
  // Where each step falls: a start at its beginning, Ferdig midway.
  const written = steps.map(({ phase, date }) =>
    date ? (phase === "completed" ? dateTime(date) : datePeriod(date)[0]) : undefined,
  );
  const reached = written.slice(0, current + 1);
  const at = written.map((time, index) => {
    if (time !== undefined)
      return index <= current ? Math.min(time, now) : Math.max(time, now);
    // Ahead with no date, or done and no one says when.
    if (index > current || steps[index].phase === "completed") return undefined;
    const before = reached.findLastIndex((other, i) => i < index && other !== undefined);
    if (before < 0) return undefined;
    const next = reached.findIndex((other, i) => i > index && other !== undefined);
    const after = next < 0 ? current + 1 : next;
    const start = Math.min(reached[before]!, now);
    const end = next < 0 ? now : Math.min(reached[next]!, now);
    return start + ((end - start) * (index - before)) / (after - before);
  });
  const dated = (index: number) => written[index] !== undefined && at[index] === written[index];
  const spans: PhaseSpan[] = [];
  steps.forEach((step, index) => {
    const from = at[index];
    if (from === undefined || step.phase === "completed") return;
    const next = at.findIndex((time, i) => i > index && time !== undefined);
    const running = index === current && (next < 0 || !dated(next));
    const to = next < 0 ? (running ? now : undefined) : at[next];
    if (to === undefined || to <= from) return;
    spans.push({
      phase: step.phase,
      index,
      ...(step.shelved && { shelved: true }),
      from,
      to,
      dated: { from: dated(index), to: next >= 0 && dated(next) },
      ...(running && { running }),
    });
  });
  const finish = finishIndex(steps);
  const end = finish < 0 ? undefined : at[finish];
  return project.status === "completed" ? { spans, done: end } : { spans, due: end };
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
  // Its "Nå" step's date: when its first section went into that phase.
  const date = project.timeline[nowIndex(project.timeline)]?.date;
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
