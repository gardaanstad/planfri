"use client";
import { ArrowUpRightIcon } from "./icons-shared";
import { type ReactNode, useId, useRef, useState } from "react";
import { cx } from "../lib/cn";
import {
  type Drift,
  type Figure,
  figureDate,
  sourceHost,
} from "../lib/drift";
import { profileHref } from "../lib/profiles";
import { openProfile } from "../lib/profile-overlay";
import { BottomSheet } from "./action-sheet";
import { placePopover, useHideOnScroll } from "./anchored-popover";

/** Where a figure is from: its page, the member's correction, or Planfri. */
function FigureSource({ figure }: { figure: Figure<unknown> }) {
  if (figure.source)
    return (
      <a
        href={figure.source}
        target="_blank"
        rel="noreferrer"
        className="relative inline-flex items-center gap-0.5 text-ink-soft underline decoration-border-strong underline-offset-3 hover:decoration-current after:absolute after:-inset-y-1.5 after:inset-x-0"
      >
        {sourceHost(figure.source)}
        <ArrowUpRightIcon size={12} aria-hidden="true" className="shrink-0 text-muted" />
      </a>
    );
  if (figure.via)
    return (
      <a
        href={profileHref(figure.via)}
        className="text-ink-soft hover:underline hover:underline-offset-3"
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          openProfile(figure.via!);
        }}
      >
        via @{figure.via}
      </a>
    );
  if (figure.recorded) return <span>endret på Planfri</span>;
  return null;
}

/** When a figure was given: "oppgitt mars 2020" for a source's word. */
function givenWhen(figure: Figure<unknown>, now: boolean) {
  if (!figure.date) return now ? "Nå" : undefined;
  const date = figureDate(figure).toLowerCase();
  if (now) return `Fra ${date}`;
  return figure.recorded ? figureDate(figure) : `oppgitt ${date}`;
}

/**
 * Every figure, newest first, the one now marked. With `earlier`, only
 * those it has been before, under their own heading, for where the figure
 * now is already shown.
 */
export function FigureList<T>({
  drift,
  show,
  earlier,
  className,
}: {
  drift: Drift<T>;
  show: (value: T) => string;
  earlier?: string;
  className?: string;
}) {
  const all = [...drift.figures].reverse();
  const figures = earlier ? all.slice(1) : all;
  const headingId = useId();
  const list = (
    <ol
      className={cx("divide-y divide-border", !earlier && className)}
      aria-labelledby={earlier ? headingId : undefined}
      data-figures=""
    >
      {figures.map((figure, index) => {
        const now = !earlier && index === 0;
        const when = givenWhen(figure, now);
        const from = Boolean(figure.source || figure.via || figure.recorded);
        return (
          <li
            key={index}
            className="flex items-baseline gap-3 py-2 text-ui"
            data-figure={now ? "now" : "earlier"}
          >
            <span
              className={cx(
                "shrink-0 tabular-nums",
                now ? "font-medium text-ink" : "text-ink-soft",
              )}
            >
              {show(figure.value)}
            </span>
            <span className="ml-auto flex min-w-0 flex-wrap items-baseline justify-end gap-x-1.5 text-right text-xs text-muted">
              {when && <span className="tabular-nums">{when}</span>}
              {when && from && <span aria-hidden="true">·</span>}
              {from && <FigureSource figure={figure} />}
            </span>
          </li>
        );
      })}
    </ol>
  );
  if (!earlier) return list;
  return (
    <div className={className}>
      <p id={headingId} className="text-xs text-muted">
        {earlier}
      </p>
      {list}
    </div>
  );
}

