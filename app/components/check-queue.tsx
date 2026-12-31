"use client";
import { type ReactNode, useId, useMemo, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  CircleDashed,
  Pencil,
  TriangleAlert,
} from "lucide-react";
import ReviewSection from "./review-section";
import { apiRequest, errorMessage } from "../lib/api-client";
import { cx } from "../lib/cn";
import { osloDay } from "../lib/consultations";
import {
  formatDateYear,
  formatPhaseDate,
  type ListProject,
  type PhaseStep,
  type Project,
  projectHref,
  projectPlace,
  unknownDeveloper,
  statuses,
} from "../lib/data";
import {
  type CheckId,
  type CheckIssue,
  type CheckMutation,
  type CheckQueueRow,
  finishStep,
  phaseOutOfOrder,
  stepPassed,
  unsourcedSteps,
} from "../lib/project-checks";
import {
  moveTo,
  type Standing,
  standing,
  standingChoices,
  standingOf,
  stepLabels,
} from "../lib/timeline";
import { applyChanges } from "../lib/suggestions";
import {
  button,
  filledButton,
  primaryTone,
  statusTone,
  textTone,
} from "../lib/ui";
import { useCommunity, useProjectRecord } from "./community-provider";
import {
  changedFields,
  changesToSave,
  fields,
  finalize,
  toDraft,
} from "./project-edit";
import { notify } from "./toast";

const openLink =
  "relative inline-flex min-h-8 items-center gap-1 text-ui font-medium text-accent hover:underline hover:underline-offset-4 after:absolute after:inset-x-0 after:-inset-y-1.5";

/**
 * A row of the review lists (Forslag, Ettersyn): no frame of its own, the
 * rows parted by hairlines. Its head (the whole row while closed) washes
 * under the pointer, bleeding 12px past the text (8px on phones) and
 * standing 4px off the hairlines, open or closed.
 */
const listRow = "my-1";
const rowToggle = cx(
  "-mx-3 flex w-[calc(100%+24px)] items-center gap-3 rounded-xl px-3 py-2 text-left outline-offset-[-2px] max-md:-mx-2 max-md:w-[calc(100%+16px)] max-md:px-2",
  "hover:bg-ink/[0.05] pointer-coarse:active:bg-ink/[0.05]",
  "dark:hover:bg-surface-muted/65 dark:pointer-coarse:active:bg-surface-muted/65",
);

const serious = (issues: CheckIssue[]) =>
  issues.some((issue) => issue.severity === "serious");

/** "2 til", after the first issue on a closed row. */
const more = (count: number) => (count > 0 ? ` · ${count} til` : "");

/** Read out per row; the group's head shows it. */
function SeverityLabel({ issues }: { issues: CheckIssue[] }) {
  const high = serious(issues);
  return (
    <span className="sr-only" data-severity={high ? "serious" : "minor"}>
      {high ? "Bør sjekkes" : "Mangler opplysninger"}
    </span>
  );
}

/** Its status as the list shows it: its mark in colour, its name. */
function StatusLabel({ row }: { row: CheckQueueRow }) {
  const { status, shelved } = row.project;
  return (
    <span className="inline-flex items-center gap-1.5">
      <i
        className={cx("size-2 shrink-0 rounded-full", statusTone[status].dot)}
        aria-hidden="true"
      />
      {statuses[status].label}
      {status === "proposed" && shelved && " · lagt på is"}
    </span>
  );
}

/**
 * What each check's fix edits in place, as the editor's draft holds them.
 * Drawings, photos and staleness have none: they're drawn, added or looked into in the editor.
 */
const issueKeys: Partial<Record<CheckId, (keyof Project)[]>> = {
  // Where it stands, its dates and their sources are all its timeline's.
  "start-passed": ["timeline"],
  overdue: ["timeline"],
  "finish-passed": ["timeline"],
  "phase-order": ["timeline"],
  "no-finish": ["timeline"],
  "description-source": ["descriptionSource"],
  "budget-source": ["budgetSource"],
  "date-sources": ["timeline"],
  developer: ["developer"],
  website: ["website"],
};

