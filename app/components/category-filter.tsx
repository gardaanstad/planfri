"use client";

import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { categoryTree, type MainCategory } from "../lib/data";
import { cx } from "../lib/cn";
import CategoryIcon from "./category-icon";

type Node = (typeof categoryTree)[number];

// Opening and closing, as the choice menus' groups do.
const ease =
  "duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none";

/** Under the pointer, as menu rows are; pressed by touch, as list rows. */
const rowWash =
  "hover:bg-surface-muted focus-visible:bg-surface-muted pointer-coarse:active:bg-ink/[0.05] dark:pointer-coarse:active:bg-surface-muted/65";

// A chip's press washes only for a fine pointer: a tap lets go before its
// choice paints, so the wash would blink off for a frame first.
const chipWash =
  "hover:bg-surface-muted focus-visible:bg-surface-muted pointer-fine:active:bg-surface-muted";

/** Chosen: a set filter pill's ink border, over a pressed view's wash. */
const chipChosen =
  "bg-ink/[0.08] hover:bg-ink/[0.12] focus-visible:bg-ink/[0.12] pointer-fine:active:bg-ink/[0.12]";

/**
 * The categories chosen, shown at once, and told to `onChange` once what
 * the choice set moving in `root` (a card opening or closing) has stopped,
 * a run of choices as one. Told at once, the filter's work (the explorer
 * rendered anew, the list and the map redrawn) held up the card's first
 * frame and stalled it as it opened, its height eased frame by frame on the
 * same thread. A value given meanwhile (the filters reset) wins.
 */
