"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChartColumn, CornerDownLeft, FolderTree, List, LocateFixed, MapPin, Plus, ScrollText, Users } from "lucide-react";
import { type Category, categoryLabels, type ListProject, type Point, projectPlace } from "../lib/data";
import { standingLabel } from "../lib/timeline";
import { cx } from "../lib/cn";
import { parentCategory } from "../lib/landing";
import { askedFacts, matchRanges, searchOptionId } from "../lib/search";
import { quietAction, statusTone } from "../lib/ui";
import CategoryIcon from "./category-icon";
import DeveloperMark from "./developer-mark";

/** A row of the search's results, by what choosing it does. */
export type SearchOption =
  /** A place, as "Sted" has it: `value` is its option's. */
  | {
      kind: "place";
      key: string;
      value: string;
      label: string;
      /** Its county, or what kind of place it is. */
      note?: string;
      count?: number;
      near?: boolean;
      /**
       * A place the site doesn't know by name (Kartverket's, see
       * `lib/far-places.ts`): the map frames `reach` km round its centre.
       */
      at?: { center: Point; reach: number };
      /** A heading of its own, in place of "Steder" ("Flest prosjekter"). */
      group?: string;
    }
  /**
   * An entry beside the map (see `lib/entries.ts`): a developer, a plan, a
   * category, a place (one opened before), or a list of them (Alle
   * steder, Alle utviklere, Tall …).
   */
  | {
      kind: "entry";
      key: string;
      entry: "developer" | "plan" | "category" | "place" | "list";
      path: string;
      label: string;
      /** What it is: "Utvikler", "Nasjonal transportplan"; none for a list, named by its label. */
      note?: string;
      count?: number;
      /** A category's, for its icon. */
      category?: Category;
      /** A developer's, for its mark. */
      logo?: string;
      /** A heading of its own, in place of its kind's ("Sist åpnet"). */
      group?: string;
    }
  | { kind: "project"; key: string; project: SearchProject }
  /** More projects than the rows show: every hit, in the list, as Enter does. */
  | { kind: "all"; key: string; count: number };

/** The heading over each kind of entry. */
const entryHeadings = {
  developer: "Utviklere",
  plan: "Planer",
  category: "Kategorier",
  place: "Steder",
  list: "Oversikter",
};

/** The heading a row stands under: its group's, or its kind's. */
const headingOf = (option: SearchOption | undefined) =>
  !option
    ? undefined
    : option.kind === "project" || option.kind === "all"
      ? "Prosjekter"
      : (option.group ?? (option.kind === "place" ? "Steder" : entryHeadings[option.entry]));

/** What a project's row shows of it. */
export type SearchProject = Pick<ListProject, "id" | "title" | "city" | "district" | "categories" | "status">;

export { searchOptionId };

/**
 * Phones: the card the results show in, under the search's bar, as far down
 * as the keyboard, or without it the folded list, leaves room for, scrolling
 * past that.
 */
export function SearchCard({
  children,
  below = 0,
  over = false,
  onLeave,
}: {
  children: ReactNode;
  /** What the folded list takes of the screen's bottom, in px. */
  below?: number;
  /** Over panels too (Lesemodus, where the bar stays over them). */
  over?: boolean;
  /** A tap or a drag on the page around it, which goes no further. */
  onLeave?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const card = ref.current;
    const viewport = window.visualViewport;
    if (!card) return;
    const fit = () => {
      // The page's own height, which a keyboard over it doesn't change.
      const list = document.documentElement.clientHeight - below;
      const bottom = viewport ? Math.min(viewport.offsetTop + viewport.height, list) : list;
      const room = bottom - card.getBoundingClientRect().top - 8;
      card.style.maxHeight = `${Math.max(120, Math.round(room))}px`;
    };
    fit();
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    window.addEventListener("resize", fit);
    return () => {
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      window.removeEventListener("resize", fit);
    };
  }, [below]);
  const card = (
    <div
      ref={ref}
      className={cx(
        // 8px under the bar, its width, round as it.
        "absolute inset-x-2 top-[calc(60px+env(safe-area-inset-top))]",
        over ? "z-[850]" : "z-[650]",
        "overflow-y-auto overscroll-contain rounded-sheet border border-border bg-surface shadow-popover",
      )}
      data-search-ui=""
      data-search-card=""
    >
      {children}
    </div>
  );
  // Over the sheets, which lie beside the page (`SheetLayer`), so must it.
  if (!over) return card;
  return createPortal(
    <>
      {onLeave && (
        // The page under it, from the bar down. Left open, a tap opened what
        // was there, under the results.
        <div
          className="fixed inset-x-0 top-[calc(60px+env(safe-area-inset-top))] bottom-0 z-[849]"
          onClick={onLeave}
          onTouchMove={onLeave}
          data-search-leave=""
        />
      )}
      {card}
    </>,
    document.body,
  );
}