/**
 * What's been changed in an issue's own fields, as what to do rather than
 * what comes of it: each issue saves alone, and several may be about the
 * same timeline, which then takes the others' as they're saved.
 */
type IssueEdit = {
  /** Where the project stands, chosen anew. */
  standing?: Standing;
  /** Its steps' dates and sources, by the step's id. */
  steps?: Record<string, Partial<PhaseStep>>;
  fields?: Partial<Project>;
};

/** The draft with one issue's edit made to it. */
function edited(start: Project, edit: IssueEdit | undefined): Project {
  if (!edit) return start;
  const timeline = edit.standing
    ? moveTo(start.timeline, edit.standing, osloDay(Date.now()).slice(0, 7))
    : start.timeline;
  return {
    ...start,
    ...edit.fields,
    timeline: edit.steps
      ? timeline.map((step) => ({ ...step, ...edit.steps![step.id] }))
      : timeline,
  };
}

/** A small field with its name inside, before the value. */
const inlineFrame = cx(
  "flex min-h-9 min-w-0 items-center rounded-lg border bg-surface focus-within:ring-3",
  "border-border-strong focus-within:border-accent/55 focus-within:ring-accent/12",
  "has-disabled:opacity-45 pointer-coarse:min-h-10",
);
const inlineName = "shrink-0 pl-2.5 text-xs text-muted";
const inlineInput =
  "h-full min-h-8 w-full min-w-0 flex-1 bg-transparent px-2.5 text-ui text-ink outline-none placeholder:text-muted/80 max-md:text-base";