function useChoice(value: string[], onChange: (value: string[]) => void) {
  const root = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<{ value: string[]; from: string[] } | null>(null);
  const shown = draft && draft.from === value ? draft.value : value;
  const latest = useRef({ value, onChange });
  useLayoutEffect(() => {
    latest.current = { value, onChange };
  });
  const pending = useRef<() => void>(() => {});
  useEffect(() => () => pending.current(), []);

  function choose(next: string[]) {
    const from = draft && draft.from === value ? draft.from : value;
    setDraft({ value: next, from });
    pending.current();
    let live = true;
    let timer = 0;
    // A frame on, what it set moving is under way.
    const frame = requestAnimationFrame(() => {
      const motions = root.current?.getAnimations({ subtree: true }) ?? [];
      void Promise.allSettled(motions.map((motion) => motion.finished)).then(() => {
        timer = window.setTimeout(() => {
          if (!live) return;
          pending.current = () => {};
          setDraft(null);
          if (latest.current.value === from) latest.current.onChange(next);
        });
      });
    });
    pending.current = () => {
      live = false;
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }

  return { root, shown, choose };
}

/**
 * The filter's categories, in its sheet (phones) or popover: each main
 * category a row; chosen, it becomes an
 * outlined card with its subcategories as chips under it, "Alle" first.
 * The main row adds or removes the whole category. Inside, "Alle" is chosen
 * until chips narrow it; it widens it back, as unchoosing the last chip
 * does, and while chosen it removes the category, as the row does. A chosen chip is set as a filter pill is: a firmer border, a wash
 * and medium weight.
 */
export default memo(function CategoryFilter({
  value,
  onChange,
  compact = false,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  /** Desktop: sized for a pointer, in the interface's text size. */
  compact?: boolean;
}) {
  const { root, shown, choose } = useChoice(value, onChange);
  const chosen = new Set(shown);
  // One main or more chosen, the others go muted, as a status left out of
  // the quick filters does; under the pointer they're ink again.
  const narrowing = categoryTree.some((node) => chosen.has(node.name));
  const narrowed = (node: Node) =>
    node.subcategories.some((sub) => chosen.has(sub));

  function toggleMain(node: Node) {
    const subs = new Set<string>(node.subcategories);
    if (!chosen.has(node.name)) choose([...shown, node.name]);
    else
      choose(shown.filter((item) => item !== node.name && !subs.has(item)));
  }

  /** Narrowed, back to all of it; otherwise off, as the row does. */
  function all(node: Node) {
    const subs = new Set<string>(node.subcategories);
    if (narrowed(node)) choose(shown.filter((item) => !subs.has(item)));
    else toggleMain(node);
  }

  function toggleSub(main: MainCategory, sub: string) {
    if (chosen.has(sub)) choose(shown.filter((item) => item !== sub));
    else choose([...shown, ...(chosen.has(main) ? [] : [main]), sub]);
  }

  function chip(label: string, on: boolean, onClick: () => void) {
    return (
      <button
        key={label}
        type="button"
        role="option"
        aria-selected={on}
        data-label={label}
        tabIndex={-1}
        className={cx(
          // Outlined, as the app's pills; hover is at once.
          "relative inline-flex items-center rounded-full border whitespace-nowrap text-ink -outline-offset-2",
          compact ? "h-7.5 px-2.5 text-ui" : "h-9 px-3 text-sm",
          // Reaches 44px on a coarse pointer.
          "pointer-coarse:after:absolute pointer-coarse:after:-inset-y-1 pointer-coarse:after:inset-x-0",
          on
            ? cx("border-ink font-medium", chipChosen)
            : cx("border-border-strong", chipWash),
        )}
        onClick={onClick}
      >
        {/* Sized for its label in medium weight, so a chip keeps its
            width, and the chips their places, as it's chosen. */}
        <span className="grid text-center">
          <span className="col-start-1 row-start-1">{label}</span>
          <span
            aria-hidden="true"
            className="invisible col-start-1 row-start-1 font-medium"
          >
            {label}
          </span>
        </span>
      </button>
    );
  }

  /** Arrows, Home and End move between the options shown. */
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const items = [
      ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
        '[role="option"]',
      ),
    ].filter((item) => !item.closest("[inert]"));
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: number;
    if (event.key === "ArrowDown" || event.key === "ArrowRight")
      next = (current + 1) % items.length;
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft")
      next = (current - 1 + items.length) % items.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    else return;
    event.preventDefault();
    items[next]?.focus();
  }

  return (
    <div
      ref={root}
      role="listbox"
      aria-label="Kategori"
      aria-multiselectable
      data-category-filter=""
      className={cx("flex flex-col", compact ? "px-1.5" : "gap-1 px-2 pb-1")}
      onKeyDown={navigate}
    >
      {categoryTree.map((node, index) => {
        const open = chosen.has(node.name);
        return (
          <div
            key={node.name}
            role="group"
            aria-label={node.name}
            data-category-group={node.name}
            data-open={open}
            className={cx(
              // Outlined while chosen; a plain row, the same size, while not.
              // Each corner round about what it holds: the row's pill at the
              // top, the last chips at the bottom.
              "flex flex-col border transition-[border-color,margin] motion-reduce:transition-none",
              ease,
              compact
                ? // Snug while a row, so they sit as a menu's rows do; a
                  // card stands a little apart from the next.
                  cx(
                    "rounded-t-[21px] rounded-b-[25px] p-0.5 pointer-coarse:rounded-t-[25px]",
                    open && "my-0.5",
                  )
                : "rounded-t-[27px] rounded-b-[31px] p-1",
              open ? "border-border" : "border-transparent",
            )}
          >
            <button
              type="button"
              role="option"
              aria-selected={open}
              data-label={node.name}
              tabIndex={index === 0 ? 0 : -1}
              className={cx(
                // A rectangle to hover, as menu rows are; a pill once open.
                // Only its shape eases; hover is there at once.
                "flex w-full items-center text-left -outline-offset-2",
                open || !narrowing ? "text-ink" : "",
                // Reaching halfway to the rows beside it, past the card's
                // border and padding, so no strip between rows is dead;
                // further above an open card, across its margin, and at
                // the ends to the section rows above and below.
                "relative before:absolute before:-inset-x-px",
                compact
                  ? cx(
                      index === 0
                        ? "before:-top-[3px]"
                        : open
                          ? "before:-top-[5px]"
                          : "before:-top-[3px]",
                      index < categoryTree.length - 1
                        ? "before:-bottom-[3px]"
                        : "before:-bottom-[9px]",
                    )
                  : cx(
                      index === 0 ? "before:-top-[9px]" : "before:-top-[7px]",
                      index < categoryTree.length - 1
                        ? "before:-bottom-[7px]"
                        : "before:-bottom-[9px]",
                    ),
                "transition-[border-radius] motion-reduce:transition-none",
                ease,
                // Half its height: a pill, as a radius that can ease.
                open
                  ? compact
                    ? "rounded-[18px] pointer-coarse:rounded-[22px]"
                    : "rounded-[22px]"
                  : "rounded-lg",
                compact
                  ? "min-h-9 gap-2 px-2 text-ui pointer-coarse:min-h-11"
                  : "min-h-11 gap-3 px-2 text-body",
                // Chosen reads in medium weight, as a choice menu's rows do.
                open && "font-medium",
                // Left out of a narrowed filter: muted until hovered.
                !open &&
                  narrowing &&
                  "group/row text-muted hover:text-ink focus-visible:text-ink",
                rowWash,
              )}
              onClick={() => toggleMain(node)}
            >
              <CategoryIcon
                category={node.name}
                size={compact ? 16 : 20}
                className={cx(
                  "shrink-0",
                  open ? "text-ink" : "text-muted",
                  !open && narrowing && "opacity-60 group-hover/row:opacity-100 group-focus-visible/row:opacity-100",
                )}
              />
              <span className="min-w-0 truncate">{node.name}</span>
            </button>
            {/* Rows ease from 0fr to 1fr, so the card opens smoothly. */}
            <div
              className={cx(
                "grid transition-[grid-template-rows,opacity,visibility]",
                ease,
                open
                  ? "grid-rows-[1fr] opacity-100"
                  : "invisible grid-rows-[0fr] opacity-0",
              )}
              inert={!open}
            >
              <div className="min-h-0 overflow-hidden">
                {/* In from the card's edge as the icon above, and as far
                    up from its bottom. */}
                <div
                  className={cx(
                    "flex flex-wrap gap-1.5",
                    compact ? "px-2 pt-1.5 pb-1.75" : "p-2",
                  )}
                >
                  {chip("Alle", open && !narrowed(node), () => all(node))}
                  {node.subcategories.map((sub) =>
                    chip(sub, chosen.has(sub), () => toggleSub(node.name, sub)),
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
});
