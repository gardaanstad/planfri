/**
 * A project as the research skill writes it (`"planfri": 2`, see
 * `raw-input.ts`), the other way round: what Planfri has, every value with
 * its page, for an agent to correct in place rather than retype. Read back
 * with `readRawInput` over the project, it changes nothing
 * (`tests/logic/raw-input.test.ts`).
 *
 * `project` names the project it is, so the research script sends the file
 * as changes to it, and an event's `id` the event, so it can be corrected
 * too. Its own photos are listed, the cover first, each by
 * its address on `site` (a path without one), for research to add to and
 * order. Posts (news told in full) aren't research, and are left out, as
 * are the drawing (`drawing` names a new one) and a programme's timeline,
 * read off its sections.
 */
import { isConsultation } from "./consultations";
import { writeDrawing } from "./research-drawing";
import { writeSections } from "./research-sections";
import {
  formatBudget,
  isPost,
  type ListProject,
  ownPhotos,
  type Project,
  projectEvents,
  unknownDeveloper,
} from "./data";

export type ResearchJson = Record<string, unknown>;

const defined = (entries: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(entries).filter(
      ([, value]) =>
        value !== undefined &&
        value !== "" &&
        !(Array.isArray(value) && !value.length) &&
        !(value && typeof value === "object" && !Array.isArray(value) && !Object.keys(value).length),
    ),
  );

export function projectResearch(
  project: Project,
  /** The projects on Planfri, for the titles of those it names. */
  projects: Pick<ListProject, "id" | "title">[] = [],
  /** Planfri's address, so a photo's address opens; none leaves them paths. */
  site = "",
): ResearchJson {
  const title = (id: string) => projects.find((other) => other.id === id)?.title ?? id;
  const events = projectEvents(project).filter((update) => !isPost(update));
  const exactBudget = (kroner: number) => formatBudget(kroner, true);
  return defined({
    planfri: 2,
    project: project.id,
    programme: project.programme || undefined,
    title: project.title,
    categories: project.categories,
    city: project.city,
    district: project.district === project.city ? "" : project.district,
    // A programme's is read off its sections.
    timeline: project.programme ? undefined : project.timeline.map((step) =>
      defined({
        phase: step.shelved ? "shelved" : step.phase,
        date: step.date,
        source: step.source,
        now: step.now,
      }),
    ),
    events: events
      .filter((update) => !isConsultation(update))
      .map((update) =>
        defined({
          id: update.id,
          date: update.date,
          title: update.title,
          body: update.body,
          source: update.sourceUrl,
        }),
      ),
    consultations: events.filter(isConsultation).map((update) =>
      defined({
        title: update.title,
        opened: update.date,
        deadline: update.consultation.deadline,
        by: update.consultation.by,
        url: update.sourceUrl,
        body: update.body,
      }),
    ),
    sources: defined({
      description: project.descriptionSource,
      budget: project.budgetSource,
      developer: project.developerSource,
      plans: project.plansSource,
    }),
    description: project.description,
    developer: project.developer === unknownDeveloper ? "" : project.developer,
    budget: project.budget === undefined ? undefined : exactBudget(project.budget),
    plans: project.plans,
    estimates: defined({
      budget: project.budgetEstimates?.map((estimate) => ({
        ...estimate,
        value: exactBudget(estimate.value),
      })),
      completed: project.yearEstimates,
    }),
    website: project.website,
    partOf: project.partOf && title(project.partOf),
    sections: project.sections?.map(title),
    related: project.related?.map(title),
    crossSections: writeSections(project.crossSections),
    mapDrawing: writeDrawing(project.mapDrawing),
    photos: ownPhotos(project).map((photo, index) =>
      defined({
        url: photo.src.startsWith("/") ? `${site}${photo.src}` : photo.src,
        source: photo.source,
        credit: photo.credit,
        date: photo.date,
        // The cover's is the project's title.
        alt: index ? photo.alt : undefined,
      }),
    ),
  });
}

/** A cross-section over several lines, a key a line: its strips are many. */
const formatSection = (section: object) =>
  `{\n${Object.entries(section).map(([key, value]) => `      ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(",\n")}\n    }`;

/** A map drawing with an element a line. */
const formatDrawing = (drawing: object) =>
  `{\n${Object.entries(drawing).map(([key, value]) => `    ${JSON.stringify(key)}: ${Array.isArray(value) && value.some((item) => item && typeof item === "object") ? `[\n${value.map((item) => `      ${JSON.stringify(item)}`).join(",\n")}\n    ]` : JSON.stringify(value)}`).join(",\n")}\n  }`;

/**
 * Research as text, short to read and to change: a key a line, and each
 * step, event or other item of a list on a line of its own. A key with
 * nothing in it is left out, as JSON has it.
 */
export function formatResearch(research: ResearchJson) {
  const lines = Object.entries(research).filter(([, value]) => value !== undefined).map(([key, value]) => {
    const format = key === "crossSections" ? formatSection : JSON.stringify;
    const items =
      Array.isArray(value) && value.some((item) => item && typeof item === "object")
        ? `[\n${value.map((item) => `    ${format(item)}`).join(",\n")}\n  ]`
        : key === "mapDrawing" && value && typeof value === "object"
          ? formatDrawing(value)
          : JSON.stringify(value);
    return `  ${JSON.stringify(key)}: ${items}`;
  });
  return `{\n${lines.join(",\n")}\n}\n`;
}
