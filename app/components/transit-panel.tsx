"use client";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { CloudOff, LoaderCircle, RefreshCw, TrainFront } from "lucide-react";
import { cn } from "../lib/cn";
import {
  type Departure,
  type DepartureMode,
  frequency,
  type LineServices,
  readDepartures,
  readLineServices,
} from "../lib/entur";
import { sheetScroll } from "../lib/sheet-scroll";
import {
  textOn,
  type TransitLine,
  transitModeColors,
  transitModeLabels,
} from "../lib/transit";
import { underHeader } from "../lib/ui";
import EmptyState, { EmptyAction } from "./empty-state";
import { PanelHeader } from "./panel";
import type { TransitStation } from "./project-map";

// Read again this often while open, and the minutes counted down between.
const refreshEvery = 30_000;
const tickEvery = 15_000;
const shown = 12;

/** What the panel lists: the next departures, or every line and how often it runs. */
export type TransitView = "departures" | "lines";
const views: { id: TransitView; label: string }[] = [
  { id: "departures", label: "Avganger" },
  { id: "lines", label: "Linjer" },
];

const modeNames: Record<DepartureMode, string> = {
  ...transitModeLabels,
  bus: "Buss",
  coach: "Ekspressbuss",
  air: "Fly",
  other: "Annet",
};
// Lines listed by mode, then code.
const modeOrder: DepartureMode[] = ["rail", "metro", "tram", "ferry", "cable", "bus", "coach", "air", "other"];
const natural = new Intl.Collator("nb", { numeric: true });
const clock = new Intl.DateTimeFormat("nb-NO", { hour: "2-digit", minute: "2-digit" });

/** "Nå", "4 min", or the time of day further out. */
function when(at: Date, now: number) {
  const minutes = Math.round((at.getTime() - now) / 60_000);
  if (minutes <= 0) return "Nå";
  if (minutes < 15) return `${minutes} min`;
  return clock.format(at);
}

function lineColor(line: Departure["line"], lines: Map<string, TransitLine> | null) {
  return (
    lines?.get(line.id)?.color ??
    line.color ??
    (line.mode in transitModeColors
      ? transitModeColors[line.mode as keyof typeof transitModeColors]
      : "#5d6b78")
  );
}

function Badge({ line, lines }: { line: Departure["line"]; lines: Map<string, TransitLine> | null }) {
  const color = lineColor(line, lines);
  return (
    <span
      className="inline-flex h-6 min-w-9 shrink-0 items-center justify-center rounded-md px-1.5 text-xs font-semibold tabular-nums"
      style={{ background: color, color: textOn(color) }}
      title={modeNames[line.mode]}
    >
      {line.code || modeNames[line.mode]}
    </span>
  );
}

function Loading({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      className="flex min-h-48 items-center justify-center gap-2 text-sm text-muted"
    >
      <LoaderCircle
        size={18}
        className="animate-spin text-muted motion-reduce:animate-none"
        aria-hidden="true"
      />
      {children}
    </p>
  );
}

function Failed({ retry }: { retry: () => void }) {
  return (
    <EmptyState level={2} icon={<CloudOff size={24} />} title="Kunne ikke hente fra Entur">
      <EmptyAction icon={<RefreshCw size={14} />} onClick={retry}>
        Prøv igjen
      </EmptyAction>
    </EmptyState>
  );
}

/** A row's parts: the badge, what it says, and the time or frequency at its end. */
const rowBody = "flex min-h-14 w-full items-center gap-3 py-2 text-left";
const rowEnd = "shrink-0 text-right text-body font-medium text-ink tabular-nums";

/**
 * A station picked on the map's transit layer, as a panel (a sidebar layer
 * on desktop, a sheet on phones): its next departures, live from Entur and
 * read again every half minute (the minutes counting down between), or
 * every line leaving it and how often, on an ordinary weekday. Hovering a
 * line brings it out on the map; in the lines, a press keeps it out.
 * Self-contained inside a titled `Panel`.
 */
