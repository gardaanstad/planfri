"use client";

import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Layers, X } from "lucide-react";
import { type Project, projectPlace, statuses } from "../lib/data";
import { cn } from "../lib/cn";
import { statusTone } from "../lib/ui";
import { useCommunity } from "./community-provider";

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
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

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

  useLayoutEffect(() => {
    const popup = menu.current;
    const field = input.current;
    if (!open || !popup || !field) return;
    // The top layer keeps it clear of the panel's clipped, scrolled content.
    popup.showPopover();
    const place = () => {
      const rect = field.getBoundingClientRect();
      const gutter = 14;
      const gap = 6;
      const below = window.innerHeight - rect.bottom - gutter - gap;
      const above = rect.top - gutter - gap;
      const upward = below < 200 && above > below;
      Object.assign(popup.style, {
        left: `${rect.left}px`,
        width: `${Math.max(rect.width, 260)}px`,
        maxHeight: `${Math.min(300, Math.max(80, upward ? above : below))}px`,
        top: upward ? "auto" : `${rect.bottom + gap}px`,
        bottom: upward ? `${window.innerHeight - rect.top + gap}px` : "auto",
      });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      if (popup.matches(":popover-open")) popup.hidePopover();
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || active < 0) return;
    menu.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const pick = (project: Project) => {
    onChange(multiple ? [...value, project.id] : [project.id]);
    // Picking several, the list stays open on what's typed for the next.
    if (multiple) return;
    setQuery("");
    close();
    // A single pick takes the field's place; focus stays in the row.
    if (!multiple)
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLElement>(`[data-picked="${CSS.escape(project.id)}"] button`)
          ?.focus({ preventScroll: true }),
      );
  };
  const unpick = (id: string) => {
    onChange(value.filter((item) => item !== id));
    if (!multiple) requestAnimationFrame(() => input.current?.focus());
  };
  const optionId = (index: number) => `${listId}-${index}`;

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
          ref={input}
          className={cn(className, chips && picked.length > 0 && "mt-1")}
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
          autoComplete="off"
          maxLength={80}
          placeholder={placeholder}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            setActive(event.target.value.trim() ? 0 : -1);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onBlur={close}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (!open) return setOpen(true);
              if (!matches.length) return;
              const step = event.key === "ArrowDown" ? 1 : -1;
              setActive(
                active < 0
                  ? step > 0
                    ? 0
                    : matches.length - 1
                  : (active + step + matches.length) % matches.length,
              );
            } else if (event.key === "Enter" && open) {
              event.preventDefault();
              if (active >= 0 && matches[active]) pick(matches[active]);
              else close();
            } else if (event.key === "Escape" && open) {
              event.preventDefault();
              event.stopPropagation();
              close();
            } else if (event.key === "Backspace" && !query && multiple && value.length)
              unpick(value[value.length - 1]);
          }}
        />
      )}
      <div
        ref={menu}
        id={listId}
        popover="manual"
        role="listbox"
        aria-label={label}
        data-slot="project-menu"
        className={cn(
          "fixed inset-auto z-900 m-0 flex-col gap-1 overflow-y-auto overscroll-contain rounded-xl border border-border bg-surface p-1.5 text-ink",
          "shadow-[0_12px_40px_rgb(20_28_24/0.14),0_2px_6px_rgb(20_28_24/0.04)]",
          open && !full ? "flex" : "hidden",
        )}
        // Choosing keeps the field focused.
        onPointerDown={(event) => event.preventDefault()}
      >
        {matches.length === 0 && (
          <p className="px-2.5 py-1.5 text-ui text-muted">{emptyText}</p>
        )}
        {matches.map((project, index) => (
          <div
            key={project.id}
            id={optionId(index)}
            data-index={index}
            role="option"
            aria-selected={index === active}
            className={cn(
              "relative flex min-h-9 w-full shrink-0 cursor-default flex-col justify-center rounded-lg px-2.5 py-1.5 text-left",
              "pointer-coarse:min-h-11 hover:bg-surface-muted",
              "before:absolute before:inset-x-0 before:-inset-y-0.5",
              index === active && "bg-surface-muted",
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
