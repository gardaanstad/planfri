import { finishYear, type ListProject, statuses } from "./data";
import { budgetChange, yearChange } from "./drift";
import { type Standing, standingOf } from "./timeline";

/**
 * What a search asks for besides names: where a project stands ("under
 * bygging", "på is"), a year ("ferdig 2027", "byggestart 2028", a year
 * alone), or one that has slipped or grown ("forsinket", "dyrere"). Read off
 * the query's words, folded as `lib/search.ts` folds them ("pa is"), so
 * "jernbane under bygging" is a word to look for and a fact to hold.
 */

/** What a fact reads of a project; a list project is one. */
export type FactSubject = Pick<ListProject, "status" | "timeline" | "year"> &
  Partial<Pick<ListProject, "shelved" | "budget" | "budgetEstimates" | "yearEstimates" | "recorded">>;

export type SearchFact = {
  /** As the results name it: "Under bygging", "Ferdig 2027". */
  label: string;
  /** The query's words it was read from: the first's place, and past the last's. */
  from: number;
  to: number;
  /**
   * Its last word is only begun ("under byg"): taken for the fact only
   * while no project is found by the words themselves.
   */
  begun: boolean;
  holds: (project: FactSubject) => boolean;
};

type Named = { words: string[]; label: string; holds: SearchFact["holds"] };

const stands = (standing: Standing) => (project: FactSubject) => standingOf(project) === standing;
const facts: Named[] = (
  [
    [["under bygging", "bygges"], statuses.construction.label, stands("construction")],
    [["under planlegging", "planlegges", "planlagt", "planlagte"], statuses.planned.label, stands("planned")],
    // One set aside is a proposal too, as the status filter has it.
    [["foreslatt", "foreslatte"], statuses.proposed.label, (project: FactSubject) => project.status === "proposed"],
    [["lagt pa is", "pa is", "skrinlagt", "skrinlagte"], "Lagt på is", stands("shelved")],
    [["ferdigstilt", "ferdigstilte", "ferdig", "ferdige"], statuses.completed.label, stands("completed")],
    [["forsinket", "forsinkede", "forsinkelse", "forsinkelser"], "Forsinket", (project: FactSubject) => (yearChange(project) ?? 0) > 0],
    [
      ["dyrere", "overskridelse", "overskridelser", "budsjettsprekk"],
      "Dyrere enn først anslått",
      (project: FactSubject) => (budgetChange(project) ?? 0) > 0,
    ],
  ] as [string[], string, SearchFact["holds"]][]
)
  .flatMap(([names, label, holds]) => names.map((name) => ({ words: name.split(" "), label, holds })))
  // The longest first: "lagt på is" before "på is".
  .sort((a, b) => b.words.length - a.words.length);

/** Words that say what of a project falls in the year after them. */
const yearWords: Record<string, "finish" | "start" | "planning"> = {
  ferdig: "finish",
  ferdige: "finish",
  ferdigstilt: "finish",
  ferdigstilles: "finish",
  apner: "finish",
  apnes: "finish",
  apnet: "finish",
  apning: "finish",
  byggestart: "start",
  planstart: "planning",
};
const yearLabels = { finish: "Ferdig", start: "Byggestart", planning: "Planstart" };
const year = /^(18|19|20)\d{2}$/;

/** Whether a step of `phase` is dated in `at`. */
const begins = (phase: "planned" | "construction", at: string) => (project: FactSubject) =>
  project.timeline.some((step) => step.phase === phase && step.date?.slice(0, 4) === at);
const inYear = {
  finish: (at: string) => (project: FactSubject) => finishYear(project) === at,
  start: (at: string) => begins("construction", at),
  planning: (at: string) => begins("planned", at),
};

/** A word begun this far is taken for the one it begins. */
const begunFrom = 5;

/** The facts a query's words ask for, in order; its other words are looked for. */
export function searchFacts(words: string[]): SearchFact[] {
  const found: SearchFact[] = [];
  for (let at = 0; at < words.length; ) {
    // "ferdig 2027", "ferdig i 2027", "2027".
    const of = Object.hasOwn(yearWords, words[at]) ? yearWords[words[at]] : undefined;
    const on = of ? (words[at + 1] === "i" ? at + 2 : at + 1) : at;
    if (on < words.length && year.test(words[on])) {
      const kind = of ?? "finish";
      found.push({
        label: `${yearLabels[kind]} ${words[on]}`,
        from: at,
        to: on + 1,
        begun: false,
        holds: inYear[kind](words[on]),
      });
      at = on + 1;
      continue;
    }
    const whole = facts.find((fact) => fact.words.every((word, i) => words[at + i] === word));
    // The query's last words, still being typed.
    const left = words.length - at;
    const begun =
      whole ??
      facts.find(
        (fact) =>
          left <= fact.words.length &&
          (left > 1 || words[at].length >= begunFrom) &&
          words.slice(at).every((word, i) => (i === left - 1 ? fact.words[i].startsWith(word) : fact.words[i] === word)),
      );
    if (!begun) {
      at++;
      continue;
    }
    const to = whole ? at + whole.words.length : words.length;
    found.push({ label: begun.label, from: at, to, begun: !whole, holds: begun.holds });
    at = to;
  }
  return found;
}
