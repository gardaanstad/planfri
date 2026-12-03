"use client";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { ArrowRight, Check, ChevronDown, CircleDashed, Pencil, TriangleAlert } from "lucide-react";
import EmptyState, { LoadingState } from "./empty-state";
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
 * rows parted by hairlines, the wash bleeding 12px past the text (8px on
 * phones) while closed.
 */
const listRow = "-mx-3 rounded-xl px-3 max-md:-mx-2 max-md:px-2";
const rowWash = (expanded: boolean) =>
  !expanded && [
    "hover:bg-ink/[0.05] pointer-coarse:active:bg-ink/[0.05]",
    "dark:hover:bg-surface-muted/65 dark:pointer-coarse:active:bg-surface-muted/65",
  ];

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

function StatusLabel({ row }: { row: CheckQueueRow }) {
  const { status, shelved } = row.project;
  return (
    <span
      className={cx(
        "inline-flex h-6 shrink-0 items-center gap-1.5 text-xs text-muted",
      )}
    >
      <i
        className={cx("size-2 rounded-full", statusTone[status].dot)}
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

  const facts: [string, string][] = [
    ["Sted", projectPlace(project)],
    ["Tidslinje", timeline(row)],
    [
      "Sist endret",
      row.lastChange ? formatDateYear(new Date(row.lastChange).toISOString()) : "–",
    ],
  ];

  return (
    <article
      className={cx(listRow, rowWash(expanded))}
      aria-labelledby={`${bodyId}-title`}
      data-check-row={project.id}
      data-expanded={expanded || undefined}
    >
      <button
        type="button"
        className="flex w-full items-center gap-3 py-3 text-left outline-offset-[-2px]"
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
          <span className="min-w-0 truncate text-xs text-muted" data-summary="">
            {first.reason}
            {more(issues.length - 1)}
          </span>
        </span>
        <StatusLabel row={row} />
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
            <div className="space-y-4 pb-4">
              <ul className="divide-y divide-border" aria-label="Avvik">
                {issues.map((issue) => (
                  <li
                    key={issue.check}
                    className="flex min-h-10 items-center gap-3 py-1.5 first:pt-0"
                    data-check={issue.check}
                  >
                    <span
                      className={cx(
                        "size-1.75 shrink-0 rounded-full",
                        issue.severity === "serious"
                          ? "bg-warning"
                          : "bg-border-strong",
                      )}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 text-ui text-ink-soft">
                      {issue.reason}
                    </span>
                    <button
                      type="button"
                      className={button(
                        textTone,
                        "-my-1 min-h-8 shrink-0 rounded-lg px-1.5 text-xs",
                      )}
                      disabled={Boolean(busy)}
                      onClick={() => void silence(issue)}
                    >
                      {busy === issue.check ? (
                        "Lagrer …"
                      ) : (
                        <>
                          <Check size={14} aria-hidden="true" />
                          Ser riktig ut
                        </>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
              <dl className="grid grid-cols-[104px_minmax(0,1fr)] text-ui leading-5 max-md:grid-cols-[88px_minmax(0,1fr)]">
                {facts.map(([label, value]) => (
                  <div key={label} className="contents">
                    <dt className="border-t border-border py-1.5 text-muted">
                      {label}
                    </dt>
                    <dd className="border-t border-border py-1.5 pl-3 font-medium wrap-anywhere">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
              {error && (
                <p role="alert" className="text-ui text-danger">
                  {error}
                </p>
              )}
              <div className="flex min-h-9 items-center gap-3 border-t border-border pt-3">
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
                    className={openLink}
                    data-press=""
                    onClick={() => onOpenProject(project.id)}
                  >
                    Åpne prosjekt
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                ) : (
                  <a href={projectHref(project.id, project.slug)} className={openLink}>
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
 * project, those with a wrong status first. Moderators only.
 */
export default function CheckQueue({
  onKeyDown,
  onOpenProject,
  onEditProject,
  onChange,
}: {
  /** Moves between rows (j / k, arrow keys). */
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  onOpenProject?: (projectId: string) => void;
  onEditProject?: (projectId: string) => void;
  /** After a change, which changes the count in the account menu. */
  onChange?: () => void;
}) {
  const [rows, setRows] = useState<CheckQueueRow[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    apiRequest<CheckQueueRow[]>("/api/checks")
      .then((next) => {
        if (current) setRows(next);
      })
      .catch((error) => {
        if (current)
          setLoadError(errorMessage(error, "Kunne ikke hente ettersynet."));
      });
    return () => {
      current = false;
    };
  }, []);

  async function mutate(mutation: CheckMutation, message: string) {
    const next = await apiRequest<CheckQueueRow[]>("/api/checks", {
      method: "POST",
      body: JSON.stringify(mutation),
    });
    setRows(next);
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

  if (!rows)
    return (
      <LoadingState className="min-h-40" error={loadError}>
        Henter ettersyn …
      </LoadingState>
    );
  if (!rows.length)
    return (
      <EmptyState
        level={2}
        className="py-14"
        icon={<Check size={24} />}
        title="Ingenting å sjekke"
      />
    );
  // Wrong facts first, then what's missing: each under its own head, so the
  // tab's count (the first group's) reads as what it counts.
  const groups = [
    {
      id: "serious",
      title: "Bør sjekkes",
      icon: TriangleAlert,
      tone: "text-warning",
      rows: rows.filter((row) => serious(row.issues)),
    },
    {
      id: "minor",
      title: "Mangler opplysninger",
      icon: CircleDashed,
      tone: "text-muted",
      rows: rows.filter((row) => !serious(row.issues)),
    },
  ].filter((group) => group.rows.length);
  return (
    <div onKeyDown={onKeyDown} data-check-queue="">
      {groups.map(({ id, title, icon: Icon, tone, rows: groupRows }) => (
        <section
          key={id}
          aria-labelledby={`check-group-${id}`}
          className="mt-3 first:mt-0"
          data-check-group={id}
        >
          <h2
            id={`check-group-${id}`}
            className="flex min-h-9 items-center gap-2 border-b border-border text-ui font-medium text-ink"
          >
            <Icon size={16} aria-hidden="true" className={cx("shrink-0", tone)} />
            {title}
            <span className="rounded-full bg-surface-muted px-1.75 py-px text-xs font-semibold text-muted tabular-nums">
              {groupRows.length}
            </span>
          </h2>
          <ul className="list-none divide-y divide-border p-0">
            {groupRows.map((row) => (
              <li key={row.project.id}>
                <CheckRowView
                  row={row}
                  expanded={openId === row.project.id}
                  onToggle={() =>
                    setOpenId(
                      openId === row.project.id ? null : row.project.id,
                    )
                  }
                  onMutate={mutate}
                  onOpenProject={onOpenProject}
                  onEditProject={onEditProject}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