function InlineField({
  name,
  label,
  value,
  placeholder,
  onChange,
  className,
  disabled,
  inputMode,
}: {
  name?: string;
  /** Its accessible name, where it shows none. */
  label?: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
  className?: string;
  disabled?: boolean;
  inputMode?: "numeric" | "url" | "text";
}) {
  return (
    <label className={cx(inlineFrame, className)}>
      {name && <span className={inlineName}>{name}</span>}
      <input
        className={inlineInput}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        inputMode={inputMode}
        type={inputMode === "url" ? "url" : "text"}
        aria-label={name ? undefined : label}
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function StatusField({
  value,
  onChange,
  disabled,
}: {
  value: Standing;
  onChange: (value: Standing) => void;
  disabled?: boolean;
}) {
  return (
    <label className={cx(inlineFrame, "relative shrink-0 pr-7")}>
      <select
        aria-label="Status"
        className={cx(inlineInput, "appearance-none pr-0")}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value as Standing)}
      >
        {standingChoices.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </select>
      <ChevronDown
        size={14}
        aria-hidden="true"
        className="pointer-events-none absolute right-2 text-muted"
      />
    </label>
  );
}

const dateHint = "år eller mm.åååå";

/**
 * An issue as the research skill reads it: the JSON keys that fix it (its
 * phases are Planfri's statuses, its steps the `timeline` list's) and
 * what's wrong, in a line. A drawing and a photo are the moderator's; the
 * skill sends neither.
 */
function agentLine(
  issue: CheckIssue,
  project: Project,
  lastChange?: number,
  now = Date.now(),
): string | null {
  const status = statuses[project.status].label;
  const labels = stepLabels(project.timeline);
  const named = (index: number) => {
    const step = project.timeline[index];
    return `${step.shelved ? "shelved" : step.phase}${step.date ? ` ${formatPhaseDate(step.date)}` : ""} (${labels[index]})`;
  };
  switch (issue.check) {
    case "start-passed": {
      const passed = stepPassed(project, now);
      return `timeline: står som ${status}, men steget ${passed ? named(passed.index) : "foran"} er passert; send hele timeline med now der prosjektet er`;
    }
    case "overdue":
    case "finish-passed": {
      const finish = finishStep(project);
      return `timeline: står som ${status}, men ${finish ? named(finish.index) : "ferdig"} er passert; send hele timeline med now der prosjektet er`;
    }
    case "phase-order":
      return `timeline: ${issue.reason}`;
    case "no-finish":
      return "timeline: completed mangler dato";
    case "description-source":
      return "description: mangler kilde; send den sitert fra én side, med sources.description";
    case "budget-source":
      return "budget: mangler kilde; send budget med sources.budget";
    case "date-sources":
      return `timeline: mangler source for ${unsourcedSteps(project)
        .map(({ index }) => named(index))
        .join(", ")}; send hele timeline, hvert steg med sin source`;
    case "developer":
      return "developer: mangler";
    case "website":
      return "website: mangler";
    case "stale":
      return `ingenting nytt${
        lastChange
          ? ` siden ${formatDateYear(new Date(lastChange).toISOString())}`
          : ""
      }: se etter ny status, events og consultations`;
    case "drawing":
    case "photo":
      return null;
  }
}

/**
 * A row's issues as a prompt for the research skill, in the form it starts
 * an agent with for a project on Planfri, then what Ettersyn found; none
 * when there's nothing for an agent to fix.
 */
function agentPrompt(project: Project, row: CheckQueueRow) {
  const found = row.issues
    .map((issue) => agentLine(issue, project, row.lastChange))
    .filter((line) => line !== null);
  if (!found.length) return null;
  const known = [
    project.developer !== unknownDeveloper && project.developer,
    projectPlace(project),
  ].filter(Boolean);
  return [
    `$research ${project.title} (${known.join(", ")}). On Planfri as ${project.id}: send only what's missing or wrong.`,
    "",
    "Ettersyn fant:",
    ...found.map((line) => `- ${line}`),
  ].join("\n");
}

/**
 * An open row: each issue with what fixes it in place, and one button that
 * approves it as it is ("Godkjenn") or, once changed, saves the change.
 */
function RowBody({
  row,
  listed,
  onMutate,
  onSaved,
  onOpenProject,
  onEditProject,
}: {
  row: CheckQueueRow;
  listed: ListProject;
  onMutate: (mutation: CheckMutation, message: string) => Promise<void>;
  onSaved: () => Promise<void>;
  onOpenProject?: (projectId: string) => void;
  onEditProject?: (projectId: string) => void;
}) {
  const { editProject } = useCommunity();
  const record = useProjectRecord(listed);
  // Until the record arrives, the fields show the list's form, unchangeable.
  const base = useMemo(
    () =>
      record ??
      ({
        ...listed,
        description: "",
        updates: [],
      } as unknown as Project),
    [record, listed],
  );
  const start = useMemo(() => toDraft(base), [base]);
  const [edits, setEdits] = useState<Partial<Record<CheckId, IssueEdit>>>({});
  const [busy, setBusy] = useState<CheckId>();
  const [errors, setErrors] = useState<Partial<Record<CheckId, string>>>({});
  const ready = Boolean(record);
  // What has passed is told by when the row was opened.
  const [now] = useState(() => Date.now());

  const draftOf = (check: CheckId) => edited(start, edits[check]);
  const edit = (check: CheckId, patch: IssueEdit) => {
    setEdits((current) => {
      const before = current[check];
      return {
        ...current,
        [check]: {
          ...before,
          ...patch,
          ...(patch.fields && { fields: { ...before?.fields, ...patch.fields } }),
          ...(patch.steps && { steps: { ...before?.steps, ...patch.steps } }),
        },
      };
    });
    setErrors((current) => ({ ...current, [check]: undefined }));
  };
  const takeBack = (check: CheckId) =>
    setEdits((current) => ({ ...current, [check]: undefined }));
  const changed = (check: CheckId) => {
    if (!edits[check]) return false;
    const draft = draftOf(check);
    return (issueKeys[check] ?? []).some(
      (key) => JSON.stringify(draft[key] ?? "") !== JSON.stringify(start[key] ?? ""),
    );
  };

  async function run(check: CheckId, task: () => Promise<void>) {
    if (busy) return;
    setBusy(check);
    setErrors((current) => ({ ...current, [check]: undefined }));
    try {
      await task();
    } catch (failure) {
      setErrors((current) => ({
        ...current,
        [check]: errorMessage(failure, "Kunne ikke lagre."),
      }));
    }
    setBusy(undefined);
  }

  function save(check: CheckId) {
    const issueDraft = draftOf(check);
    const ids = changedFields(issueDraft, base);
    if (!ids.length) return takeBack(check);
    const problem = ids
      .map((id) => fields[id].error?.(finalize(issueDraft)))
      .find(Boolean);
    if (problem) {
      setErrors((current) => ({ ...current, [check]: problem }));
      return;
    }
    void run(check, async () => {
      const changes = changesToSave(issueDraft, ids);
      await editProject(base.id, (current) => applyChanges(current, changes, { trusted: true }));
      takeBack(check);
      await onSaved();
      notify("Lagret");
    });
  }

  const approve = (check: CheckId) =>
    void run(check, () =>
      onMutate(
        { action: "silence", projectId: row.project.id, check },
        "Godkjent",
      ),
    );

  const changeStep = (id: string, patch: Partial<PhaseStep>, check: CheckId) =>
    edit(check, { steps: { [id]: { ...edits[check]?.steps?.[id], ...patch } } });
  /** A step's date as its issue's draft has it, as typed, by its id. */
  const dateField = (id: string | undefined, check: CheckId, named = true) => {
    const steps = draftOf(check).timeline;
    const index = steps.findIndex((step) => step.id === id);
    if (index < 0) return null;
    const step = steps[index];
    const labels = stepLabels(steps);
    return (
      <InlineField
        key={step.id}
        name={named ? labels[index] : undefined}
        label={labels[index]}
        value={step.date ?? ""}
        placeholder={step.phase === "completed" || !named ? "åååå" : dateHint}
        inputMode="text"
        className={named ? "flex-1 basis-40" : "w-24"}
        disabled={!ready}
        onChange={(value) => changeStep(step.id, { date: value }, check)}
      />
    );
  };
  // Where it stands, changed as a status select changes it: on along its
  // way, or a step back of its own (see `moveTo`).
  const statusField = (check: CheckId) => (
    <StatusField
      key="status"
      value={standingOf(standing(draftOf(check).timeline))}
      disabled={!ready}
      onChange={(choice) => edit(check, { standing: choice })}
    />
  );
  const textField = (
    key: "descriptionSource" | "budgetSource" | "developer" | "website",
    check: CheckId,
    placeholder: string,
  ) => (
    <InlineField
      label={
        key === "descriptionSource"
          ? "Kilde for beskrivelsen"
          : key === "budgetSource"
            ? "Kilde for budsjettet"
          : key === "developer"
            ? "Utvikler"
            : "Nettside"
      }
      value={draftOf(check)[key] ?? ""}
      placeholder={placeholder}
      inputMode={key === "developer" ? "text" : "url"}
      className="w-full"
      disabled={!ready}
      onChange={(value) => edit(check, { fields: { [key]: value } })}
    />
  );
  const editorButton = (label: string) =>
    onEditProject ? (
      <button
        type="button"
        className={cx(
          button(textTone, "min-h-9 rounded-lg px-1.5 text-ui"),
          "-ml-1.5",
        )}
        onClick={() => onEditProject(row.project.id)}
      >
        <Pencil size={14} aria-hidden="true" />
        {label}
      </button>
    ) : null;

  /** The field an issue is about, and what fixes it. */
  function view(issue: CheckIssue): { name: string; controls: ReactNode } {
    const { check } = issue;
    switch (check) {
      case "start-passed":
        return {
          name: "Status",
          controls: [
            statusField(check),
            dateField(stepPassed(base, now)?.step.id, check, false),
          ],
        };
      case "overdue":
      case "finish-passed":
        return {
          name: "Status",
          controls: [
            statusField(check),
            dateField(finishStep(base)?.step.id, check, false),
          ],
        };
      case "phase-order": {
        const order = phaseOutOfOrder(base);
        return {
          name: "Datoer",
          controls: order && [
            dateField(order.earlier.step.id, check),
            dateField(order.later.step.id, check),
          ],
        };
      }
      case "no-finish":
        return {
          name: "Ferdig",
          controls: dateField(finishStep(base)?.step.id, check, false),
        };
      case "description-source":
        return {
          name: "Beskrivelse",
          controls: textField("descriptionSource", check, "Kilde, https://…"),
        };
      case "budget-source":
        return {
          name: "Budsjett",
          controls: textField("budgetSource", check, "Kilde, https://…"),
        };
      case "date-sources":
        return {
          name: "Kilder",
          controls: unsourcedSteps(base).map(({ step, label, date }) => (
            <InlineField
              key={step.id}
              name={`${label} ${formatPhaseDate(date)}`}
              value={draftOf(check).timeline.find((other) => other.id === step.id)?.source ?? ""}
              placeholder="https://…"
              inputMode="url"
              className="w-full"
              disabled={!ready}
              onChange={(value) => changeStep(step.id, { source: value }, check)}
            />
          )),
        };
      case "developer":
        return {
          name: "Utvikler",
          controls: textField("developer", check, "Mangler"),
        };
      case "website":
        return {
          name: "Nettside",
          controls: textField("website", check, "https://…"),
        };
      case "drawing":
        return { name: "Kart", controls: editorButton("Tegn i editoren") };
      case "photo":
        return { name: "Bilde", controls: editorButton("Legg til i editoren") };
      case "stale":
        return {
          name: "Sist endret",
          controls: (
            <span className="text-ui text-ink-soft">
              {row.lastChange
                ? formatDateYear(new Date(row.lastChange).toISOString())
                : "–"}
            </span>
          ),
        };
    }
  }

  const prompt = agentPrompt(base, row);
  async function copy() {
    if (!prompt) return;
    try {
      await navigator.clipboard.writeText(prompt);
      notify("Kopiert");
    } catch {
      notify("Kunne ikke kopiere.", { error: true });
    }
  }

  // A form of what's wrong: each issue's field by name, what fixes it, and
  // one button that approves it as it is or, once changed, saves it. Only
  // facts likely wrong say why; a missing one shows as its empty field.
  return (
    <>
      <ul aria-label="Avvik">
        {row.issues.map((issue) => {
          const { check } = issue;
          const dirty = changed(check);
          const { name, controls } = view(issue);
          const error = errors[check];
          const note = issue.severity === "serious" || check === "stale";
          return (
            <li
              key={check}
              className="flex items-start gap-3 py-1"
              data-check={check}
              onKeyDown={(event) => {
                if (!(event.target instanceof HTMLInputElement)) return;
                if (event.key === "Enter" && dirty) {
                  event.preventDefault();
                  save(check);
                } else if (event.key === "Escape" && dirty) {
                  // Takes the change back, rather than closing the panel.
                  event.stopPropagation();
                  takeBack(check);
                }
              }}
            >
              <span className="flex min-h-9 w-22 shrink-0 items-center text-ui text-muted max-md:w-20">
                {name}
              </span>
              <div className="min-w-0 flex-1">
                {note && (
                  <p className="flex min-h-9 items-center gap-1.5 text-ui text-ink">
                    {issue.severity === "serious" && (
                      <span
                        className="size-1.5 shrink-0 rounded-full bg-warning"
                        aria-hidden="true"
                      />
                    )}
                    {issue.reason}
                  </p>
                )}
                {!note && <span className="sr-only">{issue.reason}</span>}
                {controls && (
                  <div className="flex flex-wrap items-center gap-2">
                    {controls}
                  </div>
                )}
                {error && (
                  <p role="alert" className="mt-1 text-xs text-danger">
                    {error}
                  </p>
                )}
              </div>
              {dirty ? (
                <button
                  type="button"
                  className={cx(
                    filledButton(
                      primaryTone,
                      "min-h-9 rounded-lg px-3 text-ui",
                    ),
                    "relative shrink-0",
                  )}
                  disabled={Boolean(busy)}
                  onClick={() => save(check)}
                >
                  {busy === check ? "Lagrer …" : "Lagre"}
                </button>
              ) : (
                <button
                  type="button"
                  className="relative grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-ink/[0.05] hover:text-ink disabled:opacity-45"
                  aria-label="Godkjenn"
                  data-tooltip="Ser riktig ut"
                  disabled={Boolean(busy)}
                  onClick={() => approve(check)}
                >
                  <Check size={16} aria-hidden="true" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <RowActions
        project={row.project}
        onCopy={prompt ? () => void copy() : undefined}
        onOpenProject={onOpenProject}
        onEditProject={onEditProject}
      />
    </>
  );
}

/**
 * What closes an open row: Rediger and Åpne prosjekt, and, at the end, the
 * issues copied as a prompt for an agent to research and fix.
 */
function RowActions({
  project,
  onCopy,
  onOpenProject,
  onEditProject,
}: {
  project: CheckQueueRow["project"];
  onCopy?: () => void;
  onOpenProject?: (projectId: string) => void;
  onEditProject?: (projectId: string) => void;
}) {
  return (
    <div className="mt-1.5 -ml-1.5 flex items-center gap-1">
      {onEditProject ? (
        <button
          type="button"
          className={button(textTone, "min-h-8 rounded-lg px-1.5 text-ui")}
          onClick={() => onEditProject(project.id)}
        >
          <Pencil size={14} aria-hidden="true" />
          Rediger
        </button>
      ) : null}
      {onOpenProject ? (
        <button
          type="button"
          className={cx(openLink, "px-1.5")}
          data-press=""
          onClick={() => onOpenProject(project.id)}
        >
          Åpne prosjekt
          <ArrowRight size={14} aria-hidden="true" />
        </button>
      ) : (
        <a
          href={projectHref(project.id, project.slug)}
          className={cx(openLink, "px-1.5")}
        >
          Åpne prosjekt
          <ArrowRight size={14} aria-hidden="true" />
        </a>
      )}
      {onCopy && (
        <button
          type="button"
          className="relative ml-auto grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-ink/[0.05] hover:text-ink"
          aria-label="Kopier for agent"
          data-tooltip="Kopier for agent"
          data-copy-issues=""
          onClick={onCopy}
        >
          <Copy size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function CheckRowView({
  row,
  expanded,
  onToggle,
  onMutate,
  onSaved,
  onOpenProject,
  onEditProject,
}: {
  row: CheckQueueRow;
  expanded: boolean;
  onToggle: () => void;
  onMutate: (mutation: CheckMutation, message: string) => Promise<void>;
  onSaved: () => Promise<void>;
  onOpenProject?: (projectId: string) => void;
  onEditProject?: (projectId: string) => void;
}) {
  const bodyId = useId();
  const [mounted, setMounted] = useState(expanded);
  if (expanded && !mounted) setMounted(true);
  const { projects } = useCommunity();
  const { project, issues } = row;
  const listed = projects.find((item) => item.id === project.id);
  const [first] = issues;

  // Closed: the title and the first issue. Open: its status and place, then
  // the issues, each fixed or approved where it stands.
  return (
    <article
      className={listRow}
      aria-labelledby={`${bodyId}-title`}
      data-check-row={project.id}
      data-expanded={expanded || undefined}
    >
      <button
        type="button"
        className={rowToggle}
        aria-expanded={expanded}
        aria-controls={bodyId}
        onClick={onToggle}
        data-row-toggle=""
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span
            id={`${bodyId}-title`}
            className="min-w-0 truncate text-item text-ink"
          >
            {project.title}
          </span>
          <SeverityLabel issues={issues} />
          {expanded ? (
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
              <StatusLabel row={row} />
              <span aria-hidden="true">·</span>
              <span className="min-w-0 truncate">{projectPlace(project)}</span>
            </span>
          ) : (
            <span
              className="min-w-0 truncate text-xs text-muted"
              data-summary=""
            >
              {first.reason}
              {more(issues.length - 1)}
            </span>
          )}
        </span>
        <ChevronDown
          size={16}
          aria-hidden="true"
          className={cx(
            "shrink-0 text-muted transition-transform duration-280 ease-out-soft motion-reduce:transition-none",
            expanded && "rotate-180",
          )}
        />
      </button>
      <div
        id={bodyId}
        className={cx(
          "grid transition-[grid-template-rows,opacity,visibility] duration-280 ease-out-soft motion-reduce:transition-none",
          expanded
            ? "visible grid-rows-[1fr] opacity-100"
            : "invisible grid-rows-[0fr] opacity-0",
        )}
        inert={!expanded}
        data-row-body=""
      >
        <div className="min-h-0 overflow-hidden">
          {mounted && (
            <div className="pt-0.5 pb-2">
              {listed ? (
                <RowBody
                  row={row}
                  listed={listed}
                  onMutate={onMutate}
                  onSaved={onSaved}
                  onOpenProject={onOpenProject}
                  onEditProject={onEditProject}
                />
              ) : null}
              {!listed && (
                <RowActions
                  project={project}
                  onOpenProject={onOpenProject}
                  onEditProject={onEditProject}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

/**
 * Ettersyn: projects whose facts are likely wrong or missing, one row per
 * project, as two groups of Forslag's list: those likely wrong (open), then
 * those only missing facts (folded). Moderators only; Forslag loads the rows.
 */
export default function CheckQueue({
  rows,
  onRows,
  openId,
  onToggle,
  onOpenProject,
  onEditProject,
  onChange,
}: {
  rows: CheckQueueRow[];
  /** The queue as the server has it after a change. */
  onRows: (rows: CheckQueueRow[]) => void;
  /** The open row's project, one row open at a time across Forslag. */
  openId: string | null;
  onToggle: (projectId: string) => void;
  onOpenProject?: (projectId: string) => void;
  onEditProject?: (projectId: string) => void;
  /** After a change, which changes the count in the account menu. */
  onChange?: () => void;
}) {
  // Rows stay where they stood as they're worked through: a fix that makes
  // one rank lower doesn't move it away under the pointer.
  const settle = (next: CheckQueueRow[]) => {
    const place = new Map(rows.map((row, index) => [row.project.id, index]));
    const at = (row: CheckQueueRow) => place.get(row.project.id) ?? Infinity;
    onRows([...next].sort((a, b) => at(a) - at(b)));
  };
  async function mutate(mutation: CheckMutation, message: string) {
    settle(
      await apiRequest<CheckQueueRow[]>("/api/checks", {
        method: "POST",
        body: JSON.stringify(mutation),
      }),
    );
    onChange?.();
    if (mutation.action === "silence")
      notify(message, {
        undo: () =>
          void mutate({ ...mutation, action: "unsilence" }, "").catch(
            (failure) =>
              notify(errorMessage(failure, "Kunne ikke angre."), {
                error: true,
              }),
          ),
      });
  }

  /** After a fix saved in place: the queue as it reads now. */
  async function reload() {
    settle(await apiRequest<CheckQueueRow[]>("/api/checks"));
    onChange?.();
  }

  // Wrong facts first, then what's missing: each under its own head, so the
  // button's count (the first group's) reads as what it counts.
  // The open row stays in the group it opened in: fixing its last wrong
  // fact doesn't fold it away under what's missing while it's worked on.
  const [stay, setStay] = useState<{ id: string; serious: boolean } | null>(
    null,
  );
  const opened = rows.find((row) => row.project.id === openId);
  if (opened && stay?.id !== openId)
    setStay({ id: opened.project.id, serious: serious(opened.issues) });
  const isSerious = (row: CheckQueueRow) =>
    stay && stay.id === openId && stay.id === row.project.id
      ? stay.serious
      : serious(row.issues);
  const groups = [
    {
      id: "serious",
      title: "Bør sjekkes",
      icon: TriangleAlert,
      tone: "text-warning",
      open: true,
      rows: rows.filter(isSerious),
    },
    {
      id: "minor",
      title: "Mangler opplysninger",
      icon: CircleDashed,
      tone: "text-muted",
      open: false,
      rows: rows.filter((row) => !isSerious(row)),
    },
  ].filter((group) => group.rows.length);
  return groups.map(({ id, title, icon, tone, open, rows: groupRows }) => (
    <ReviewSection
      key={id}
      id={id}
      title={title}
      icon={icon}
      tone={tone}
      count={groupRows.length}
      defaultOpen={open}
    >
      <ul
        className="list-none divide-y divide-border p-0"
        data-check-group={id}
      >
        {groupRows.map((row) => (
          <li key={row.project.id}>
            <CheckRowView
              row={row}
              expanded={openId === row.project.id}
              onToggle={() => onToggle(row.project.id)}
              onMutate={mutate}
              onSaved={reload}
              onOpenProject={onOpenProject}
              onEditProject={onEditProject}
            />
          </li>
        ))}
      </ul>
    </ReviewSection>
  ));
}
