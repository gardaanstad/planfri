"use client";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { CloudOff, LoaderCircle, RefreshCw, TrainFront } from "lucide-react";
import { cn } from "../lib/cn";
import {
  type Departure,
  type DepartureMode,
  frequency,
  type LineService,
  type LineServices,
  readDepartures,
  readLineServices,
  readSectionServices,
  type SectionServices,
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
import type { TransitSection, TransitStation } from "./project-map";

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
 * A line and how often it runs, as a row that brings the line out on the
 * map while hovered and keeps it out once pressed.
 */
function ServiceRow({
  service,
  lines,
  minutes,
  kept,
  onHover,
  onKeep,
}: {
  service: LineService;
  lines: Map<string, TransitLine> | null;
  /** The window's length, for its frequency. */
  minutes: number;
  kept: boolean;
  onHover: (line: string | null) => void;
  onKeep: (kept: boolean) => void;
}) {
  return (
    <li className="border-b border-border" data-line-service="">
      <button
        type="button"
        aria-pressed={kept}
        className={cn(
          rowBody,
          // The list rows' wash, bleeding past the text so its edge never
          // moves; kept out, it stays.
          "relative isolate -outline-offset-2",
          "before:absolute before:inset-x-[-12px] before:inset-y-1 before:-z-1 before:rounded-xl max-md:before:inset-x-[-8px]",
          "hover:before:bg-ink/[0.05] dark:hover:before:bg-surface-muted/65",
          "pointer-coarse:active:before:bg-ink/[0.05] dark:pointer-coarse:active:before:bg-surface-muted/65",
          "aria-pressed:before:bg-ink/[0.08]!",
        )}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") onHover(service.line.id);
        }}
        onFocus={() => onHover(service.line.id)}
        onBlur={() => onHover(null)}
        onClick={() => onKeep(!kept)}
      >
        <Badge line={service.line} lines={lines} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body text-ink">{service.destination}</span>
          {service.also.length > 0 && (
            <span className="block truncate text-xs text-muted">
              også {service.also.join(", ")}
            </span>
          )}
        </span>
        <span className={rowEnd}>{frequency(service, minutes)}</span>
      </button>
    </li>
  );
}

/** Services by mode, then code, then destination. */
const byLine = (a: LineService, b: LineService) =>
  modeOrder.indexOf(a.line.mode) - modeOrder.indexOf(b.line.mode) ||
  natural.compare(a.line.code, b.line.code) ||
  natural.compare(a.destination, b.destination);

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
  const rows = listed?.services.slice().sort(byLine);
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
                  {rows.map((row) => (
                    <ServiceRow
                      key={row.key}
                      service={row}
                      lines={lines}
                      minutes={minutes}
                      kept={kept === row.line.id}
                      onHover={setHovered}
                      onKeep={(on) => setKept(on ? row.line.id : null)}
                    />
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * A stretch of line picked on the map's transit layer, between two
 * stations, as a panel as a station's is: every line running it and how
 * often, each way, on an ordinary weekday. A line counts its trips from
 * the stop on one side with the other next, so trains passing the
 * stations by count where they run, and lines that run there at other
 * times are named under the rest. Its lines are out on the map while
 * it's open; hovering one brings it out alone, a press keeps it out.
 */
export function TransitSectionPanel({
  section,
  lines,
  onHighlight,
}: {
  section: TransitSection;
  lines: Map<string, TransitLine> | null;
  /** The line to bring out on the map, or none. */
  onHighlight: (line: string | null) => void;
}) {
  const [services, setServices] = useState<SectionServices | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [kept, setKept] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const highlight = hovered ?? kept;
  const report = useEffectEvent((line: string | null) => onHighlight(line));
  useEffect(() => report(highlight), [highlight]);
  useEffect(() => () => report(null), []);
  // A new stretch is a new panel (keyed), so this reads once, and again
  // to retry.
  useEffect(() => {
    const controller = new AbortController();
    readSectionServices(section.lines, controller.signal)
      .then((next) => {
        setServices(next);
        setFailed(false);
      })
      .catch((error: Error) => {
        if (error.name !== "AbortError") setFailed(true);
      });
    return () => controller.abort();
  }, [section.lines, attempt]);

  const [from, to] = section.ends;
  const title = `${from.name} – ${to.name}`;
  const minutes = services ? (services.to - services.from) * 60 : 720;
  const ways = services
    ? [
        { id: "towards", end: to, rows: services.towards.slice().sort(byLine) },
        { id: "back", end: from, rows: services.back.slice().sort(byLine) },
      ].filter((way) => way.rows.length)
    : null;
  // Lines drawn here that run neither way in the window: at night, at
  // weekends, now and then.
  const running = new Set([...(services?.towards ?? []), ...(services?.back ?? [])].map((row) => row.line.id));
  const idle = section.lines
    .flatMap((line) => (running.has(line.id) ? [] : (lines?.get(line.id) ?? [])))
    .sort((a, b) => natural.compare(a.code, b.code));
  const modes = [...new Set(section.lines.map((line) => lines?.get(line.id)?.mode ?? section.mode))];
  const id = `transit-${section.id.replace(/\W/g, "")}`;

  return (
    <section
      aria-label={`Strekningen ${title}`}
      aria-busy={!services && !failed}
      className="flex min-h-0 flex-1 flex-col"
      data-transit-section=""
    >
      <PanelHeader id={`${id}-title`} title={title} />
      <div
        className={cn(
          `min-h-0 flex-1 ${sheetScroll} px-4.5 pb-8 scrollbar-thin md:px-gutter-scroll`,
          underHeader,
        )}
        data-drawer-scroll
        // Off a row, onto the panel's own space or out of it, the line goes.
        onPointerOver={(event) => {
          if (!(event.target as Element).closest("[data-line-service]")) setHovered(null);
        }}
        onPointerLeave={() => setHovered(null)}
      >
        <p className="text-xs text-muted">
          {[
            ...modes.map((mode) => modeNames[mode]),
            `hverdager kl. ${services?.from ?? 7}–${services?.to ?? 19}`,
          ].join(" · ")}
        </p>
        {!services && !failed && <Loading>Henter linjene …</Loading>}
        {failed && !services && <Failed retry={() => setAttempt((n) => n + 1)} />}
        {ways && !ways.length && (
          <EmptyState
            level={2}
            icon={<TrainFront size={24} />}
            title="Ingen avganger en vanlig hverdag"
            description="Mellom kl. 7 og 19."
          />
        )}
        {ways?.map((way) => (
          <div key={way.id} className="mt-5 first-of-type:mt-4">
            <h3 id={`${id}-${way.id}`} className="text-item">
              Mot {way.end.name}
            </h3>
            <ul aria-labelledby={`${id}-${way.id}`} className="mt-1">
              {way.rows.map((row) => (
                <ServiceRow
                  key={row.key}
                  service={row}
                  lines={lines}
                  minutes={minutes}
                  kept={kept === row.line.id}
                  onHover={setHovered}
                  onKeep={(on) => setKept(on ? row.line.id : null)}
                />
              ))}
            </ul>
          </div>
        ))}
        {services && idle.length > 0 && (
          <p className="mt-4 text-xs text-muted">
            Kjører ikke hverdager kl. {services.from}–{services.to}:{" "}
            {idle.map((line) => line.code || modeNames[line.mode]).join(", ")}
          </p>
        )}
      </div>
    </section>
  );
}
