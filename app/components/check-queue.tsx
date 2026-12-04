"use client";
import { useId, useState } from "react";
import { ArrowRight, Check, ChevronDown, CircleDashed, Pencil, TriangleAlert } from "lucide-react";
import ReviewSection from "./review-section";
import { apiRequest, errorMessage } from "../lib/api-client";
import { cx } from "../lib/cn";
import {
  finishYear,
  formatDateYear,
  formatPhaseDate,
  projectHref,
  projectPhases,
  projectPlace,
  statuses,
} from "../lib/data";
import { phaseLabels } from "../lib/project-timeline";
import type {
  CheckIssue,
  CheckMutation,
  CheckQueueRow,
} from "../lib/project-checks";
import { button, statusTone, textTone } from "../lib/ui";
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

/** The dated phases on its timeline, as Tidslinje shows them. */
function timeline(row: CheckQueueRow) {
  const project = row.project;
  // Undated phases are left out, but a missing Ferdig year shows, unless
  // it is only proposed.
  return projectPhases(project)
    .flatMap((phase) => {
      const date =
        phase === "completed"
          ? finishYear(project)
          : (project.phaseDates?.[phase] ?? "");
      if (!date && (phase !== "completed" || project.status === "proposed"))
        return [];
      return [`${phaseLabels[phase]} ${date ? formatPhaseDate(date) : "–"}`];
    })
    .join(" · ") || "–";
}

function CheckRowView({
  row,
  expanded,
  onToggle,
  onMutate,
  onOpenProject,
  onEditProject,
}: {
  row: CheckQueueRow;
  expanded: boolean;
  onToggle: () => void;
  onMutate: (mutation: CheckMutation, message: string) => Promise<void>;
  onOpenProject?: (projectId: string) => void;
  onEditProject?: (projectId: string) => void;
}) {
  const bodyId = useId();
  const [mounted, setMounted] = useState(expanded);
  if (expanded && !mounted) setMounted(true);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const { project, issues } = row;
  const [first] = issues;

  async function silence(issue: CheckIssue) {
    if (busy) return;
    setBusy(issue.check);
    setError("");
    try {
      await onMutate(
        { action: "silence", projectId: project.id, check: issue.check },
        "Markert som riktig",
      );
    } catch (failure) {
      setError(errorMessage(failure, "Kunne ikke lagre."));
    }
    setBusy(undefined);
  }

  const changed = row.lastChange
    ? formatDateYear(new Date(row.lastChange).toISOString())
    : "";

  // Closed: the title and the first issue. Open: the issues themselves, each
  // with its "Ser riktig ut", then the facts they're about in a quiet line.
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
            <span className="min-w-0 truncate text-xs text-muted" data-summary="">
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
            <div className="pt-1 pb-2">
              <ul aria-label="Avvik">
                {issues.map((issue) => (
                  <li
                    key={issue.check}
                    className="flex min-h-9 items-center gap-2.5"
                    data-check={issue.check}
                  >
                    <span
                      className={cx(
                        "size-1.5 shrink-0 rounded-full",
                        issue.severity === "serious"
                          ? "bg-warning"
                          : "bg-border-strong",
                      )}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 py-1.5 text-ui leading-5 text-ink">
                      {issue.reason}
                    </span>
                    <button
                      type="button"
                      className="relative inline-flex min-h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs font-medium text-muted hover:bg-ink/[0.05] hover:text-ink disabled:opacity-45 after:absolute after:inset-x-0 after:-inset-y-1"
                      disabled={Boolean(busy)}
                      onClick={() => void silence(issue)}
                    >
                      {busy === issue.check ? (
                        "Lagrer …"
                      ) : (
                        <>
                          <Check size={13} aria-hidden="true" />
                          Ser riktig ut
                        </>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs leading-5 text-muted" data-check-facts="">
                {timeline(row)}
                {changed && <span className="block">Sist endret {changed}</span>}
              </p>
              {error && (
                <p role="alert" className="mt-2 text-ui text-danger">
                  {error}
                </p>
              )}
              <div className="mt-2 -ml-1.5 flex items-center gap-1">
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
              </div>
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
  async function mutate(mutation: CheckMutation, message: string) {
    const next = await apiRequest<CheckQueueRow[]>("/api/checks", {
      method: "POST",
      body: JSON.stringify(mutation),
    });
    onRows(next);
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

  // Wrong facts first, then what's missing: each under its own head, so the
  // button's count (the first group's) reads as what it counts.
  const groups = [
    {
      id: "serious",
      title: "Bør sjekkes",
      icon: TriangleAlert,
      tone: "text-warning",
      open: true,
      rows: rows.filter((row) => serious(row.issues)),
    },
    {
      id: "minor",
      title: "Mangler opplysninger",
      icon: CircleDashed,
      tone: "text-muted",
      open: false,
      rows: rows.filter((row) => !serious(row.issues)),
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
      <ul className="list-none divide-y divide-border p-0" data-check-group={id}>
        {groupRows.map((row) => (
          <li key={row.project.id}>
            <CheckRowView
              row={row}
              expanded={openId === row.project.id}
              onToggle={() => onToggle(row.project.id)}
              onMutate={mutate}
              onOpenProject={onOpenProject}
              onEditProject={onEditProject}
            />
          </li>
        ))}
      </ul>
    </ReviewSection>
  ));
}
