"use client";
import { Check, ChevronDown, Link2, Plus } from "lucide-react";
import { osloDay } from "../lib/consultations";
import { useState } from "react";
import {
  type DatedPhase,
  isPost,
  type Project,
  projectPhases,
  type ListUpdate,
  type ProjectUpdate,
  skippablePhases,
  type SkippablePhase,
  type Status,
  statusOrder,
  withEvents,
} from "../lib/data";
import { cx } from "../lib/cn";
import { phaseLabels as stepLabels } from "../lib/project-timeline";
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

const validYear = (year: string) => /^\d{4}$/.test(year);

/** A phase off the line, as its button to put it back names it. */
const phaseLabels: Record<SkippablePhase, string> = {
  proposed: "Foreslått",
  planned: "Planlegges",
  completed: "Ferdig",
};

/** The draft as its timeline would show once saved; unclear dates left out. */
function preview(draft: Project): Project {
  const saved = finalize(draft);
  return {
    ...saved,
    phaseDates: Object.fromEntries(
      Object.entries(saved.phaseDates ?? {}).filter(([, date]) =>
        validDate(date),
      ),
    ),
    year: validYear(saved.year) ? saved.year : "",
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

/**
 * A project's phase and dates, edited on its timeline as it shows: dates
 * typed where they read, "Nå" above the step it's at, and a step's dot to
 * take it off the line. Events go on the line too, by their dates; what
 * was taken off waits below to be put back. Posts show among them as they
 * are, since editing the timeline never changes one. Below, under "Kilder
 * og detaljer", each phase takes the link its date is from, and each event
 * a text telling it in full and its source.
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
  // Open while anything's filled in, until it's closed or opened by hand.
  const [details, setDetails] = useState<boolean>();
  // Each event's last clear date, to hold it in place while it's retyped.
  const [held, setHeld] = useState<Record<string, string>>({});
  const phases = projectPhases(draft);
  const milestones = draft.updates.filter((update) => !isPost(update));

  const value = (phase: Status) =>
    phase === "completed"
      ? draft.year
      : (draft.phaseDates?.[phase as DatedPhase] ?? "");
  const unclearEvent = (milestone: ListUpdate) =>
    showErrors && Boolean(milestone.date.trim()) && !eventDate(milestone).valid;
  const unclear = (typed: string, year = false) =>
    showErrors &&
    Boolean(typed.trim()) &&
    !(year ? validYear(typed.trim()) : validDate(storedDate(typed)));

  const setSkipped = (phase: SkippablePhase, skip: boolean) => {
    const others = (draft.skippedPhases ?? []).filter(
      (other) => other !== phase,
    );
    const skipped = skip
      ? skippablePhases.filter(
          (other) => other === phase || others.includes(other),
        )
      : others;
    // Taking off the phase it's in moves it on to the next, or back from
    // the end.
    const left = phases.filter((other) => other !== phase || !skip);
    const position = statusOrder.indexOf(phase);
    const status =
      skip && phase === draft.status
        ? (left.find((other) => statusOrder.indexOf(other) > position) ??
          left.at(-1)!)
        : draft.status;
    change({ skippedPhases: skipped, status });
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

  const skipped = skippablePhases.filter((phase) => !phases.includes(phase));
  const detailed =
    Object.values(draft.phaseSources ?? {}).some(Boolean) ||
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
          undatable: (phase) =>
            phase === "completed" && draft.status === "proposed",
          invalid: (phase) => unclear(value(phase), phase === "completed"),
          setValue: (phase, text) =>
            change(
              phase === "completed"
                ? { year: text }
                : { phaseDates: { ...draft.phaseDates, [phase]: text } },
            ),
          setNow: (status, nowAt) => change({ status, nowAt }),
          remove: (phase) => setSkipped(phase as SkippablePhase, true),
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
        {skipped.map((phase) => (
          <button
            key={phase}
            type="button"
            className={chip}
            aria-label={`Legg til ${phaseLabels[phase]}`}
            onClick={() => setSkipped(phase, false)}
          >
            <Plus size={12} aria-hidden="true" />
            {phaseLabels[phase]}
          </button>
        ))}
        {draft.status === "proposed" && (
          <button
            type="button"
            className={cx(
              chip,
              "aria-pressed:border-solid aria-pressed:border-ink-soft aria-pressed:text-ink",
            )}
            aria-pressed={Boolean(draft.shelved)}
            data-tooltip="Et forslag som er lagt bort: vises som Foreslått, men svakere på kartet"
            onClick={() => change({ shelved: !draft.shelved || undefined })}
          >
            {draft.shelved && <Check size={12} aria-hidden="true" />}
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
          {phases.map((phase) => {
            const date = value(phase).trim();
            const label = stepLabels[phase];
            return (
              <li key={phase} className="py-2">
                <p className="text-ui leading-5 font-medium text-ink">
                  {label}
                  {date && (
                    <span className="font-normal text-muted"> · {date}</span>
                  )}
                </p>
                {sourceField(
                  label.toLowerCase(),
                  draft.phaseSources?.[phase],
                  (url) =>
                    change({
                      phaseSources: { ...draft.phaseSources, [phase]: url },
                    }),
                )}
                {/* When it was due before: most delays predate Planfri. */}
                {phase === "completed" && draft.status !== "proposed" && (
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
