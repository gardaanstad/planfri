import {
  categoryLabels,
  type Category,
  finishYear,
  formatBudget,
  formatDateYear,
  formatEventDate,
  formatPhaseDate,
  isPost,
  type Project,
  projectEvents,
  projectHref,
  projectPlace,
  projectPosts,
  unknownDeveloper,
} from "./data";
import { armSummary, hasJunctionLayout, junctionName, junctionSummary, roadSummary } from "./junction";
import { type Lane, deckSummary, hasLayout, kindLabel, layoutOf, sectionLetter, totalText, widthText } from "./street";
import {
  budgetDrift,
  budgetDriftText,
  type Drift,
  figureDate,
  yearDrift,
  yearDriftText,
} from "./drift";
import { consultationState, formatDay } from "./consultations";
import { categoryHref, placeHref, placesOf } from "./landing";
import { type Developer, developerHref } from "./developers";
import { type Plan, planHref, projectPlans } from "./plans";
import {
  openDataFormats,
  openDataGeometry,
  openDataLicence,
  openDataRecord,
} from "./open-data";
import type { Place } from "./places";
import { programmeOf, programmeTotals, relatedOf, sectionsOf } from "./programmes";
import { firstDate, nowIndex, stepLabels } from "./timeline";
import { shareFacts, shareStatus, siteDescription, siteName } from "./share";

/**
 * Planfri as plain Markdown, for AI agents and other programs that read
 * text rather than pages: a project's page (`/prosjekt/<id>.md`), and
 * `/llms.txt` with what the site is and where everything is. The same
 * facts the pages show anyone; comments only counted, photos left out, as
 * the open data leaves them.
 */

/** A project's page as Markdown: its address with `.md`. */
export const markdownHref = (project: Pick<Project, "id" | "slug">) =>
  `${projectHref(project.id, project.slug)}.md`;

const absolute = (site: string, path: string) => new URL(path, site).href;

/** A value YAML reads as written: JSON is YAML. */
const yaml = (value: unknown) => JSON.stringify(value);

function frontMatter(fields: Record<string, unknown>) {
  const lines = Object.entries(fields)
    .filter(([, value]) =>
      Array.isArray(value) ? value.length > 0 : value !== undefined && value !== "" && value !== null,
    )
    .map(([key, value]) => `${key}: ${yaml(value)}`);
  return ["---", ...lines, "---"].join("\n");
}

/** Text as one Markdown table cell. */
const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");

/** A link's text, with what would end it escaped. */
const linkText = (text: string) => text.replace(/([[\]])/g, "\\$1");

function link(text: string, url: string) {
  return `[${linkText(text)}](${url})`;
}

/** "Under bygging · ferdig 2029 · 4,2 mrd. kr" */
const factsLine = (project: Project) => shareFacts(project).join(" · ");

/** A project in a list of others: its link and facts. */
function projectItem(project: Project, site: string) {
  return `- ${link(project.title, absolute(site, markdownHref(project)))}: ${factsLine(project)}, ${projectPlace(project)}`;
}

function driftLines<T>(
  drift: Drift<T> | undefined,
  show: (value: T) => string,
) {
  if (!drift) return [];
  return drift.figures.map((figure) => {
    const source = figure.source ? ` (${figure.source})` : "";
    return `- ${figureDate(figure)}: ${show(figure.value)}${source}`;
  });
}

const developerOf = (project: Project) =>
  project.developer && project.developer !== unknownDeveloper ? project.developer : "";

/** The projects around a project, read from all of them. */
export type MarkdownContext = {
  site: string;
  projects: Project[];
  /** How many comments its discussion has. */
  comments: number;
  /** The day it is in Norway, for consultations still open: `2026-12-01`. */
  today: string;
};

