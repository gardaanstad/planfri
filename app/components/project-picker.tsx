"use client";

import { useMemo, useState } from "react";
import { Layers, X } from "lucide-react";
import { type Project, projectPlace, statuses } from "../lib/data";
import { cn } from "../lib/cn";
import { statusTone } from "../lib/ui";
import { useCommunity } from "./community-provider";
import { comboboxMenu, comboboxOption, useCombobox } from "./use-combobox";

const fold = (text: string) => text.trim().toLocaleLowerCase("nb");
const byTitle = new Intl.Collator("nb").compare;
/** Options shown at most, so a long list stays quick to scan. */
const shownMax = 40;

/**
 * Projects picked by searching for them: one (`Del av`) or several
 * (`Henger sammen med`). Picked projects show as chips, each with a ✕;
 * typing lists those whose title, place or developer match, A–Å, under
 * the field to pick from.
 */
export default function ProjectPicker({
  value,
  onChange,
  candidates,
  multiple = false,
  className,
  label,
  placeholder,
  emptyText = "Ingen treff",
  chips = true,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  /** Which projects can be picked. */
  candidates: (project: Project) => boolean;
  multiple?: boolean;
  /** The field's classes, as the form's other fields. */
  className?: string;
  label: string;
  placeholder: string;
  emptyText?: string;
  /** Picked projects as chips over the field; off where they're listed apart. */
  chips?: boolean;
}) {
  const { projects } = useCommunity();
  const [query, setQuery] = useState("");

  const byId = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects],
  );
  const picked = value
    .map((id) => byId.get(id))
    .filter((project): project is Project => Boolean(project));
  const needle = fold(query);
  const matches = useMemo(
    () =>
      projects
        .filter(
          (project) =>
            !value.includes(project.id) &&
            candidates(project) &&
            (!needle ||
              fold(
                `${project.title} ${project.city} ${project.district} ${project.developer}`,
              ).includes(needle)),
        )
        .sort((a, b) => byTitle(a.title, b.title))
        .slice(0, shownMax),
    [projects, value, candidates, needle],
  );
  // A single pick, once made, shows as its chip in place of the field.
  const full = !multiple && picked.length > 0;

  const combobox = useCombobox({
    count: matches.length,
    onChoose: (index) => pick(matches[index]),
    minWidth: 260,
  });
  const pick = (project: Project) => {
    onChange(multiple ? [...value, project.id] : [project.id]);
    // Picking several, the list stays open on what's typed for the next.
    if (multiple) return;
    setQuery("");
    combobox.close();
    // A single pick takes the field's place; focus stays in the row.
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(`[data-picked="${CSS.escape(project.id)}"] button`)
        ?.focus({ preventScroll: true }),
    );
  };
  const unpick = (id: string) => {
    onChange(value.filter((item) => item !== id));
    if (!multiple) requestAnimationFrame(() => combobox.input.current?.focus());
  };

  return (
    <div className="min-w-0 py-1.5" data-project-picker={label}>
      {chips && picked.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={label}>
          {picked.map((project) => (
            <li
              key={project.id}
              className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-lg border border-border-strong py-0.5 pr-0.5 pl-2.5 text-ui text-ink"
              data-picked={project.id}
            >
              {project.programme && (
                <Layers size={14} aria-hidden="true" className="shrink-0 text-muted" />
              )}
              <span className="min-w-0 truncate">{project.title}</span>
              <button
                type="button"
                className="relative inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-ink/[0.06] hover:text-ink pointer-coarse:after:absolute pointer-coarse:after:-inset-2"
                aria-label={`Fjern ${project.title}`}
                data-tooltip="Fjern"
                onClick={() => unpick(project.id)}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!full && (
        <input
          {...combobox.inputProps}
          className={cn(className, chips && picked.length > 0 && "mt-1")}
          aria-label={label}
          maxLength={80}
          placeholder={placeholder}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            combobox.typed(event.target.value);
          }}
          onKeyDown={(event) => {
            combobox.inputProps.onKeyDown(event);
            if (event.key === "Backspace" && !query && multiple && value.length)
              unpick(value[value.length - 1]);
          }}
        />
      )}
      <div
        {...combobox.menuProps}
        aria-label={label}
        data-slot="project-menu"
        className={comboboxMenu(combobox.open && !full)}
      >
        {matches.length === 0 && (
          <p className="px-2.5 py-1.5 text-ui text-muted">{emptyText}</p>
        )}
        {matches.map((project, index) => (
          <div
            key={project.id}
            {...combobox.optionProps(index)}
            className={cn(
              comboboxOption(index === combobox.active),
              "flex-col justify-center",
            )}
            onClick={() => pick(project)}
          >
            <span className="flex min-w-0 items-center gap-1.5 text-ui text-ink">
              {project.programme && (
                <Layers size={14} aria-hidden="true" className="shrink-0 text-muted" />
              )}
              <span className="min-w-0 truncate">{project.title}</span>
            </span>
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
              <i
                className={cn("size-1.5 shrink-0 rounded-full", statusTone[project.status].dot)}
              />
              <span className="truncate">
                {[
                  statuses[project.status].label,
                  projectPlace(project),
                  // Picking it moves it out of the programme it's in.
                  project.partOf && `Del av ${byId.get(project.partOf)?.title ?? ""}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
