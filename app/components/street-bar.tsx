"use client";
import { LoaderCircle, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { cx } from "../lib/cn";
import {
  cellWash,
  cellWashLabel,
  mapTile,
  phoneBar,
  phoneCellWash,
  phoneCellWashLabel,
  phoneSegmentedFrame,
  phoneSegmentedOption,
  textButton,
  tileCell,
  tileSegmentedFrame,
  tileSegmentedOption,
} from "../lib/ui";
import { CheckBox } from "./check-box";
import type { StreetStatus } from "./map-api";

// As the transit bar's cells: the tile's height, a 36px wash.
const cell = cx(tileCell, "h-full aria-checked:text-ink");

/**
 * Gatebilde's bar over the top of the map, as the transit layer's is: the
 * streets as they are today (OpenStreetMap's lanes) or with the projects'
 * planned layouts laid over them, the projects themselves to show or not,
 * and a way to turn it off.
 */
export function StreetBar({
  planned,
  onPlanned,
  projects,
  onProjects,
  onClose,
  phone = false,
  className,
}: {
  planned: boolean;
  onPlanned: (planned: boolean) => void;
  projects: boolean;
  onProjects: () => void;
  onClose: () => void;
  phone?: boolean;
  className?: string;
}) {
  const views = [
    { label: "I dag", planned: false },
    { label: "Planlagt", planned: true },
  ];
  const viewRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const step = (event: KeyboardEvent) => {
    const by = ({ ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 } as Record<string, number>)[event.key];
    if (!by) return;
    event.preventDefault();
    const next = (views.findIndex((view) => view.planned === planned) + by + views.length) % views.length;
    onPlanned(views[next].planned);
    viewRefs.current[next]?.focus();
  };
  return (
    <div
      role="group"
      aria-label="Gatebilde"
      data-street-bar=""
      className={cx(
        phone ? cx(phoneBar, "h-11 px-[3px]") : cx(mapTile, "h-[54px] px-2"),
        "flex max-w-full items-stretch",
        className,
      )}
    >
      <div className="flex min-w-0 items-stretch overflow-x-auto [scrollbar-width:none]">
        <div
          role="radiogroup"
          aria-label="Gatene"
          className={phone ? cx(phoneSegmentedFrame, "mr-0.5") : cx(tileSegmentedFrame, "mr-1.5 ml-0.5")}
          onKeyDown={step}
          data-street-view={planned ? "planned" : "today"}
        >
          {views.map((view, i) => (
            <button
              key={view.label}
              ref={(element) => {
                viewRefs.current[i] = element;
              }}
              type="button"
              role="radio"
              aria-checked={view.planned === planned}
              tabIndex={view.planned === planned ? 0 : -1}
              className={phone ? phoneSegmentedOption : tileSegmentedOption}
              onClick={() => onPlanned(view.planned)}
            >
              {view.label}
            </button>
          ))}
        </div>
        <button type="button" role="checkbox" aria-checked={projects} className={cell} onClick={onProjects}>
          <span className={phone ? phoneCellWashLabel : cellWashLabel}>
            <CheckBox checked={projects} />
            Prosjekter
          </span>
        </button>
      </div>
      <span className={cx("h-5 w-px shrink-0 self-center bg-border", phone ? "mr-0.5 ml-1" : "mr-1.5 ml-2")} aria-hidden="true" />
      <button type="button" className={cx(cell, "w-9")} aria-label="Slå av gatebilde" data-tooltip="Slå av gatebilde" onClick={onClose}>
        <span className={phone ? phoneCellWash : cellWash}>
          <X size={18} aria-hidden="true" />
        </span>
      </button>
    </div>
  );
}

/** How long streets may be on their way before it's said: most are there at once. */
const patience = 500;

/**
 * Under the bar, while the streets aren't there to see: zoomed out past
 * them (with a way in), on their way, or OpenStreetMap not answering; or
 * while "Planlagt" shows nothing, as no plan lies in view (with a way to the
 * nearest).
 */
export function StreetHint({
  status,
  onCloser,
  nonePlanned = false,
  onNearest,
  className,
}: {
  status: StreetStatus;
  onCloser: () => void;
  nonePlanned?: boolean;
  /** To the nearest plan; none where no project has one. */
  onNearest?: () => void;
  className?: string;
}) {
  // The status last worth saying: one that has stood a while, if it's only that they're on their way.
  const [said, setSaid] = useState<StreetStatus>("ready");
  useEffect(() => {
    const timer = window.setTimeout(() => setSaid(status), status === "loading" ? patience : 0);
    return () => window.clearTimeout(timer);
  }, [status]);
  // Most come at once: that they're on their way is only said once they've been so a while.
  const shown = status === "loading" && said !== "loading" ? "ready" : status;
  const kind = shown === "ready" && nonePlanned ? "unplanned" : shown;
  if (kind === "ready") return null;
  const { text, way, go }: Hint = {
    far: { text: "Zoom inn for å se kjørefelt, fortau og sykkelfelt", way: "Gå nærmere", go: onCloser },
    loading: { text: "Henter gatene fra OpenStreetMap …" },
    error: { text: "OpenStreetMap svarer ikke akkurat nå" },
    unplanned: onNearest ? { text: "Ingen planlagte gater her", way: "Vis nærmeste", go: onNearest } : { text: "Ingen prosjekter har planlagte gater ennå" },
  }[kind];
  return (
    <div
      className={cx(mapTile, "flex min-h-11 items-center gap-2 py-1 pl-3.5 text-ui text-ink-soft", way ? "pr-1.5" : "pr-3.5", className)}
      role="status"
      data-street-hint={kind}
    >
      {kind === "loading" && <LoaderCircle size={16} className="shrink-0 animate-spin text-muted" aria-hidden="true" />}
      <span className="min-w-0">{text}</span>
      {way && (
        <button type="button" className={cx(textButton, "-my-1 shrink-0")} onClick={go}>
          {way}
        </button>
      )}
    </div>
  );
}
type Hint = { text: string; way?: string; go?: () => void };