/** A project's page as Markdown, front matter first. */
export function projectMarkdown(project: Project, context: MarkdownContext) {
  const { site, projects, comments, today } = context;
  const record = openDataRecord(project, site);
  const url = record.url;
  const programme = programmeOf(project, projects);
  const sections = sectionsOf(project, projects);
  const related = relatedOf(project, projects);
  const geometry = openDataGeometry(project);
  const budget = budgetDrift(project);
  const year = yearDrift(project);
  const finish = finishYear(project);
  const developer = developerOf(project);
  const places = placesOf(project);
  const labels = categoryLabels(project.categories);

  const out: string[] = [
    frontMatter({
      id: project.id,
      title: project.title,
      url,
      status: project.status,
      status_label: shareStatus(project),
      categories: labels,
      place: record.place,
      city: record.city,
      district: record.district,
      places: places.map((place) => place.name),
      developer,
      plans: projectPlans(project),
      budget_nok: project.budget,
      year: finish,
      proposed_from: firstDate(project.timeline, "proposed") || undefined,
      planned_from: firstDate(project.timeline, "planned") || undefined,
      construction_from: firstDate(project.timeline, "construction") || undefined,
      timeline: record.timeline,
      website: project.website,
      programme: project.programme || undefined,
      part_of: programme?.id,
      sections: sections.map((section) => section.id),
      related: related.map((item) => item.id),
      updated: project.updated,
      center: [record.lat, record.lng],
      geometry: geometry.type,
      geojson: `${absolute(site, openDataFormats.geojson.path)}?id=${encodeURIComponent(project.id)}`,
      licence: openDataLicence.name,
      attribution: openDataLicence.attribution,
    }),
    "",
    `# ${project.title}`,
    "",
    `${factsLine(project)}. ${labels.join(", ")} i ${projectPlace(project)}.`,
    "",
    "| | |",
    "| --- | --- |",
    `| Status | ${shareStatus(project)} |`,
    `| Sted | ${cell(projectPlace(project))} |`,
    `| Kategorier | ${cell(labels.join(", "))} |`,
  ];
  const source = (url: string | undefined) => (url ? ` (${link("kilde", url)})` : "");
  if (developer)
    out.push(
      `| Utvikler | ${link(cell(developer), absolute(site, developerHref(developer)))}${source(project.developerSource)} |`,
    );
  const plans = projectPlans(project);
  if (plans.length)
    out.push(
      `| Planer | ${plans.map((name) => link(cell(name), absolute(site, planHref(name)))).join(", ")}${source(project.plansSource)} |`,
    );
  if (project.budget) {
    const moved = budget && budgetDriftText(budget);
    out.push(
      `| Budsjett | ${formatBudget(project.budget)}${moved ? ` (${moved})` : ""}${source(project.budgetSource)} |`,
    );
  }
  if (finish) {
    const moved = year && yearDriftText(year);
    out.push(`| Ferdig | ${finish}${moved ? ` (${moved})` : ""} |`);
  }
  if (programme) out.push(`| Del av | ${cell(link(programme.title, absolute(site, markdownHref(programme))))} |`);
  if (project.website) out.push(`| Nettside | ${project.website} |`);
  out.push(`| Side på ${siteName} | ${url} |`);

  if (project.description.trim()) {
    out.push("", "## Om prosjektet", "", project.description.trim());
    if (project.descriptionSource) out.push("", `Kilde: ${project.descriptionSource}`);
  }

  // A street's sections: each layout's strips left to right, as seen along it.
  const cuts = (project.crossSections ?? []).filter(hasLayout);
  if (cuts.length) {
    out.push("", "## Gatesnitt");
    for (const [index, section] of cuts.entries()) {
      out.push("", `### Snitt ${sectionLetter(index)}${section.name ? `: ${section.name}` : ""}`, "");
      const strips = (lanes: readonly Lane[]) => lanes.map((lane) => `${kindLabel(lane).toLowerCase()} ${widthText(lane)}`).join(", ");
      for (const [label, side] of [["I dag", "before"], ["Planlagt", "after"]] as const) {
        const { lanes = [], decks = [] } = layoutOf(section, side) ?? {};
        if (lanes.length) out.push(`- ${label} (${totalText(lanes)}, fra venstre): ${strips(lanes)}`);
        for (const deck of decks) out.push(`- ${label}, ${deckSummary(deck)}: ${deck.tubes.map(strips).join(" | ")}`);
      }
      if (section.source) out.push(`- Kilde: ${section.source}`);
    }
  }

  // Its intersections: each layout's arms by the compass.
  const crossings = (project.junctions ?? []).filter(hasJunctionLayout);
  if (crossings.length) {
    out.push("", "## Kryss");
    for (const [index, junction] of crossings.entries()) {
      out.push("", `### ${junctionName(junction, index)}`, "");
      for (const [label, layout] of [["I dag", junction.before], ["Planlagt", junction.after]] as const)
        if (layout) out.push(`- ${label}: ${junctionSummary(layout)}`, ...layout.arms.map((arm) => `  - ${armSummary(arm)}`), ...(layout.roads ?? []).map((road) => `  - ${roadSummary(road)}`));
      if (junction.source) out.push(`- Kilde: ${junction.source}`);
    }
  }

  // Every dated step and the one it's in, in order: a phase may come more
  // than once.
  const stepNames = stepLabels(project.timeline);
  const current = nowIndex(project.timeline);
  const phases = project.timeline.flatMap((step, index) => {
    if (!step.date && index !== current) return [];
    const source = step.source;
    const now = index === current ? " (nå)" : index > current ? " (planlagt)" : "";
    return [
      `- ${stepNames[index]}: ${step.date ? formatPhaseDate(step.date) : "ukjent"}${now}${source ? ` (kilde: ${source})` : ""}`,
    ];
  });
  if (phases.length) out.push("", "## Faser", "", ...phases);

  const events = projectEvents(project).filter(
    (event) => !isPost(event) && !event.consultation,
  );
  if (events.length)
    out.push(
      "",
      "## Hendelser",
      "",
      ...events.map((event) => {
        const source = event.sourceUrl ? ` (kilde: ${event.sourceUrl})` : "";
        const body = event.body ? `: ${event.body.replace(/\s+/g, " ").trim()}` : "";
        return `- ${formatEventDate(event.date)}: ${event.title}${body}${source}`;
      }),
    );

  const consultations = projectEvents(project).filter(
    (event) => event.consultation?.deadline,
  );
  if (consultations.length)
    out.push(
      "",
      "## Høringer",
      "",
      ...consultations.flatMap((event) => {
        const { deadline, by } = event.consultation!;
        const open = { upcoming: "ikke åpnet ennå", open: "åpen", closed: "avsluttet" }[
          consultationState(event, today)
        ];
        return [
          `### ${event.title}`,
          "",
          `Høringsfrist ${formatDay(deadline)} (${open})${by ? `, ${by}` : ""}.${event.sourceUrl ? ` Les og svar: ${event.sourceUrl}` : ""}`,
          ...(event.body ? ["", event.body.trim()] : []),
          "",
        ];
      }),
    );

  const budgetHistory = driftLines(budget, (value) => formatBudget(value));
  const yearHistory = driftLines(year, (value) => value);
  if (budgetHistory.length) out.push("", "## Budsjett over tid", "", ...budgetHistory);
  if (yearHistory.length) out.push("", "## Ferdigår over tid", "", ...yearHistory);

  if (sections.length) {
    const totals = programmeTotals(sections);
    out.push(
      "",
      "## Delstrekninger",
      "",
      ...(totals.budget
        ? [`Samlet budsjett ${formatBudget(totals.budget)}${totals.unbudgeted ? ` (${totals.unbudgeted} uten budsjett)` : ""}.`, ""]
        : []),
      ...sections.map((section) => projectItem(section, site)),
    );
  }
  if (programme) {
    const siblings = sectionsOf(programme, projects).filter(
      (section) => section.id !== project.id,
    );
    if (siblings.length)
      out.push(
        "",
        `## Andre delstrekninger i ${programme.title}`,
        "",
        ...siblings.map((section) => projectItem(section, site)),
      );
  }
  if (related.length)
    out.push(
      "",
      "## Relaterte prosjekter",
      "",
      ...related.map((item) => projectItem(item, site)),
    );

  const posts = projectPosts(project);
  if (posts.length)
    out.push(
      "",
      "## Oppdateringer",
      "",
      ...posts.flatMap((post) => [
        `### ${formatDateYear(post.date)}: ${post.title}`,
        "",
        ...(post.body ? [post.body.trim(), ""] : []),
        ...(post.sourceUrl ? [`Kilde: ${post.sourceUrl}`, ""] : []),
      ]),
    );
  if (out.at(-1) === "") out.pop();

  out.push(
    "",
    "---",
    "",
    `${comments === 1 ? "1 kommentar" : `${comments} kommentarer`} på prosjektsiden: ${url}`,
    "",
    `Mer: ${[
      ...places.map((place) => link(place.name, absolute(site, placeHref(place.name)))),
      ...labels.map((name: Category) => link(name, absolute(site, categoryHref(name)))),
      ...(developer ? [link(developer, absolute(site, developerHref(developer)))] : []),
    ].join(", ")}`,
    "",
    `Data: ${openDataLicence.attribution} (${openDataLicence.url}).`,
    "",
  );
  return out.join("\n");
}