/** `text` with the query's words in it set in bold. */
function Marked({ text, query }: { text: string; query: string }) {
  const ranges = query ? matchRanges(text, query) : [];
  if (!ranges.length) return text;
  const parts: ReactNode[] = [];
  let from = 0;
  for (const [start, end] of ranges) {
    if (start > from) parts.push(text.slice(from, start));
    parts.push(
      <mark key={start} className="bg-transparent font-semibold text-inherit">
        {text.slice(start, end)}
      </mark>,
    );
    from = end;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}

const projectsWord = (count: number) => (count === 1 ? "prosjekt" : "prosjekter");

type NamedOption = Extract<SearchOption, { kind: "place" | "entry" }>;

/** A place's or an entry's row, read out: its name, what it is, how many projects. */
const rowName = ({ label, note, count }: NamedOption) =>
  [label, note, count !== undefined && `${count} ${projectsWord(count)}`].filter(Boolean).join(", ");

/** What an entry's name and mark leave unsaid: a plan's kind, a subcategory's main. */
const entryNote = (option: Extract<SearchOption, { kind: "entry" }>) =>
  option.entry === "plan" ? option.note : option.category && parentCategory(option.category);

/** A place's or an entry's row, on one line as the lists of them are: its name, a quiet note, how many projects at the end. */
function OneLine({ option, query, note }: { option: NamedOption; query: string; note?: string }) {
  return (
    <>
      <span className="min-w-0 flex-1 truncate text-sm leading-5 text-ink">
        <Marked text={option.label} query={query} />
        {note && <span className="ml-2 text-xs text-muted">{note}</span>}
      </span>
      {option.count !== undefined && (
        <span className="shrink-0 text-xs text-muted tabular-nums">{option.count || "Ingen prosjekter"}</span>
      )}
    </>
  );
}

/**
 * What a search finds as it's typed, to choose from: the places "Sted"
 * offers, then developers, plans, categories and the lists of them, then
 * the projects (with nothing typed: the entries opened last, those most
 * projects name, and the lists): a place or an entry on one line, its count
 * at the end, a project on two (its title; where it is and its status). Enter in the field, on none of them, lists every hit.
 * On desktop it takes the list's place in the sidebar, on phones a card
 * under the search's bar. The field keeps focus: the arrows move `active`,
 * and a press on a row chooses it.
 */
export default function SearchResults({
  id,
  options,
  active,
  query,
  toCome = false,
  mobile,
  onChoose,
  onActive,
  onHover,
  onScrollStart,
  onSuggest,
  suggestLabel = "Foreslå prosjekt",
}: {
  id: string;
  options: SearchOption[];
  active: number;
  /** What's typed, to mark in what it found. */
  query: string;
  /** Not all the projects are in yet. */
  toCome?: boolean;
  mobile: boolean;
  onChoose: (option: SearchOption) => void;
  /** The pointer moved over the rows: the arrows' row goes (-1). */
  onActive: (index: number) => void;
  /** The pointer coming onto (true) or off a project's row, for the map. */
  onHover?: (id: string, hovering: boolean) => void;
  /** Phones: the results are scrolled, to see more of them than the keyboard leaves. */
  onScrollStart?: () => void;
  /** Nothing found: the way to suggest the project that's missing. */
  onSuggest?: () => void;
  suggestLabel?: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  // The project under the pointer, let go of as the results close under it.
  const hovered = useRef<string | null>(null);
  const hoverLatest = useRef(onHover);
  useLayoutEffect(() => {
    hoverLatest.current = onHover;
  });
  useEffect(
    () => () => {
      if (hovered.current) hoverLatest.current?.(hovered.current, false);
    },
    [],
  );
  // The row the arrows are on stays in sight.
  useLayoutEffect(() => {
    if (active < 0) return;
    listRef.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const found = options.length > 0;
  // What the words asked for besides names, said over the projects found.
  const facts = askedFacts(query);
  const projectsHeading = ["Prosjekter", ...facts].join(" · ");
  const row = cx(
    "relative flex cursor-pointer items-center text-left",
    mobile
      ? // Concentric with the card's corner, 6px in.
        "min-h-12 w-full gap-3 rounded-2xl px-3"
      : // The cards' wash, out 12px past the text on either side.
        "-mx-3 min-h-9 w-[calc(100%+24px)] gap-3 rounded-xl px-3 pointer-coarse:min-h-11",
    // The pointer's wash is CSS's, at once, as the list's cards'; the
    // arrows' is the row `active`.
    "hover:bg-ink/[0.05] dark:hover:bg-surface-muted/65",
    "data-active:bg-ink/[0.05] dark:data-active:bg-surface-muted/65",
    "pointer-coarse:active:bg-ink/[0.05] dark:pointer-coarse:active:bg-surface-muted/65",
    "[-webkit-tap-highlight-color:transparent]",
  );
  // The icon centred on a row's two lines together.
  const icon = "flex size-5 shrink-0 items-center justify-center text-muted";
  // Two lines, as tight as the list's metadata: 20px and 18px, 6px over
  // and under on phones (50px), 4px on desktop (46px).
  const lines = cx("flex min-w-0 flex-1 flex-col", mobile ? "py-1.5" : "py-1");
  const firstLine = "truncate text-sm leading-5 text-ink";
  const secondLine = "text-xs leading-4.5 text-muted";
  const heading = cx(
    "flex items-end text-xs text-muted",
    mobile ? "h-8 px-3 pb-1.5" : "h-9 pb-2",
  );

  return (
    <div
      ref={listRef}
      id={id}
      role="listbox"
      aria-label="Søkeforslag"
      data-search-results=""
      className={cx("flex flex-col", mobile ? "p-1.5" : "pt-1 pb-6")}
      // Choosing keeps the field focused (and a phone's keyboard up).
      onPointerDown={(event) => {
        if (event.pointerType === "mouse") event.preventDefault();
      }}
      onTouchMove={onScrollStart}
    >
      {options.map((option, index) => {
        const shared = {
          id: searchOptionId(id, index),
          role: "option",
          "aria-selected": index === active,
          "data-index": index,
          "data-active": index === active || undefined,
          "data-search-option": option.kind,
          className: row,
          // The pointer takes over from the arrows.
          onPointerMove: (event: React.PointerEvent) => {
            if (event.pointerType === "mouse" && active >= 0) onActive(-1);
          },
          onPointerEnter: (event: React.PointerEvent) => {
            if (event.pointerType !== "mouse" || option.kind !== "project") return;
            hovered.current = option.project.id;
            onHover?.(option.project.id, true);
          },
          onPointerLeave: (event: React.PointerEvent) => {
            if (event.pointerType !== "mouse" || option.kind !== "project") return;
            hovered.current = null;
            onHover?.(option.project.id, false);
          },
          // A press on a phone keeps the keyboard where it was: the field
          // loses focus only when it's chosen.
          onMouseDown: (event: React.MouseEvent) => event.preventDefault(),
          onClick: () => onChoose(option),
        } as const;
        const before = options[index - 1];
        if (option.kind === "entry")
          return (
            <Fragment key={option.key}>
              {headingOf(before) !== headingOf(option) && (
                <div aria-hidden="true" className={heading}>
                  {headingOf(option)}
                </div>
              )}
              <div
                {...shared}
                aria-label={rowName(option)}
                data-search-entry={option.path}
              >
                <span className={icon}>
                  {option.entry === "developer" ? (
                    <DeveloperMark slug={option.path.split("/").pop() ?? ""} name={option.label} logo={option.logo} size="2xs" />
                  ) : option.entry === "category" && option.category ? (
                    <CategoryIcon category={option.category} size={16} />
                  ) : option.entry === "plan" ? (
                    <ScrollText size={16} aria-hidden="true" />
                  ) : option.entry === "place" || option.path === "/steder" ? (
                    <MapPin size={16} aria-hidden="true" />
                  ) : option.path === "/kategorier" ? (
                    <FolderTree size={16} aria-hidden="true" />
                  ) : option.path === "/tall" ? (
                    <ChartColumn size={16} aria-hidden="true" />
                  ) : option.path === "/utviklere" ? (
                    <Users size={16} aria-hidden="true" />
                  ) : (
                    <ScrollText size={16} aria-hidden="true" />
                  )}
                </span>
                <OneLine option={option} query={query} note={entryNote(option)} />
              </div>
            </Fragment>
          );
        if (option.kind === "place")
          return (
            <Fragment key={option.key}>
              {headingOf(before) !== headingOf(option) && (
                <div aria-hidden="true" className={heading}>
                  {headingOf(option)}
                </div>
              )}
              <div {...shared} aria-label={rowName(option)}>
                <span className={icon}>
                  {option.near ? (
                    <LocateFixed size={16} aria-hidden="true" />
                  ) : (
                    <MapPin size={16} aria-hidden="true" />
                  )}
                </span>
                <OneLine option={option} query={query} note={option.note} />
              </div>
            </Fragment>
          );
        if (option.kind === "all")
          return (
            <div
              key={option.key}
              {...shared}
              aria-label={`Vis alle ${option.count} treff`}
              data-search-all=""
            >
              <span className={icon}>
                <List size={16} aria-hidden="true" />
              </span>
              <span className={cx(firstLine, "flex-1")}>
                Vis alle {option.count} treff
              </span>
              {!mobile && (
                <CornerDownLeft size={14} className="shrink-0 text-muted" aria-hidden="true" />
              )}
            </div>
          );
        const { project } = option;
        const [category] = categoryLabels(project.categories);
        return (
          <Fragment key={option.key}>
            {headingOf(before) !== headingOf(option) && (
              <div aria-hidden="true" className={heading} data-search-facts={facts.length || undefined}>
                {projectsHeading}
              </div>
            )}
            <div
              {...shared}
              aria-label={`${project.title}, ${projectPlace(project)}, ${standingLabel(project)}`}
              data-search-project={project.id}
            >
              <span className={icon}>
                {category && <CategoryIcon category={category} size={16} />}
              </span>
              <span className={lines}>
                <span className={firstLine}>
                  <Marked text={project.title} query={query} />
                </span>
                <span className={cx(secondLine, "flex min-w-0 items-center")}>
                  <span className="min-w-0 truncate">{projectPlace(project)}</span>
                  <span aria-hidden="true" className="shrink-0 px-1.5">
                    ·
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                    <i className={statusTone[project.status].mark} />
                    {standingLabel(project)}
                  </span>
                </span>
              </span>
            </div>
          </Fragment>
        );
      })}
      {query && !found && toCome && (
        <p role="status" className={cx("text-ui text-muted", mobile ? "px-3 py-3" : "py-3")}>
          Henter prosjektene …
        </p>
      )}
      {query && !found && !toCome && (
        <div className={cx("text-ui text-muted", mobile ? "px-3 py-3" : "py-3")}>
          <p>Ingen treff</p>
          {/* Planfri is what its readers add: a project it lacks is one
              to suggest, where the map is. */}
          {onSuggest && (
            <button
              type="button"
              className={cx(quietAction, "mt-3 -ml-3")}
              onClick={onSuggest}
            >
              <Plus size={16} aria-hidden="true" />
              {suggestLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
