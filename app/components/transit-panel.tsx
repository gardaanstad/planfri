"use client";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { LoaderCircle, RefreshCw, X } from "lucide-react";
import { cn } from "../lib/cn";
import {
  type Departure,
  type DepartureMode,
  frequency,
  type LineServices,
  readDepartures,
  readLineServices,
} from "../lib/entur";
import {
  textOn,
  type TransitLine,
  transitModeColors,
  transitModeLabels,
} from "../lib/transit";
import { iconButton, textButton } from "../lib/ui";
import { EdgeBlur, edgeReach, setEdgeIn } from "./edge-blur";
import type { TransitStation } from "./project-map";

const smallIcon = cn(iconButton, "size-8 rounded-lg pointer-coarse:size-10");
// Read again this often while open, and the minutes counted down between.
const refreshEvery = 30_000;
const tickEvery = 15_000;
const shown = 12;

/** What the card lists: the next departures, or every line and how often it runs. */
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
      className="inline-flex h-5 min-w-8 shrink-0 items-center justify-center rounded-sm px-1.5 text-2xs font-semibold tabular-nums"
      style={{ background: color, color: textOn(color) }}
      title={modeNames[line.mode]}
    >
      {line.code || modeNames[line.mode]}
    </span>
  );
}

function Status({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center gap-2 px-3.5 text-xs text-muted" role="status">
      {children}
    </div>
  );
}

function Loading({ children }: { children: ReactNode }) {
  return (
    <Status>
      <LoaderCircle
        size={16}
        className="shrink-0 animate-spin motion-reduce:animate-none"
        aria-hidden="true"
      />
      {children}
    </Status>
  );
}

function Failed({ retry }: { retry: () => void }) {
  return (
    <Status>
      <span className="mr-auto">Kunne ikke hente fra Entur.</span>
      <button type="button" className={cn(textButton, "min-h-9 text-xs")} onClick={retry}>
        <RefreshCw size={14} aria-hidden="true" />
        Prøv igjen
      </button>
    </Status>
  );
}

/**
 * A station picked on the map's transit layer: its next departures, live
 * from Entur and read again every half minute (the minutes counting down
 * between), or every line leaving it and how often, on an ordinary
 * weekday. Hovering a line brings it out on the map; in the lines, a press
 * keeps it out.
 */