/** The figures as one line, for a tooltip: "2025 (2017, banenor.no) → 2029". */
export function driftSummary<T>(drift: Drift<T>, show: (value: T) => string) {
  return drift.figures
    .map((figure, index) => {
      const said = [
        figure.date && figureDate(figure),
        figure.source
          ? sourceHost(figure.source)
          : figure.via
            ? `via @${figure.via}`
            : undefined,
      ]
        .filter(Boolean)
        .join(", ");
      return `${show(figure.value)}${index === drift.figures.length - 1 ? " nå" : ""}${said ? ` (${said})` : ""}`;
    })
    .join(" → ");
}

/**
 * How far a figure has moved ("+86 % siden 2022"), pressed for its history:
 * a small popover under it on desktop, a titled drawer on phones.
 */
export default function DriftNote<T>({
  text,
  shortText,
  title,
  drift,
  show,
  mobile,
  className,
  children,
}: {
  text: string;
  /**
   * Where the line it's on is too narrow for `text` (see `@container` on
   * the project's meta), this alone: "+86 %". The rest stays in its name
   * and its popover.
   */
  shortText?: string;
  /** What the figures are of: "Budsjett". */
  title: string;
  drift: Drift<T>;
  show: (value: T) => string;
  mobile: boolean;
  /** Its look in place of its own, which is then the caller's to give whole. */
  className?: string;
  /**
   * In place of `text`, what the button shows, styled by the caller: the
   * figure itself with its drift, as the project's plate has it.
   */
  children?: ReactNode;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // Escape closes the popover alone, not the panel it's in.
  function closeOnEscape(event: React.KeyboardEvent) {
    const card = popover.current;
    if (event.key !== "Escape" || !card?.matches(":popover-open")) return;
    event.preventDefault();
    card.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  }
  useHideOnScroll(open && !mobile, trigger, popover);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={cx(
          "cursor-pointer rounded-sm",
          className ?? [
            "relative",
            !children && [
              "text-muted underline decoration-border-strong decoration-dotted underline-offset-3",
              "hover:text-ink hover:decoration-current aria-expanded:text-ink",
              // Taller to touch than the line it's on.
              "after:absolute after:-inset-x-1.5 after:-inset-y-1.5 pointer-coarse:after:-inset-y-3",
            ],
          ],
        )}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={mobile ? undefined : id}
        aria-label={`${text}. Vis tidligere tall for ${title.toLowerCase()}`}
        data-drift={title}
        onKeyDown={closeOnEscape}
        onClick={() => {
          if (mobile) return setOpen(true);
          const card = popover.current;
          if (!card || !trigger.current) return;
          if (card.matches(":popover-open")) card.hidePopover();
          else {
            card.showPopover();
            placePopover(card, trigger.current, 6);
          }
        }}
      >
        {children ?? (shortText && text.startsWith(shortText) ? (
          <>
            {shortText}
            <span className="@max-[17rem]:hidden">
              {text.slice(shortText.length)}
            </span>
          </>
        ) : (
          text
        ))}
      </button>
      {mobile
        ? open && (
            <BottomSheet
              label={title}
              title={title}
              scroller={scroller}
              className="font-sans font-normal tracking-normal whitespace-normal normal-case"
              onClose={() => setOpen(false)}
            >
              <div
                ref={scroller}
                className="overflow-y-auto px-4"
              >
                <FigureList drift={drift} show={show} />
              </div>
            </BottomSheet>
          )
        : (
            <div
              id={id}
              ref={popover}
              popover="auto"
              role="dialog"
              aria-label={title}
              // What it stands in (a plate's cell) passes nothing on to it.
              className="fixed inset-auto m-0 w-80 max-w-[calc(100vw-24px)] rounded-xl font-sans font-normal tracking-normal whitespace-normal normal-case border border-ink bg-surface px-4 pt-3 pb-1.5 text-ink shadow-popover motion-safe:[&:popover-open]:animate-menu-enter"
              onToggle={(event) => setOpen(event.newState === "open")}
              onKeyDown={closeOnEscape}
            >
              <p className="text-body font-semibold">{title}</p>
              <FigureList drift={drift} show={show} className="mt-1" />
            </div>
          )}
    </>
  );
}
