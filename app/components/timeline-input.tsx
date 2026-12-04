"use client";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Link2,
  Plus,
  Snowflake,
} from "lucide-react";
import { osloDay } from "../lib/consultations";
import { useState } from "react";
import {
  isPost,
  type PhaseStep,
  type Project,
  type ListUpdate,
  type ProjectUpdate,
  type Status,
  withEvents,
} from "../lib/data";
import { cx } from "../lib/cn";
import {
  addPhase,
  appendStep,
  finishIndex,
  missingPhases,
  moveStep,
  moveTo,
  nowIndex,
  phaseRank,
  removeStep,
  setNow,
  type Standing,
  standingChoices,
  stepLabels,
  stepNames,
} from "../lib/timeline";
import EstimateInput from "./estimate-input";
import PhaseTimeline from "./phase-timeline";
import {
  bareFill,
  bareText,
  finalize,
  httpsLink,
  storedDate,
  typedDate,
  validDate,
  validEventDate,
} from "./project-edit";

/** A phase to put on the line, as its button names it. */
const phaseNames: Record<Status, string> = {
  proposed: "Foreslått",
  planned: "Planlegges",
  construction: "Under bygging",
  completed: "Ferdig",
};

/** The draft as its timeline would show once saved; unclear dates left out. */
function preview(draft: Project): Project {
  const saved = finalize(draft);
  return {
    ...saved,
    timeline: saved.timeline.map(({ date, ...step }) =>
      date && validDate(date) ? { ...step, date } : step,
    ),
  };
}

/** A source's or an event text's field in the details, reading size on phones. */
const detailText = cx(bareText, "text-ui leading-5 max-md:text-base");
const detailField = cx(detailText, bareFill, "min-h-9");

/** An event's typed date as stored, and whether that can be saved. */
function eventDate(milestone: Pick<ProjectUpdate, "date" | "consultation">) {
  const date = storedDate(milestone.date);
  return { date, valid: validEventDate({ ...milestone, date }) };
}

/** Today in Norway, as typed: `1.12.2026`. */
const today = () => typedDate(osloDay(Date.now()));

/** This month, as typed: `11.2026`. */
function thisMonth() {
  const now = new Date();
  return `${now.getMonth() + 1}.${now.getFullYear()}`;
}

const chip = cx(
  "inline-flex min-h-7 items-center gap-1 rounded-full border border-dashed border-border-strong px-2.5 text-2xs font-medium text-muted",
  "hover:border-ink-soft hover:text-ink",
  // 36px drawn to touch, reaching 44px above and below.
  "relative pointer-coarse:min-h-9",
  "pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1",
);

/** A step's control in the details: a small icon button. */
const stepTool = cx(
  "inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted",
  "hover:bg-ink/[0.05] hover:text-ink disabled:pointer-events-none disabled:opacity-35",
  "focus-visible:ring-2 focus-visible:ring-accent outline-none pointer-coarse:size-10",
);

/**
 * A project's timeline, edited as it shows: dates typed where they read,
 * "Nå" above the step it's in, and a step's dot to take it off the line.
 * Events go on the line too, by their dates. Below it, what the line lacks
 * waits to be put on (a Foreslått it never had, the way on after it was set
 * aside), with "Lagt på is" to set it aside, events and consultations.
 * Posts show among the events as they are, since editing the timeline never
 * changes one. Under "Kilder og detaljer", each step takes the link its
 * date is from, and can change its phase or its place: any way a project
 * took can be told, a phase coming as often as it came. Each event takes a
 * text telling it in full and its source.
 */