export function TransitPanel({
  station,
  lines,
  view,
  onView,
  onHighlight,
  onClose,
  keyboard,
  className,
}: {
  station: TransitStation;
  lines: Map<string, TransitLine> | null;
  view: TransitView;
  onView: (view: TransitView) => void;
  /** The line to bring out on the map, or none. */
  onHighlight: (line: string | null) => void;
  onClose: () => void;
  /** Escape closes it: nothing else over the map takes keys. */
  keyboard: boolean;
  className?: string;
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

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    onClose();
  });
  useEffect(() => {
    if (!keyboard) return;
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [keyboard]);

  // The list blurs out under the tabs as it scrolls, and at its foot while
  // more runs on below.
  const list = useRef<HTMLDivElement>(null);
  const topBlur = useRef<HTMLDivElement>(null);
  const bottomBlur = useRef<HTMLDivElement>(null);
  const edges = () => {
    const scroller = list.current;
    if (!scroller) return;
    setEdgeIn(topBlur.current, scroller.scrollTop / edgeReach);
    setEdgeIn(
      bottomBlur.current,
      (scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop) / edgeReach,
    );
  };
  useLayoutEffect(edges);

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

  return (
    <div
      role="region"
      aria-label={`Avganger fra ${station.name}`}
      aria-busy={view === "departures" ? !upcoming && !boardFailed : !listed && !servicesFailed}
      data-transit-panel=""
      className={cn(
        "flex w-[min(360px,calc(100%-24px))] flex-col rounded-xl border border-border bg-surface shadow-popover",
        className,
      )}
    >
      <div className="flex items-start gap-2 pt-2.5 pr-1.5 pl-3.5">
        <div className="min-w-0 flex-1 pt-0.5">
          <h2 className="truncate text-item text-ink">{station.name}</h2>
          <p className="mt-0.5 truncate text-xs text-muted">
            {[...modes.map((mode) => modeNames[mode]), note].join(" · ")}
          </p>
        </div>
        <button
          type="button"
          className={smallIcon}
          aria-label="Lukk avganger"
          data-tooltip="Lukk avganger"
          onClick={onClose}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <div
        role="tablist"
        aria-label="Vis"
        className="mx-3.5 mt-1 flex gap-5 border-b border-border"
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
              "relative -mb-px flex min-h-9 items-center border-b-2 border-transparent pointer-coarse:min-h-11",
              "text-sm leading-normal font-medium whitespace-nowrap text-muted",
              "hover:text-ink aria-selected:border-ink aria-selected:text-ink",
              // Each reaches halfway across the gap to the other.
              "after:absolute after:inset-y-0",
              index === 0 ? "after:left-0 after:-right-2.5" : "after:-left-2.5 after:right-0",
            )}
            data-press=""
            onClick={() => onView(tab)}
          >
            {label}
          </button>
        ))}
      </div>
      <div
        className="relative min-h-0"
        id={`${id}-${view}`}
        role="tabpanel"
        aria-labelledby={`${id}-${view}-tab`}
      >
        <div
          ref={list}
          onScroll={edges}
          className="scrollbar-thin max-h-[min(420px,50dvh)] overflow-y-auto py-1.5 max-md:max-h-[28dvh]"
          onPointerLeave={() => setHovered(null)}
        >
          {view === "departures" ? (
            <>
              {!upcoming && !boardFailed && <Loading>Henter avganger …</Loading>}
              {boardFailed && !upcoming && <Failed retry={() => setAttempt((n) => n + 1)} />}
              {upcoming && !upcoming.length && <Status>Ingen avganger de neste timene.</Status>}
              {upcoming && upcoming.length > 0 && (
                <ol aria-label="Neste avganger">
                  {upcoming.slice(0, shown).map((departure) => {
                    const late = departure.expected.getTime() - departure.aimed.getTime() >= 60_000;
                    return (
                      <li
                        key={departure.key}
                        className="flex min-h-10 items-center gap-2.5 px-3.5 py-1"
                        data-departure=""
                        onPointerEnter={(event) => {
                          if (event.pointerType === "mouse") setHovered(departure.line.id);
                        }}
                      >
                        <Badge line={departure.line} lines={lines} />
                        <span className="min-w-0 flex-1">
                          <span
                            className={cn(
                              "block truncate text-sm text-ink",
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
                        <span className="shrink-0 text-right">
                          {departure.cancelled ? (
                            <span className="text-sm font-medium text-danger">Innstilt</span>
                          ) : (
                            <>
                              <span className="block text-sm font-medium text-ink tabular-nums">
                                {when(departure.expected, now)}
                              </span>
                              {late && (
                                <span className="block text-xs text-muted tabular-nums">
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
              {servicesFailed && !listed && <Failed retry={() => setAttempt((n) => n + 1)} />}
              {rows && !rows.length && <Status>Ingen avganger en vanlig hverdag kl. 7–19.</Status>}
              {rows && rows.length > 0 && (
                <ul aria-label="Linjer herfra" className="px-1.5">
                  {rows.map((row) => {
                    const on = kept === row.line.id;
                    return (
                      <li key={row.key} data-line-service="">
                        <button
                          type="button"
                          aria-pressed={on}
                          className={cn(
                            "flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 py-1 text-left -outline-offset-2",
                            "hover:bg-ink/[0.05] pointer-coarse:active:bg-ink/[0.05] aria-pressed:bg-ink/[0.08]",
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
                            <span className="block truncate text-sm text-ink">{row.destination}</span>
                            {row.also.length > 0 && (
                              <span className="block truncate text-xs text-muted">
                                også {row.also.join(", ")}
                              </span>
                            )}
                          </span>
                          <span className="shrink-0 text-right text-sm font-medium text-ink tabular-nums">
                            {frequency(row, minutes)}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>
        <EdgeBlur ref={topBlur} edge="top" className="top-0 h-8" />
        <EdgeBlur
          ref={bottomBlur}
          edge="bottom"
          className="bottom-0 h-12"
          corners="rounded-b-[11px]"
        />
      </div>
    </div>
  );
}
