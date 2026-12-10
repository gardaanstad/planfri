import {
  formatBudget,
  formatPhaseDate,
  type Project,
  projectHref,
  projectPlace,
  type Status,
} from "./data";
import { daysLeftText, formatDay, openConsultations } from "./consultations";
import { budgetChange, budgetDrift, percentText } from "./drift";
import { nowIndex } from "./timeline";

/*
 * The front page's short lists and the pages they lead to: open
 * consultations by deadline, what changed lately, what's about to be built,
 * and the largest overruns. Each list is worked out on the server, as rows
 * of text, so the page sends no more than it shows.
 */

/** A project in one of the lists: its name, where, and the one figure the list is about. */
export type BriefRow = {
  /** Unique within its list: a project may have two consultations open. */
  key: string;
  href: string;
  title: string;
  place: string;
  /** Its dot; none for a row that isn't a project (a plan, a developer). */
  status?: Status;
  /** The list's figure, on the row's end: "om 12 dager", "+163 %". */
  figure: string;
  /** What the figure is of, muted under it: "frist 15. januar". */
  note?: string;
};

export type BriefList = "horinger" | "apner-i-ar" | "byggestart" | "overskridelser" | "sist-endret";

/** Each list's name, its page's address and how many the front page shows. */
export const briefLists: Record<BriefList, { title: string; href: string; empty: string }> = {
  horinger: { title: "Åpne høringer", href: "/horinger", empty: "Ingen åpne høringer nå." },
  "apner-i-ar": { title: "Åpner i år", href: "/apner-i-ar", empty: "Ingenting står ferdig i år." },
  byggestart: { title: "Byggestart snart", href: "/byggestart", empty: "Ingen byggestart de neste årene." },
  overskridelser: {
    title: "Største overskridelser",
    href: "/overskridelser",
    empty: "Ingen kjente overskridelser.",
  },
  "sist-endret": { title: "Sist endret", href: "/sist-endret", empty: "Ingen endringer ennå." },
};

/** How many rows a list shows on the front page. */
export const briefLength = 5;

const rowOf = (project: Project, row: Pick<BriefRow, "figure" | "note"> & { key?: string }): BriefRow => ({
  key: row.key ?? project.id,
  href: projectHref(project.id, project.slug),
  title: project.title,
  place: projectPlace(project),
  status: project.status,
  figure: row.figure,
  note: row.note,
});

/** Consultations open on `today`, the first to close first. */
export function consultationRows(projects: Project[], today: string): BriefRow[] {
  return projects
    .flatMap((project) =>
      openConsultations(project, today).map((update) => ({ project, update })),
    )
    .sort(
      (a, b) =>
        a.update.consultation.deadline.localeCompare(b.update.consultation.deadline) ||
        a.project.title.localeCompare(b.project.title, "nb"),
    )
    .map(({ project, update }) =>
      rowOf(project, {
        key: `${project.id}:${update.id}`,
        figure: daysLeftText(update.consultation.deadline, today),
        note: `frist ${formatDay(update.consultation.deadline, today)}`,
      }),
    );
}

/** Projects by when they were last changed, latest first. */
export function changedRows(projects: Project[], today: string): BriefRow[] {
  return projects
    .filter((project) => /^\d{4}-\d{2}-\d{2}/.test(project.updated))
    .sort((a, b) => b.updated.localeCompare(a.updated) || a.title.localeCompare(b.title, "nb"))
    .map((project) => rowOf(project, { figure: formatDay(project.updated.slice(0, 10), today) }));
}

/**
 * When a project's next construction is to begin: the first Byggestart
 * after the step it's in, while it's not being built. None when it has
 * none dated ahead.
 */
export function nextStart(project: Pick<Project, "timeline" | "status">) {
  if (project.status === "construction" || project.status === "completed") return undefined;
  const now = nowIndex(project.timeline);
  return project.timeline.slice(now + 1).find((step) => step.phase === "construction" && step.date)?.date;
}

/**
 * Projects due to start being built in `year` or the next `span - 1`
 * years, the soonest first. A programme's sections count, not the programme.
 */
export function startingRows(projects: Project[], year: number, span = 3): BriefRow[] {
  return projects
    .filter((project) => !project.programme)
    .flatMap((project) => {
      const date = nextStart(project);
      const starts = Number(date?.slice(0, 4));
      return date && starts >= year && starts < year + span ? [{ project, date }] : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.project.title.localeCompare(b.project.title, "nb"))
    .map(({ project, date }) =>
      rowOf(project, {
        figure: formatPhaseDate(date),
        note: project.budget ? formatBudget(project.budget) : undefined,
      }),
    );
}

/** Projects whose budgets have grown, by how much, the most first. */
export function overrunRows(projects: Project[]): BriefRow[] {
  return projects
    .filter((project) => !project.programme)
    .flatMap((project) => {
      const change = budgetChange(project);
      const drift = budgetDrift(project);
      return change && change > 0 && drift ? [{ project, change, drift }] : [];
    })
    .sort((a, b) => b.change - a.change || a.project.title.localeCompare(b.project.title, "nb"))
    .map(({ project, change, drift }) =>
      rowOf(project, {
        figure: percentText(change),
        note: `fra ${formatBudget(drift.first.value)}`,
      }),
    );
}

/**
 * Projects done this year, or due to be: being built with Ferdig this
 * year, or done this year. The soonest first, by Ferdig's month where it
 * has one.
 */
export function openingRows(projects: Project[], year: number): BriefRow[] {
  return projects
    .filter((project) => !project.programme)
    .flatMap((project) => {
      if (project.status !== "construction" && project.status !== "completed") return [];
      const finish = project.timeline.findLast((step) => step.phase === "completed")?.date;
      return finish && Number(finish.slice(0, 4)) === year ? [{ project, finish }] : [];
    })
    .sort((a, b) => a.finish.localeCompare(b.finish) || a.project.title.localeCompare(b.project.title, "nb"))
    .map(({ project, finish }) =>
      rowOf(project, {
        figure: project.status === "completed" ? "Åpnet" : finish.length > 4 ? formatPhaseDate(finish) : `I ${finish}`,
        note: project.budget ? formatBudget(project.budget) : undefined,
      }),
    );
}

/** Every list's rows, as `briefLists` orders them. */
export function briefRows(projects: Project[], today: string): Record<BriefList, BriefRow[]> {
  const year = Number(today.slice(0, 4));
  return {
    horinger: consultationRows(projects, today),
    "apner-i-ar": openingRows(projects, year),
    byggestart: startingRows(projects, year),
    overskridelser: overrunRows(projects),
    "sist-endret": changedRows(projects, today),
  };
}
