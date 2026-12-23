import { formatPhaseDate, type PhaseStep, type Project } from "./data";
import {
  type CheckId,
  checkFingerprint,
  type CheckSilence,
  osloDay,
  finishStep,
  periodPassed,
  stepPassed,
} from "./project-checks";
import { moveTo } from "./timeline";

/**
 * The one thing a project's page asks its readers: a date on its timeline
 * is in its last month, or has gone by, without it ("Har byggingen
 * startet?"). Ettersyn finds the latter for moderators; whoever lives beside the site often knows. An answer is a
 * change to the timeline: a member's goes to Forslag as a correction, a
 * moderator's is saved.
 */
export type ProjectQuestion = {
  /** The issue in Ettersyn it's about: settled there, it isn't asked. */
  check: (typeof askedChecks)[number];
  /** The step whose date is up. */
  stepId: string;
  /** The step's date, as stored. */
  date: string;
  /** What's up, and when: "Byggestart var ventet 2024", "Ferdig ventes des. 2026". */
  why: string;
  text: string;
  /** What "Ikke ennå" asks for: when it's due now. */
  whenDue: string;
  /** Where a yes takes the project. */
  to: "planned" | "construction" | "completed";
};

/** The checks a reader can answer: a status its dates have left behind. */
export const askedChecks = ["start-passed", "overdue", "finish-passed"] as const satisfies readonly CheckId[];
export const isAsked = (check: CheckId): check is (typeof askedChecks)[number] =>
  (askedChecks as readonly CheckId[]).includes(check);

/** What's asked of a move to a phase, and of when a step into it is due now. */
const questions = { planned: "Har planleggingen startet?", construction: "Har byggingen startet?", completed: "Er det ferdig?" };
const dueQuestions = { planned: "Når ventes planstart?", construction: "Når ventes byggestart?", completed: "Når ventes det ferdig?" };

/** The first of next month, in ms: what has passed by then is in its last month now, or gone. */
function monthOut(now: number) {
  const [year, month] = osloDay(now).split("-").map(Number);
  return Date.UTC(year, month, 1, 12);
}

/** What to ask of a project, if anything; `settled` are the issues a moderator has said look right. */
export function projectQuestion(
  project: Project,
  now: number,
  settled: CheckSilence[] = [],
): ProjectQuestion | undefined {
  // A programme stands where its sections do: they're asked about.
  if (project.programme) return undefined;
  const ask = (
    check: ProjectQuestion["check"],
    step: PhaseStep,
    label: string,
    to: ProjectQuestion["to"],
  ): ProjectQuestion | undefined =>
    settled.some((silence) => silence.check === check && silence.fingerprint === checkFingerprint(project, check))
      ? undefined
      : {
          check,
          stepId: step.id,
          date: step.date!,
          why: `${label} ${periodPassed(step.date!, now) ? "var ventet" : "ventes"} ${formatPhaseDate(step.date!)}`,
          text: questions[to],
          whenDue: dueQuestions[step.phase as ProjectQuestion["to"]],
          to,
        };
  const soon = monthOut(now);
  const passed = stepPassed(project, soon);
  if (passed && passed.step.phase !== "proposed")
    return ask("start-passed", passed.step, passed.label, passed.step.phase as ProjectQuestion["to"]);
  const finish = finishStep(project);
  if (!finish?.step.date || !periodPassed(finish.step.date, soon)) return undefined;
  if (project.status === "construction") return ask("overdue", finish.step, "Ferdig", "completed");
  // Still planned, the year it was due up: whether it's begun says more.
  if (project.status === "planned") return ask("finish-passed", finish.step, "Ferdig", "construction");
  return undefined;
}

/** The years a "not yet" offers: this one while there's some of it left, and those after: four, a row on a phone. */
export function dueYears(today: string) {
  const year = Number(today.slice(0, 4));
  const from = today.slice(5, 7) === "12" ? year + 1 : year;
  return Array.from({ length: 4 }, (_, index) => String(from + index));
}

/**
 * The timeline an answer makes: "Ja" moves the project on (its date stays:
 * it's when it was said to happen); a year moves the step whose date is up,
 * and what lies ahead of it that would now come before.
 */
export function answeredTimeline(
  timeline: PhaseStep[],
  question: ProjectQuestion,
  answer: { yes: true } | { due: string; source?: string },
  month: string,
): PhaseStep[] {
  if ("yes" in answer) return moveTo(timeline, question.to, month);
  const at = timeline.findIndex((step) => step.id === question.stepId);
  return timeline.map((step, index) => {
    if (index === at) {
      const dated = { ...step, date: answer.due };
      if (answer.source) dated.source = answer.source;
      else delete dated.source;
      return dated;
    }
    // Due sooner than what comes before it now is: not known any more.
    if (index > at && step.date && step.date.slice(0, 4) < answer.due.slice(0, 4)) {
      const undated = { ...step };
      delete undated.date;
      delete undated.source;
      return undated;
    }
    return step;
  });
}
