"use client";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  CircleDashed,
  LoaderCircle,
  Pencil,
  TriangleAlert,
} from "lucide-react";
import EmptyState from "./empty-state";
import { apiRequest, errorMessage } from "../lib/api-client";
import { cn } from "../lib/cn";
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
import { statusTone, textButton } from "../lib/ui";
import { notify } from "./toast";

const openLink =
  "relative inline-flex min-h-8 items-center gap-1 text-ui font-medium text-accent hover:underline hover:underline-offset-4 after:absolute after:inset-x-0 after:-inset-y-1.5";

const serious = (issues: CheckIssue[]) =>
  issues.some((issue) => issue.severity === "serious");

/** "2 til", after the first issue on a closed row. */
const more = (count: number) => (count > 0 ? ` · ${count} til` : "");

function SeverityIcon({ issues }: { issues: CheckIssue[] }) {
  const high = serious(issues);
  const Icon = high ? TriangleAlert : CircleDashed;
  const label = high ? "Bør sjekkes" : "Mangler opplysninger";
  return (
    <span
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-full bg-surface-muted",
        high ? "text-warning" : "text-ink-soft",
      )}
      data-severity={high ? "serious" : "minor"}
      data-tooltip={label}
    >
      <Icon size={16} aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

function StatusLabel({ row }: { row: CheckQueueRow }) {
  const { status, shelved } = row.project;
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 text-xs font-medium",
        statusTone[status].badge,
      )}
    >
      <i
        className={cn("size-1.75 rounded-full", statusTone[status].dot)}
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
      className={cn(
        !expanded && [
          "hover:bg-ink/[0.05] pointer-coarse:active:bg-ink/[0.05]",
          "dark:hover:bg-surface-muted/65 dark:pointer-coarse:active:bg-surface-muted/65",
        ],
      )}
      aria-labelledby={`${bodyId}-title`}
      data-check-row={project.id}
      data-expanded={expanded || undefined}
    >
      <button
        type="button"
        className="flex w-full items-center gap-3 px-4 py-3 text-left outline-offset-[-2px] max-md:px-3.5"
        aria-expanded={expanded}
        aria-controls={bodyId}
        onClick={onToggle}
        data-row-toggle=""
      >
        <SeverityIcon issues={issues} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span
            id={`${bodyId}-title`}
            className="min-w-0 truncate text-item text-ink"
          >
            {project.title}
          </span>
          <span className="min-w-0 truncate text-xs text-muted" data-summary="">
            {first.reason}
            {more(issues.length - 1)}
          </span>
        </span>
        <StatusLabel row={row} />
        <ChevronDown
          size={16}
          aria-hidden="true"
          className={cn(
            "shrink-0 text-muted transition-transform duration-280 ease-out-soft motion-reduce:transition-none",
            expanded && "rotate-180",
          )}
        />
      </button>
      <div
        id={bodyId}
        className={cn(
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
            <div className="space-y-4 px-4 pb-4 pl-15 max-md:px-3.5">
              <ul className="divide-y divide-border" aria-label="Avvik">
                {issues.map((issue) => (
                  <li
                    key={issue.check}
                    className="flex min-h-10 items-center gap-3 py-1.5 first:pt-0"
                    data-check={issue.check}
                  >
                    <span
                      className={cn(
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
                      className={cn(
                        textButton,
                        "-my-1 min-h-8 shrink-0 px-1.5 text-xs",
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
              <dl className="grid grid-cols-[104px_minmax(0,1fr)] text-ui leading-normal max-md:grid-cols-[88px_minmax(0,1fr)]">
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
                    className={cn(textButton, "min-h-8 px-1.5 text-ui")}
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
                  <a href={projectHref(project.id)} className={openLink}>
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

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-xs">
      {!rows ? (
        <p
          role="status"
          className="flex min-h-40 items-center justify-center gap-2 text-sm text-muted"
        >
          {loadError || (
            <>
              <LoaderCircle
                size={18}
                className="animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
              Henter ettersyn …
            </>
          )}
        </p>
      ) : rows.length ? (
        <ul
          className="list-none divide-y divide-border p-0"
          onKeyDown={onKeyDown}
          data-check-queue=""
        >
          {rows.map((row) => (
            <li key={row.project.id}>
              <CheckRowView
                row={row}
                expanded={openId === row.project.id}
                onToggle={() =>
                  setOpenId(openId === row.project.id ? null : row.project.id)
                }
                onMutate={mutate}
                onOpenProject={onOpenProject}
                onEditProject={onEditProject}
              />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          level={2}
          className="py-14"
          icon={<Check size={24} />}
          title="Ingenting å sjekke"
        />
      )}
    </div>
  );
}
