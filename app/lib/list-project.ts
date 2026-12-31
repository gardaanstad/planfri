/**
 * The explorer's list form of a project, and its full record.
 *
 * Every explorer page reads every project as it loads, from an address of
 * their own that a hash of them names (`/api/projects?v=`, in the form
 * `lib/project-wire.ts` gives them), and again whenever the community's
 * poll names another: the list, the map, the filters and the sorts read
 * them all at once. What only a project's own page reads (its
 * description past a card's lede, its link and sources, where its steps'
 * dates are from, what its updates say) is left out of that form and loads as the project opens, from
 * `/api/projects/<id>` (see `components/community-provider.tsx`). A
 * project's page renders with its record in the page's data.
 *
 * `rev` names the record a list project was cut from: it moves whenever
 * anything in the record does, so a record held is kept until it does.
 */
import {
  recordOnly,
  type ListProject,
  type ListStep,
  type ListUpdate,
  type PhaseStep,
  type Project,
  type ProjectUpdate,
} from "./data";

/** Past what two lines of a card show, at any width it has. */
const ledeLength = 240;

/** The description's first line, cut short at a word: what a card shows. */
export function ledeOf(description: string) {
  const first = description.trim().split("\n")[0].trim();
  if (first.length <= ledeLength) return first;
  const cut = first.slice(0, ledeLength);
  return `${cut.slice(0, cut.lastIndexOf(" ") + 1 || ledeLength).trimEnd()} …`;
}

/** A project as the list carries it; `rev` names its record, `developerLogo` is its developer's. */
export function listProject(project: Project, rev?: string, developerLogo?: string): ListProject {
  const list: ListProject & Partial<Pick<Project, (typeof recordOnly)[number]>> = {
    ...project,
    ...(rev && { rev }),
    ...(developerLogo && { developerLogo }),
    timeline: project.timeline.map((step) => {
      const listed: ListStep & Partial<PhaseStep> = { ...step };
      delete listed.source;
      return listed;
    }),
    updates: project.updates.map((update) => {
      const listed: ListUpdate & Partial<ProjectUpdate> = { ...update };
      delete listed.body;
      delete listed.sourceUrl;
      if (update.body) listed.told = true;
      return listed;
    }),
  };
  for (const key of recordOnly) delete list[key];
  const lede = ledeOf(project.description);
  if (lede) list.lede = lede;
  return list;
}

/** Whether it's a full record, not the list's form of one. */
export const isRecord = (project: ListProject | Project): project is Project =>
  "description" in project;

/** The lede a card shows, from a list project or a record. */
export const projectLede = (project: ListProject | Project) =>
  isRecord(project) ? ledeOf(project.description) : (project.lede ?? "");

/**
 * The record laid under the list project it opened from: what the list
 * reads off others (a programme's standing, a section's programme) stays
 * as the list has it, its steps with the record's sources.
 */
export function withRecord(list: ListProject, record: Project): Project {
  const sources = new Map(record.timeline.map((step) => [step.id, step.source]));
  const full: Project & Partial<ListProject> = {
    ...record,
    ...list,
    timeline: list.timeline.map((step) => {
      const source = sources.get(step.id);
      return source ? { ...step, source } : step;
    }),
    updates: record.updates,
    // Never the list's, which may have it roughly: what's edited is saved.
    geometry: record.geometry,
  };
  delete full.partial;
  delete full.lede;
  delete full.rev;
  delete full.developerLogo;
  return full;
}

/** Where a project's record is read; `rev` lets it be cached for good. */
export const recordUrl = (id: string, rev?: string) =>
  `/api/projects/${encodeURIComponent(id)}${rev ? `?rev=${encodeURIComponent(rev)}` : ""}`;