export function TransitPanel({
  station,
  lines,
  view,
  onView,
  onHighlight,
}: {
  station: TransitStation;
  lines: Map<string, TransitLine> | null;
  view: TransitView;
  onView: (view: TransitView) => void;
  /** The line to bring out on the map, or none. */
  onHighlight: (line: string | null) => void;
}) {
  const [board, setBoard] = useState<{ id: string; departures: Departure[] } | null>(null);
  const [boardFailed, setBoardFailed] = useState(false);
  const [services, setServices] = useState<(LineServices & { id: string }) | null>(null);
  const [servicesFailed, setServicesFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [attempt, setAttempt] = useState(0);
  // A line pressed in the list stays out on the map; one hovered shows
  // over it while hovered.
  const [kept, setKept] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const highlight = hovered ?? (view === "lines" ? kept : null);
  const report = useEffectEvent((line: string | null) => onHighlight(line));
  useEffect(() => report(highlight), [highlight]);
  useEffect(() => () => report(null), []);

  useEffect(() => {
    if (view !== "departures") return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const next = await readDepartures(station.id, controller.signal);
        setBoard({ id: station.id, departures: next.departures });
        setBoardFailed(false);
        setNow(Date.now());
      } catch (error) {
        if ((error as Error).name === "AbortError") return;
        setBoardFailed(true);
      }
      timer = setTimeout(read, refreshEvery);
    };
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [station.id, view, attempt]);
  // The day's lines change with the timetable, not by the minute: read once.
  const loaded = services?.id === station.id;
  useEffect(() => {
    if (view !== "lines" || loaded) return;
    const controller = new AbortController();
    readLineServices(station.id, controller.signal)
      .then((next) => {
        setServices({ ...next, id: station.id });
        setServicesFailed(false);
      })
      .catch((error: Error) => {
        if (error.name !== "AbortError") setServicesFailed(true);
      });
    return () => controller.abort();
  }, [station.id, view, attempt, loaded]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), tickEvery);
    return () => clearInterval(timer);
  }, []);

  const current = board?.id === station.id ? board.departures : null;
  // Gone a minute ago: off the board.
  const upcoming = current?.filter((d) => d.expected.getTime() > now - 60_000) ?? null;
  const listed = loaded ? services : null;
  const rows = listed?.services
    .slice()
    .sort(
      (a, b) =>
        modeOrder.indexOf(a.line.mode) - modeOrder.indexOf(b.line.mode) ||
        natural.compare(a.line.code, b.line.code) ||
        natural.compare(a.destination, b.destination),
    );
  const modes = [
    ...new Set(
      (view === "lines" ? rows?.map((row) => row.line.mode) : upcoming?.map((d) => d.line.mode)) ??
        [station.mode],
    ),
  ];
  const minutes = listed ? (listed.to - listed.from) * 60 : 720;
  const note =
    view === "departures"
      ? "sanntid fra Entur"
      : `hverdager kl. ${listed?.from ?? 7}–${listed?.to ?? 19}`;
  const id = `transit-${station.id.replace(/\W/g, "")}`;
  const retry = () => setAttempt((n) => n + 1);

  return (
    <section
      aria-label={`Avganger fra ${station.name}`}
      aria-busy={view === "departures" ? !upcoming && !boardFailed : !listed && !servicesFailed}
      className="flex min-h-0 flex-1 flex-col"
      data-transit-panel=""
    >
      <PanelHeader id={`${id}-title`} title={station.name} />
      <div
        className={cn(
          `min-h-0 flex-1 ${sheetScroll} px-4.5 pb-8 scrollbar-thin md:px-gutter-scroll`,
          underHeader,
        )}
        data-drawer-scroll
        // Off a row, onto the panel's own space or out of it, the line goes.
        onPointerOver={(event) => {
          if (!(event.target as Element).closest("[data-departure], [data-line-service]"))
            setHovered(null);
        }}
        onPointerLeave={() => setHovered(null)}
      >
        <p className="text-xs text-muted">
          {[...modes.map((mode) => modeNames[mode]), note].join(" · ")}
        </p>
        {/* Drawn as the project page's tabs, on the bar's hairline. */}
        <div
          role="tablist"
          aria-label="Vis"
          className="mt-3 flex items-center gap-6 border-b border-border"
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            const next = view === "departures" ? "lines" : "departures";
            onView(next);
            document.getElementById(`${id}-${next}-tab`)?.focus();
          }}
        >
          {views.map(({ id: tab, label }, index) => (
            <button
              key={tab}
              type="button"
              role="tab"
              id={`${id}-${tab}-tab`}
              aria-selected={view === tab}
              aria-controls={`${id}-${tab}`}
              tabIndex={view === tab ? 0 : -1}
              className={cn(
                "relative -mb-px flex min-h-11 items-center border-b-2 border-transparent",
                "text-sm leading-normal font-medium whitespace-nowrap text-muted",
                "hover:text-ink aria-selected:border-ink aria-selected:text-ink",
                // Each reaches halfway across the gap to the other.
                "after:absolute after:inset-y-0",
                index === 0 ? "after:left-0 after:-right-3" : "after:-left-3 after:right-0",
              )}
              data-press=""
              onClick={() => onView(tab)}
            >
              {label}
            </button>
          ))}
        </div>
        <div id={`${id}-${view}`} role="tabpanel" aria-labelledby={`${id}-${view}-tab`}>
          {view === "departures" ? (
            <>
              {!upcoming && !boardFailed && <Loading>Henter avganger …</Loading>}
              {boardFailed && !upcoming && <Failed retry={retry} />}
              {upcoming && !upcoming.length && (
                <EmptyState
                  level={2}
                  icon={<TrainFront size={24} />}
                  title="Ingen avganger de neste timene"
                />
              )}
              {upcoming && upcoming.length > 0 && (
                <ol aria-label="Neste avganger">
                  {upcoming.slice(0, shown).map((departure) => {
                    const late = departure.expected.getTime() - departure.aimed.getTime() >= 60_000;
                    return (
                      <li
                        key={departure.key}
                        className={cn(rowBody, "border-b border-border")}
                        data-departure=""
                        onPointerEnter={(event) => {
                          if (event.pointerType === "mouse") setHovered(departure.line.id);
                        }}
                      >
                        <Badge line={departure.line} lines={lines} />
                        <span className="min-w-0 flex-1">
                          <span
                            className={cn(
                              "block truncate text-body text-ink",
                              departure.cancelled && "text-muted line-through",
                            )}
                          >
                            {departure.destination}
                          </span>
                          {departure.platform && (
                            <span className="block text-xs text-muted">
                              {departure.line.mode === "rail"
                                ? `Spor ${departure.platform}`
                                : `Plattform ${departure.platform}`}
                            </span>
                          )}
                        </span>
                        <span className={rowEnd}>
                          {departure.cancelled ? (
                            <span className="text-danger">Innstilt</span>
                          ) : (
                            <>
                              <span className="block">{when(departure.expected, now)}</span>
                              {late && (
                                <span className="block text-xs font-normal text-muted">
                                  <span className="sr-only">Rutetid </span>
                                  <s>{clock.format(departure.aimed)}</s>
                                </span>
                              )}
                            </>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              )}
            </>
          ) : (
            <>
              {!listed && !servicesFailed && <Loading>Henter linjene …</Loading>}
              {servicesFailed && !listed && <Failed retry={retry} />}
              {rows && !rows.length && (
                <EmptyState
                  level={2}
                  icon={<TrainFront size={24} />}
                  title="Ingen avganger en vanlig hverdag"
                  description="Mellom kl. 7 og 19."
                />
              )}
              {rows && rows.length > 0 && (
                <ul aria-label="Linjer herfra">
                  {rows.map((row) => {
                    const on = kept === row.line.id;
                    return (
                      <li key={row.key} className="border-b border-border" data-line-service="">
                        <button
                          type="button"
                          aria-pressed={on}
                          className={cn(
                            rowBody,
                            // The list rows' wash, bleeding past the text so
                            // its edge never moves; kept out, it stays.
                            "relative isolate -outline-offset-2",
                            "before:absolute before:inset-x-[-12px] before:inset-y-1 before:-z-1 before:rounded-xl max-md:before:inset-x-[-8px]",
                            "hover:before:bg-ink/[0.05] dark:hover:before:bg-surface-muted/65",
                            "pointer-coarse:active:before:bg-ink/[0.05] dark:pointer-coarse:active:before:bg-surface-muted/65",
                            "aria-pressed:before:bg-ink/[0.08]!",
                          )}
                          onPointerEnter={(event) => {
                            if (event.pointerType === "mouse") setHovered(row.line.id);
                          }}
                          onFocus={() => setHovered(row.line.id)}
                          onBlur={() => setHovered(null)}
                          onClick={() => setKept(on ? null : row.line.id)}
                        >
                          <Badge line={row.line} lines={lines} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-body text-ink">{row.destination}</span>
                            {row.also.length > 0 && (
                              <span className="block truncate text-xs text-muted">
                                også {row.also.join(", ")}
                              </span>
                            )}
                          </span>
                          <span className={rowEnd}>{frequency(row, minutes)}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