export default function TimelineInput({
  draft,
  change,
  idPrefix,
  showErrors = true,
}: {
  draft: Project;
  change: (patch: Partial<Project>) => void;
  idPrefix: string;
  /** Mark unclear dates; a new project waits until saving is tried. */
  showErrors?: boolean;
}) {
  const [added, setAdded] = useState<string>();
  // A step just put on the line, to type its date into.
  const [addedStep, setAddedStep] = useState<string>();
  // Open while anything's filled in, until it's closed or opened by hand.
  const [details, setDetails] = useState<boolean>();
  // Each event's last clear date, to hold it in place while it's retyped.
  const [held, setHeld] = useState<Record<string, string>>({});
  const steps = draft.timeline;
  const current = nowIndex(steps);
  const labels = stepLabels(steps);
  const names = stepNames(steps);
  const milestones = draft.updates.filter((update) => !isPost(update));

  const stepOf = (id: string) => steps.find((step) => step.id === id);
  const value = (id: string) => stepOf(id)?.date ?? "";
  const unclearEvent = (milestone: ListUpdate) =>
    showErrors && Boolean(milestone.date.trim()) && !eventDate(milestone).valid;
  const unclear = (typed: string) =>
    showErrors && Boolean(typed.trim()) && !validDate(storedDate(typed));
  // A proposal has no year: no Ferdig ahead of one is dated.
  const undatable = (id: string) => {
    const index = steps.findIndex((step) => step.id === id);
    return (
      steps[index]?.phase === "completed" &&
      index > current &&
      steps[current].phase === "proposed"
    );
  };
  // The Ferdig the year is due by, whose earlier years are told under it.
  const finish = finishIndex(steps);

  const setSteps = (timeline: PhaseStep[], focus?: string) => {
    change({ timeline });
    if (focus) setAddedStep(focus);
  };
  const changeStep = (id: string, patch: Partial<PhaseStep>) =>
    setSteps(
      steps.map((step) => (step.id === id ? { ...step, ...patch } : step)),
    );
  /** A step's phase, as its select chooses it: "Lagt på is" a shelved proposal. */
  const setPhase = (id: string, choice: Standing) =>
    setSteps(
      steps.map((step) => {
        if (step.id !== id) return step;
        const rest = { ...step };
        delete rest.shelved;
        return choice === "shelved"
          ? { ...rest, phase: "proposed", shelved: true }
          : { ...rest, phase: choice };
      }),
    );
  const putBack = (phase: Status) => {
    const next = addPhase(steps, phase);
    setSteps(next.steps, next.id);
  };
  // Set aside: a proposal again, with nothing ahead of it, dated as typed.
  const shelve = () => {
    const next = moveTo(steps, "shelved");
    setSteps(next, next[nowIndex(next)].id);
  };
  // A step at the end, the phase after the last one's, to be set as wanted.
  const appendOne = () => {
    const lastPhase = steps.at(-1)?.phase ?? "proposed";
    const phase =
      (Object.keys(phaseRank) as Status[]).find(
        (other) => phaseRank[other] === phaseRank[lastPhase] + 1,
      ) ?? "planned";
    const next = appendStep(steps, phase);
    setSteps(next.steps, next.id);
    setDetails(true);
  };

  const setMilestones = (next: ProjectUpdate[]) =>
    change({ updates: withEvents(draft, next) });
  const addMilestone = (date = thisMonth()) => {
    const id = `m-${crypto.randomUUID().slice(0, 8)}`;
    setAdded(id);
    setMilestones([...milestones, { id, title: "", date }]);
  };
  // A consultation opens today, as far as anyone knows yet; its deadline
  // and link wait under "Kilder og detaljer", opened for them.
  const addConsultation = () => {
    const id = `m-${crypto.randomUUID().slice(0, 8)}`;
    setAdded(id);
    setDetails(true);
    setMilestones([
      ...milestones,
      {
        id,
        title: "",
        date: today(),
        consultation: { deadline: "" },
      },
    ]);
  };
  const changeOne = (id: string, patch: Partial<ProjectUpdate>) =>
    setMilestones(
      milestones.map((other) =>
        other.id === id ? { ...other, ...patch } : other,
      ),
    );

  const missing = missingPhases(steps);
  // Set aside from where it is: never once it's done, nor while it's on the shelf.
  const shelvable =
    !steps[current]?.shelved && steps[current]?.phase !== "completed";
  const detailed =
    steps.some((step) => step.source) ||
    Boolean(draft.yearEstimates?.length) ||
    milestones.some(
      (milestone) =>
        milestone.body || milestone.sourceUrl || milestone.consultation,
    );
  const detailsOpen = details ?? detailed;
  const detailsId = `${idPrefix}-details`;
  // Events in the order of their dates; unclear ones last, as saved.
  const dated = milestones
    .map((milestone) => {
      const { date, valid } = eventDate(milestone);
      return { milestone, date: valid ? date : "9999" };
    })
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ milestone }) => milestone);
  const sourceField = (
    label: string,
    url: string | undefined,
    set: (url: string) => void,
    placeholder?: string,
  ) => (
    <label className="flex items-center gap-2 text-muted">
      <Link2 size={14} aria-hidden="true" className="shrink-0" />
      <input
        className={detailField}
        aria-label={`Kilde for ${label}`}
        aria-invalid={
          (showErrors && Boolean(url?.trim()) && !httpsLink(url!.trim())) ||
          undefined
        }
        type="url"
        inputMode="url"
        maxLength={2000}
        placeholder={placeholder || "Kilde: https://…"}
        value={url ?? ""}
        onChange={(event) => set(event.target.value)}
      />
    </label>
  );
  return (
    <div>
      <PhaseTimeline
        project={preview(draft)}
        label="Tidslinje"
        className="text-2xs"
        edit={{
          idPrefix,
          value,
          undatable,
          invalid: (id) => unclear(value(id)),
          setValue: (id, text) => changeStep(id, { date: text }),
          setNow: (id, nowAt) => change({ timeline: setNow(steps, id), nowAt }),
          remove: (id) => setSteps(removeStep(steps, id)),
          focusStep: addedStep,
          milestones,
          milestoneInvalid: unclearEvent,
          placedBy: (milestone) => {
            const { date, valid } = eventDate(milestone);
            return valid ? date : held[milestone.id];
          },
          changeMilestone: (id, patch) => {
            const before = milestones.find((milestone) => milestone.id === id);
            const date = before && eventDate(before);
            if (patch.date !== undefined && date?.valid)
              setHeld((held) => ({ ...held, [id]: date.date }));
            setMilestones(
              milestones.map((milestone) =>
                milestone.id === id ? { ...milestone, ...patch } : milestone,
              ),
            );
          },
          removeMilestone: (id) =>
            setMilestones(
              milestones.filter((milestone) => milestone.id !== id),
            ),
          addMilestone,
          focus: added,
        }}
      />
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {missing.map((phase) => (
          <button
            key={phase}
            type="button"
            className={chip}
            aria-label={`Legg til ${phaseNames[phase]}`}
            onClick={() => putBack(phase)}
          >
            <Plus size={12} aria-hidden="true" />
            {phaseNames[phase]}
          </button>
        ))}
        {shelvable && (
          <button
            type="button"
            className={chip}
            data-tooltip="Lagt bort: et forslag igjen, uten noe foran seg. Vises svakere på kartet"
            onClick={shelve}
          >
            <Snowflake size={12} aria-hidden="true" />
            Lagt på is
          </button>
        )}
        <button
          type="button"
          className={chip}
          aria-label="Legg til hendelse"
          onClick={() => addMilestone()}
        >
          <Plus size={12} aria-hidden="true" />
          Hendelse
        </button>
        <button
          type="button"
          className={chip}
          aria-label="Legg til høring"
          data-tooltip="En offentlig høring, med frist og lenke"
          onClick={addConsultation}
        >
          <Plus size={12} aria-hidden="true" />
          Høring
        </button>
        <p className="ml-auto text-2xs leading-4 text-muted">
          År, eller måned og år som 3.2026
        </p>
      </div>
      {/* A disclosure row: its name and a chevron over a hairline. */}
      <button
        type="button"
        className={cx(
          "mt-3 flex min-h-10 w-full items-center justify-between gap-3 border-t border-border text-left text-ui font-medium text-ink",
          "hover:[&>svg]:text-ink aria-expanded:[&>svg]:rotate-180",
        )}
        aria-expanded={detailsOpen}
        aria-controls={detailsId}
        onClick={() => setDetails(!detailsOpen)}
      >
        Kilder og detaljer
        <ChevronDown size={16} aria-hidden="true" className="shrink-0 text-muted" />
      </button>
      {detailsOpen && (
        <ul
          id={detailsId}
          className="divide-y divide-border border-y border-border"
          aria-label="Kilder og detaljer"
          data-timeline-details=""
        >
          {steps.map((step, index) => {
            const date = step.date?.trim();
            const label = labels[index];
            return (
              <li key={step.id} className="py-2" data-step-details={step.id}>
                <div className="flex items-center gap-1">
                  <p className="mr-auto min-w-0 text-ui leading-5 font-medium text-ink">
                    {label}
                    {date && (
                      <span className="font-normal text-muted"> · {date}</span>
                    )}
                    {index === current && (
                      <span className="font-normal text-muted"> · nå</span>
                    )}
                  </p>
                  {/* Its phase, as a status: Lagt på is a shelved proposal. */}
                  <label className="relative flex min-h-8 shrink-0 items-center rounded-lg pr-5 pl-2 text-xs text-muted hover:bg-ink/[0.05] hover:text-ink pointer-coarse:min-h-10">
                    <span className="sr-only">Fase for {names[index]}</span>
                    <select
                      className="cursor-pointer appearance-none bg-transparent outline-none"
                      value={step.shelved ? "shelved" : step.phase}
                      onChange={(event) =>
                        setPhase(step.id, event.target.value as Standing)
                      }
                    >
                      {standingChoices.map((choice) => (
                        <option key={choice.value} value={choice.value}>
                          {choice.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      size={12}
                      aria-hidden="true"
                      className="pointer-events-none absolute right-1.5"
                    />
                  </label>
                  <button
                    type="button"
                    className={stepTool}
                    aria-label={`Flytt ${names[index]} tidligere`}
                    data-tooltip="Tidligere"
                    disabled={index === 0}
                    onClick={() => setSteps(moveStep(steps, step.id, -1))}
                  >
                    <ArrowUp size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={stepTool}
                    aria-label={`Flytt ${names[index]} senere`}
                    data-tooltip="Senere"
                    disabled={index === steps.length - 1}
                    onClick={() => setSteps(moveStep(steps, step.id, 1))}
                  >
                    <ArrowDown size={14} aria-hidden="true" />
                  </button>
                </div>
                {sourceField(label.toLowerCase(), step.source, (url) =>
                  changeStep(step.id, { source: url }),
                )}
                {/* When it was due before: most delays predate Planfri. */}
                {index === finish && (
                  <EstimateInput
                    kind="year"
                    className="mt-1"
                    estimates={draft.yearEstimates}
                    showErrors={showErrors}
                    onChange={(yearEstimates) => change({ yearEstimates })}
                  />
                )}
              </li>
            );
          })}
          <li className="py-1">
            <button
              type="button"
              className="-ml-1 inline-flex min-h-9 items-center gap-1.5 rounded-lg px-1 text-ui font-medium text-accent hover:underline hover:underline-offset-4"
              onClick={appendOne}
            >
              <Plus size={14} aria-hidden="true" />
              Legg til fase
            </button>
          </li>
          {dated.map((milestone) => {
            const consultation = milestone.consultation;
            const name =
              milestone.title.trim() || (consultation ? "høringen" : "hendelsen");
            return (
              <li key={milestone.id} className="py-2" data-event-details={milestone.id}>
                <p className="text-ui leading-5 font-medium text-ink">
                  {consultation && (
                    <span className="font-normal text-muted">Høring: </span>
                  )}
                  {milestone.title.trim() ||
                    (consultation ? "Ny høring" : "Ny hendelse")}
                  {milestone.date.trim() && (
                    <span className="font-normal text-muted">
                      {" "}
                      · {milestone.date.trim()}
                    </span>
                  )}
                </p>
                <textarea
                  className={cx(
                    detailText,
                    "field-sizing-content min-h-0 w-full min-w-0 resize-none py-1 text-ink-soft",
                  )}
                  aria-label={`Tekst om ${name}`}
                  placeholder={
                    consultation
                      ? "Hva gjelder høringen? (valgfritt)"
                      : "Hva skjedde? (valgfritt)"
                  }
                  maxLength={5000}
                  rows={1}
                  value={milestone.body ?? ""}
                  onChange={(event) =>
                    changeOne(milestone.id, { body: event.target.value })
                  }
                />
                {consultation && (
                  <div className="flex flex-wrap items-center gap-x-4">
                    <label className="flex items-center gap-2 text-ui text-muted">
                      Frist
                      <input
                        className={cx(detailText, "min-h-9 w-auto min-w-0 text-ink")}
                        type="date"
                        aria-label={`Høringsfrist for ${name}`}
                        aria-invalid={
                          (showErrors && !consultation.deadline) || undefined
                        }
                        value={consultation.deadline}
                        onChange={(event) =>
                          changeOne(milestone.id, {
                            consultation: {
                              ...consultation,
                              deadline: event.target.value,
                            },
                          })
                        }
                      />
                    </label>
                    <input
                      className={cx(detailText, "min-h-9 w-full min-w-40 flex-1 text-ink")}
                      aria-label={`Hvem har ${name} på høring`}
                      placeholder="Hvem? (f.eks. Oslo kommune)"
                      maxLength={200}
                      value={consultation.by ?? ""}
                      onChange={(event) =>
                        changeOne(milestone.id, {
                          consultation: {
                            ...consultation,
                            by: event.target.value,
                          },
                        })
                      }
                    />
                  </div>
                )}
                {sourceField(
                  name,
                  milestone.sourceUrl,
                  (url) => changeOne(milestone.id, { sourceUrl: url }),
                  consultation && "Lenke til høringen: https://…",
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