/**
 * `/llms.txt`: what Planfri is, how its addresses and data work, and every
 * project, place and category, as llmstxt.org describes it.
 */
export function llmsText({
  site,
  projects,
  places,
  categories,
  developers,
  plans,
}: {
  site: string;
  projects: Project[];
  places: Place[];
  categories: Category[];
  developers: Developer[];
  plans: Plan[];
}) {
  const at = (path: string) => absolute(site, path);
  const sorted = [...projects].sort((a, b) => a.title.localeCompare(b.title, "nb"));
  return [
    `# ${siteName}`,
    "",
    `> ${siteDescription} ${siteName} viser infrastruktur- og byutviklingsprosjekter i Norge på et kart: vei, jernbane, T-bane, trikk, sykkel, byutvikling, energi og vann, med status, faser, år, utvikler, budsjett, oppdateringer og høringer. Innholdet er på norsk (bokmål).`,
    "",
    "Agenter og andre programmer er velkomne til å lese og bruke alt her. Kreditering: " +
      `${openDataLicence.attribution} (${openDataLicence.url}).`,
    "",
    "## Slik leser du sidene",
    "",
    `- Hvert prosjekt har en side, ${at("/prosjekt/<navn>-<id>")}, og den samme som Markdown med \`.md\` på slutten, eller med \`Accept: text/markdown\`. Listen under lenker til Markdown-versjonene.`,
    `- Markdown-sidene begynner med front matter (YAML) med prosjektets faste felter: id, status, kategorier, sted, utvikler, budsjett i kroner, år, tidslinjen og koordinater. Tidslinjen (timeline) er hvert steg i rekkefølge som fase:dato, skilt med «;», der nå er merket med *; en fase kan komme flere ganger, og shelved er et forslag lagt på is.`,
    `- Kartet tar filtre i adressen: ${at("/?q=fornebubanen")}, ${at("/?sted=Bergen")}, ${at("/?kategori=Jernbane&status=construction")}.`,
    `- Alle prosjektene som Markdown i én fil: ${at("/llms-full.txt")}`,
    "",
    "## Data og API",
    "",
    `- ${link("Åpne data", at("/apne-data"))}: alle felter, filtre og lisens forklart.`,
    `- ${link("GeoJSON", at(openDataFormats.geojson.path))} og ${link("CSV", at(openDataFormats.csv.path))}, med filtrene \`q\`, \`status\`, \`kategori\`, \`sted\`, \`bbox\` og \`id\`. Fritt, uten nøkkel, med CORS.`,
    `- ${link("OpenAPI-beskrivelse", at("/api/data/openapi.json"))} av dataene.`,
    `- MCP-server (Streamable HTTP, uten innlogging): ${at("/api/mcp")}, med verktøyene \`search_projects\` og \`get_project\`.`,
    "",
    "## Prosjekter",
    "",
    ...sorted.map((project) => projectItem(project, site)),
    "",
    "## Steder",
    "",
    ...places.map((place) => `- ${link(place.name, at(placeHref(place.name)))}`),
    "",
    "## Kategorier",
    "",
    ...categories.map((name) => `- ${link(name, at(categoryHref(name)))}`),
    "",
    "## Utviklere",
    "",
    ...developers.map((developer) => `- ${link(developer.name, at(developerHref(developer.name)))}`),
    "",
    ...(plans.length
      ? ["## Planer", "", ...plans.map((plan) => `- ${link(plan.name, at(planHref(plan.name)))}`), ""]
      : []),
    "## Oversikter",
    "",
    `- ${link("Forsiden", at("/"))}: åpne høringer, sist endret, byggestart snart og største overskridelser.`,
    `- ${link("Åpne høringer", at("/horinger"))}, ${link("sist endret", at("/sist-endret"))}, ${link("byggestart snart", at("/byggestart"))} og ${link("største overskridelser", at("/overskridelser"))}, hver for seg.`,
    `- ${link("Tall", at("/tall"))}: budsjett under bygging per år, og budsjettendring og forsinkelse per kategori og utvikler.`,
    "",
    "## Optional",
    "",
    `- ${link("Personvern", at("/personvern"))}`,
    "",
  ].join("\n");
}
