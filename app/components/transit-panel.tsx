"use client";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";
import { ChevronDown, CloudOff, RefreshCw, TrainFront, TriangleAlert } from "lucide-react";
import { cx } from "../lib/cn";
import {
  type Departure,
  type DepartureMode,
  frequency,
  type LineService,
  type LineServices,
  readDepartures,
  readLineDepartures,
  readLineServices,
  readSectionServices,
  readTrip,
  type SectionServices,
  type Trip,
  type TripStop,
} from "../lib/entur";
import {
  lineName,
  stationLabel,
  textOn,
  type TransitLine,
  transitModeColors,
  transitModeLabels,
} from "../lib/transit";
import { tabLabel, underHeader, panelScroll } from "../lib/ui";
import EmptyState, { EmptyAction, LoadingState } from "./empty-state";
import { PanelHeader } from "./panel";
import type { TransitSection, TransitStation } from "./project-map";

// Read again this often while open, and the minutes counted down between.
const refreshEvery = 30_000;
const tickEvery = 15_000;
const shown = 12;

/** In place of "sanntid" while the last read failed: what shows may be old. */
const notUpdated = "ikke oppdatert, prøver igjen";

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
/** Norway's time, wherever it's read. */
const clock = new Intl.DateTimeFormat("nb-NO", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Oslo" });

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
/**
 * Runs `read` now and again `refreshEvery` after each run, until the
 * returned stop; `onFail` when a read fails. For an effect to return. A
 * hidden tab reads nothing: it reads once it shows again, and on from there.
 */
function poll(read: (signal: AbortSignal) => Promise<void>, onFail: () => void) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Due while hidden: read on showing.
  let due = false;
  const run = async () => {
    timer = undefined;
    if (document.hidden) {
      due = true;
      return;
    }
    try {
      await read(controller.signal);
    } catch (error) {
      if ((error as Error).name === "AbortError") return;
      onFail();
    }
    if (!controller.signal.aborted) timer = setTimeout(run, refreshEvery);
  };
  const shown = () => {
    if (document.hidden || !due) return;
    due = false;
    void run();
  };
  document.addEventListener("visibilitychange", shown);
  void run();
  return () => {
    controller.abort();
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", shown);
  };
}

/** Brings `line` out on the map as it changes, and none once closed. */
function useHighlight(line: string | null, onHighlight: (line: string | null) => void) {
  const report = useEffectEvent(onHighlight);
  useEffect(() => report(line), [line]);
  useEffect(() => () => report(null), []);
}

/**
 * A panel's scrolling body whose `rows` bring their lines out on hover:
 * off a row, onto the panel's own space or out of it, the line goes.
 */
function HoverScroll({
  rows,
  onLeave,
  children,
}: {
  rows: string;
  onLeave: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className={cx(panelScroll, underHeader)}
      data-drawer-scroll
      onPointerOver={(event) => {
        if (!(event.target as Element).closest(rows)) onLeave();
      }}
      onPointerLeave={onLeave}
    >
      {children}
    </div>
  );
}

const rowBody = "flex min-h-14 w-full items-center gap-3 py-2 text-left";
const rowEnd = "shrink-0 text-right text-body font-medium text-ink tabular-nums";
/** A pressable row's wash, bleeding past the text so its edge never moves; pressed, it stays. */
const rowWash = cx(
  "relative isolate -outline-offset-2",
  "before:absolute before:inset-x-[-8px] before:inset-y-1 before:-z-1 before:rounded-xl",
  "hover:before:bg-ink/[0.05] dark:hover:before:bg-surface-muted/65",
  "pointer-coarse:active:before:bg-ink/[0.05] dark:pointer-coarse:active:before:bg-surface-muted/65",
  "aria-pressed:before:bg-ink/[0.08]!",
);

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
        className={cx(rowBody, rowWash)}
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

/** A departure's time at its end: when, live, the timetable's struck under it if late. */
function DepartureTime({ departure, now }: { departure: Departure; now: number }) {
  if (departure.cancelled) return <span className="text-danger">Innstilt</span>;
  const late = departure.expected.getTime() - departure.aimed.getTime() >= 60_000;
  return (
    <>
      <span className="block">{when(departure.expected, now)}</span>
      {late && (
        <span className="block text-xs font-normal text-muted">
          <span className="sr-only">Rutetid </span>
          <s>{clock.format(departure.aimed)}</s>
        </span>
      )}
    </>
  );
}

/** A departure on the board, as a row that opens its trip and brings its line out while hovered. */
function DepartureRow({
  departure,
  lines,
  now,
  onHover,
  onOpen,
}: {
  departure: Departure;
  lines: Map<string, TransitLine> | null;
  now: number;
  onHover: (line: string | null) => void;
  onOpen: () => void;
}) {
  return (
    <li className="border-b border-border" data-departure="">
      <button
        type="button"
        className={cx(rowBody, rowWash)}
        data-trip={departure.key}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") onHover(departure.line.id);
        }}
        onFocus={() => onHover(departure.line.id)}
        onBlur={() => onHover(null)}
        onClick={onOpen}
      >
        <Badge line={departure.line} lines={lines} />
        <span className="min-w-0 flex-1">
          <span
            className={cx(
              "block truncate text-body",
              departure.cancelled ? "text-muted line-through" : "text-ink",
            )}
          >
            {departure.destination}
          </span>
          {departure.platform && (
            <span className="block text-xs text-muted">
              {platformLabel(departure.line.mode, departure.platform)}
            </span>
          )}
        </span>
        <span className={rowEnd}>
          <DepartureTime departure={departure} now={now} />
        </span>
      </button>
    </li>
  );
}

function platformLabel(mode: DepartureMode, platform: string) {
  return mode === "rail" ? `Spor ${platform}` : `Plattform ${platform}`;
}

/** "45 min", "1 t 5 min". */
function duration(minutes: number) {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} t ${m % 60} min` : `${m / 60} t`;
}
const minutesBetween = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 60_000;

/** The vehicle's state against its timetable, from where the trip is picked up. */
function tripStatus(stop: TripStop, trip: Trip) {
  if (stop.cancelled) return { text: "Innstilt", tone: "text-danger" };
  const late = Math.round(minutesBetween(stop.aimedDeparture, stop.expectedDeparture));
  if (late >= 1) return { text: `${late} min forsinket`, tone: "text-warning" };
  if (late <= -1) return { text: `${-late} min tidlig`, tone: "text-warning" };
  return trip.realtime
    ? { text: "I rute", tone: "text-accent" }
    : { text: "Rutetid", tone: "text-muted" };
}

/** A stop's time on the trip: live, the timetable's struck beside it if it's off by a minute. */
function StopTime({ aimed, expected, passed }: { aimed: Date; expected: Date; passed: boolean }) {
  const off = Math.abs(minutesBetween(aimed, expected)) >= 1;
  return (
    <span className="block text-right tabular-nums">
      <span className={cx("block", off && !passed && "text-warning")}>{clock.format(expected)}</span>
      {off && (
        <span className="block text-xs text-muted">
          <span className="sr-only">Rutetid </span>
          <s>{clock.format(aimed)}</s>
        </span>
      )}
    </span>
  );
}

/**
 * One departure's whole trip, as a view in the station's panel: where it
 * goes and when it's there, live from Entur and read again every half
 * minute; every stop with its time, those it has passed faded and those
 * before this station folded away; and the line's next departures the
 * same way from here, to switch between.
 */
function TripView({
  departure,
  station,
  lines,
  now,
  onBack,
  onPick,
}: {
  departure: Departure;
  station: TransitStation;
  lines: Map<string, TransitLine> | null;
  now: number;
  onBack: () => void;
  onPick: (departure: Departure) => void;
}) {
  const ref = departure.trip;
  const [trip, setTrip] = useState<(Trip & { key: string }) | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [others, setOthers] = useState<{ key: string; departures: Departure[] } | null>(null);
  const [showEarlier, setShowEarlier] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  useEffect(
    () =>
      poll(
        async (signal) => {
          const next = await readTrip(ref, signal);
          setTrip({ ...next, key: departure.key });
          setFailed(false);
          // The line's others going its way from here (the stop it calls at
          // next), their delays read as often as its own.
          readLineDepartures(station.id, departure.line.id, next.stops[ref.position + 1]?.id ?? null, signal)
            .then((list) => setOthers({ key: departure.key, departures: list }))
            .catch(() => {});
        },
        () => setFailed(true),
      ),
    [ref, departure.key, departure.line.id, station.id, attempt],
  );

  const current = trip?.key === departure.key ? trip : null;
  const here = current?.stops[ref.position];

  const stops = current?.stops ?? [];
  const last = stops.at(-1);
  const earlier = stops.slice(0, ref.position);
  const later = stops.slice(ref.position);
  // Faded once left, by the vehicle's own report or by the clock.
  const passed = (stop: TripStop, index: number) =>
    stop.passed ||
    (index === stops.length - 1 ? stop.expectedArrival : stop.expectedDeparture).getTime() < now - 30_000;
  const color = lineColor(departure.line, lines);
  const status = here && current ? tripStatus(here, current) : null;
  const upcoming = (others?.key === departure.key ? others.departures : [])
    .filter((d) => d.expected.getTime() > now - 60_000)
    .slice(0, 8);
  // The current one among the rest, where the list has it.
  const listed = upcoming.some((d) => d.trip.id === ref.id) ? upcoming : [departure, ...upcoming.slice(0, 7)];
  const meta = [
    modeNames[departure.line.mode],
    current && lineName({ name: current.line.name, code: current.line.code }),
    current?.operator,
    current && failed && notUpdated,
  ].filter(Boolean);

  // `top`: the first row shown, with no rail running into it.
  const stopRow = (stop: TripStop, index: number, top: boolean) => {
    const isHere = index === ref.position;
    const isLast = index === stops.length - 1;
    const isFirst = index === 0;
    // Faded: left behind, or before this station, where the trip isn't taken.
    const left = passed(stop, index);
    const gone = left || index < ref.position;
    // The rail's stretch onward from this stop is behind the vehicle once
    // the next stop is passed too, or before this station.
    const behind = !isLast && (index < ref.position || passed(stops[index + 1], index + 1));
    const arrival = isLast;
    const notes = [
      stop.cancelled && "Innstilt",
      !stop.boarding && !isLast && stop.alighting && "Kun avstigning",
      !stop.alighting && !isFirst && stop.boarding && "Kun påstigning",
      stop.request && "Stopper ved behov",
    ].filter(Boolean);
    const after = index > ref.position ? minutesBetween(here!.expectedDeparture, stop.expectedArrival) : null;
    return (
      <li
        key={`${stop.id}-${index}`}
        className={cx("relative grid grid-cols-[3.25rem_1.25rem_1fr_auto] gap-x-2.5", gone && "text-muted")}
        aria-current={isHere ? "location" : undefined}
        data-trip-stop=""
      >
        <span className={cx("pt-2.5 pb-3 text-body", isHere ? "font-semibold" : "", gone ? "text-muted" : "text-ink")}>
          <StopTime
            aimed={arrival ? stop.aimedArrival : stop.aimedDeparture}
            expected={arrival ? stop.expectedArrival : stop.expectedDeparture}
            passed={gone}
          />
        </span>
        {/* The rail: the line's colour through the stops, faded behind the vehicle. */}
        <span className="relative flex justify-center" aria-hidden="true">
          {!top && (
            <span
              className="absolute top-0 h-4.5 w-1"
              style={{ background: color, opacity: gone || index <= ref.position ? 0.3 : 1 }}
            />
          )}
          {!isLast && (
            <span
              className="absolute top-4.5 bottom-0 w-1"
              style={{ background: color, opacity: behind ? 0.3 : 1 }}
            />
          )}
          <span
            className={cx(
              "relative rounded-full border-[3px] bg-surface",
              isHere || isLast || isFirst ? "mt-3 size-3.5" : "mt-3.25 size-3",
            )}
            style={{
              borderColor: color,
              background: isHere ? color : undefined,
              opacity: gone && !isHere ? 0.45 : 1,
            }}
          />
          {/* The vehicle, between the last stop it left and the next. */}
          {left && !passed(stops[index + 1] ?? stop, index + 1) && !isLast && current?.realtime && (
            <span
              className="absolute bottom-0 z-1 flex size-5 translate-y-1/2 items-center justify-center rounded-full ring-2 ring-surface"
              style={{ background: color, color: textOn(color) }}
              data-trip-vehicle=""
            >
              <span className="sr-only">Er her nå</span>
              <span className="size-1.5 rounded-full bg-current motion-safe:animate-pulse" />
            </span>
          )}
        </span>
        <span className="min-w-0 pt-2.5 pb-3">
          <span
            className={cx(
              "block text-body leading-snug",
              isHere || isLast ? "font-semibold" : "",
              gone ? "text-muted" : "text-ink",
              stop.cancelled && "line-through",
            )}
          >
            {stationLabel(stop.name)}
          </span>
          {(isHere && stop.platform) || notes.length ? (
            <span className="block text-xs text-muted">
              {[isHere && stop.platform && platformLabel(departure.line.mode, stop.platform), ...notes]
                .filter(Boolean)
                .join(" · ")}
            </span>
          ) : null}
        </span>
        <span className="pt-2.75 text-xs text-muted tabular-nums">
          {after !== null && `${duration(after)}`}
        </span>
      </li>
    );
  };

  return (
    <section
      aria-label={`${departure.line.code} ${departure.destination}`}
      aria-busy={!current && !failed}
      className="flex min-h-0 flex-1 flex-col"
      data-transit-trip=""
    >
      <PanelHeader
        title={departure.destination || current?.destination}
        icon={<Badge line={departure.line} lines={lines} />}
        headingRef={heading}
        onBack={onBack}
      />
      <div className={cx(panelScroll, underHeader)} data-drawer-scroll>
        <p className="text-xs text-muted">{meta.join(" · ")}</p>
        {!current && !failed && <LoadingState className="min-h-48">Henter turen …</LoadingState>}
        {failed && !current && <Failed retry={() => setAttempt((n) => n + 1)} />}
        {current && here && last && (
          <>
            <dl className="mt-4 grid grid-cols-3 rounded-xl bg-surface-muted py-3 text-ui">
              {[
                {
                  label: `Fra ${stationLabel(here.name)}`,
                  value: clock.format(here.expectedDeparture),
                  sub: status ? <span className={status.tone}>{status.text}</span> : null,
                },
                {
                  label: `Ankomst ${stationLabel(last.name)}`,
                  value: clock.format(last.expectedArrival),
                  sub: null,
                },
                {
                  label: "Reisetid",
                  value: duration(minutesBetween(here.expectedDeparture, last.expectedArrival)),
                  sub: `${later.length - 1} stopp`,
                },
              ].map((item, index) => (
                <div
                  key={item.label}
                  className={cx("flex min-w-0 flex-col px-3", index > 0 && "border-l border-border-strong/70")}
                >
                  <dt className="truncate text-xs text-muted">{item.label}</dt>
                  <dd className="order-first text-heading leading-tight text-ink tabular-nums">{item.value}</dd>
                  {item.sub && <dd className="mt-0.5 truncate text-xs text-muted">{item.sub}</dd>}
                </div>
              ))}
            </dl>
            {current.notices.map((notice) => (
              <p
                key={notice}
                className="mt-3 flex gap-2 rounded-xl bg-surface-muted px-3 py-2.5 text-ui leading-5 text-ink-soft"
                data-trip-notice=""
              >
                <TriangleAlert size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
                {notice}
              </p>
            ))}
            <h3 className="mt-6 text-item">Stopp</h3>
            <div className="mt-1">
              {earlier.length > 0 && (
                <button
                  type="button"
                  className="-mx-1 flex min-h-9 items-center gap-1.5 rounded-lg px-1 text-ui text-muted hover:text-ink"
                  aria-expanded={showEarlier}
                  onClick={() => setShowEarlier((open) => !open)}
                  data-press=""
                >
                  <ChevronDown
                    size={16}
                    className={cx("transition-transform", showEarlier && "rotate-180")}
                    aria-hidden="true"
                  />
                  {showEarlier
                    ? "Skjul stoppene før"
                    : `${earlier.length} ${earlier.length === 1 ? "stopp" : "stopp"} før, fra ${stationLabel(stops[0].name)}`}
                </button>
              )}
              <ol aria-label="Stoppene på turen">
                {(showEarlier ? stops : later).map((stop, k) => stopRow(stop, showEarlier ? k : k + ref.position, k === 0))}
              </ol>
            </div>
            {listed.length > 1 && (
              <>
                <h3 className="mt-6 text-item">
                  Flere avganger med {departure.line.code || modeNames[departure.line.mode].toLowerCase()}
                </h3>
                <ul className="mt-2.5 flex flex-wrap gap-2" aria-label="Flere avganger">
                  {listed.map((other) => {
                    const chosen = other.trip.id === ref.id;
                    const elsewhere = other.destination !== departure.destination;
                    return (
                      <li key={other.key}>
                        <button
                          type="button"
                          aria-current={chosen ? "true" : undefined}
                          className={cx(
                            "flex min-h-11 min-w-16 flex-col items-center justify-center rounded-xl border border-border px-3 py-1 text-ui font-medium tabular-nums",
                            "hover:bg-surface-muted aria-current:border-ink aria-current:bg-ink aria-current:text-surface",
                            other.cancelled ? "text-muted line-through" : "text-ink",
                          )}
                          onClick={() => !chosen && onPick(other)}
                          data-press=""
                          data-other-departure=""
                        >
                          <span>{when(other.expected, now)}</span>
                          {elsewhere && (
                            <span className="max-w-28 truncate text-2xs font-normal opacity-75">
                              {other.destination}
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </>
        )}
      </div>
    </section>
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
 * Self-contained inside a `Panel`.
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
  // A departure opened to its whole trip; its line stays out on the map.
  const [trip, setTrip] = useState<Departure | null>(null);
  const opened = useRef<string | null>(null);
  const highlight = hovered ?? trip?.line.id ?? (view === "lines" ? kept : null);
  useHighlight(highlight, onHighlight);

  // Not while a trip covers it: read again on coming back to it.
  const boardShown = view === "departures" && !trip;
  useEffect(() => {
    if (!boardShown) return;
    return poll(
      async (signal) => {
        const next = await readDepartures(station.id, signal);
        setBoard({ id: station.id, departures: next.departures });
        setBoardFailed(false);
        setNow(Date.now());
      },
      () => setBoardFailed(true),
    );
  }, [station.id, boardShown, attempt]);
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
      ? boardFailed && current
        ? notUpdated
        : "sanntid fra Entur"
      : `hverdager kl. ${listed?.from ?? 7}–${listed?.to ?? 19}`;
  const id = `transit-${station.id.replace(/\W/g, "")}`;
  const retry = () => setAttempt((n) => n + 1);
  function openTrip(departure: Departure) {
    opened.current = departure.key;
    setHovered(null);
    setTrip(departure);
  }
  // Back on the board, focus returns to the departure that was opened.
  useEffect(() => {
    if (trip || !opened.current) return;
    document.querySelector<HTMLElement>(`[data-trip="${CSS.escape(opened.current)}"]`)?.focus({ preventScroll: true });
    opened.current = null;
  }, [trip]);

  if (trip)
    return (
      <TripView
        // Another departure is a new trip, read afresh.
        key={trip.key}
        departure={trip}
        station={station}
        lines={lines}
        now={now}
        onBack={() => setTrip(null)}
        onPick={setTrip}
      />
    );

  return (
    <section
      aria-label={`Avganger fra ${station.name}`}
      aria-busy={view === "departures" ? !upcoming && !boardFailed : !listed && !servicesFailed}
      className="flex min-h-0 flex-1 flex-col"
      data-transit-panel=""
    >
      <PanelHeader id={`${id}-title`} title={station.name} />
      <HoverScroll rows="[data-departure], [data-line-service]" onLeave={() => setHovered(null)}>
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
              className={cx(
                "relative -mb-px flex min-h-11 items-center border-b-2 border-transparent",
                tabLabel,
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
              {!upcoming && !boardFailed && <LoadingState className="min-h-48">Henter avganger …</LoadingState>}
              {/* Nothing left of what was read, and nothing new: not an empty board. */}
              {boardFailed && !upcoming?.length && <Failed retry={retry} />}
              {upcoming && !upcoming.length && !boardFailed && (
                <EmptyState
                  level={2}
                  icon={<TrainFront size={24} />}
                  title="Ingen avganger de neste timene"
                />
              )}
              {upcoming && upcoming.length > 0 && (
                <ol aria-label="Neste avganger">
                  {upcoming.slice(0, shown).map((departure) => (
                    <DepartureRow
                      key={departure.key}
                      departure={departure}
                      lines={lines}
                      now={now}
                      onHover={setHovered}
                      onOpen={() => openTrip(departure)}
                    />
                  ))}
                </ol>
              )}
            </>
          ) : (
            <>
              {!listed && !servicesFailed && <LoadingState className="min-h-48">Henter linjene …</LoadingState>}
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
      </HoverScroll>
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
  useHighlight(highlight, onHighlight);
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
      <HoverScroll rows="[data-line-service]" onLeave={() => setHovered(null)}>
        <p className="text-xs text-muted">
          {[
            ...modes.map((mode) => modeNames[mode]),
            `hverdager kl. ${services?.from ?? 7}–${services?.to ?? 19}`,
          ].join(" · ")}
        </p>
        {!services && !failed && <LoadingState className="min-h-48">Henter linjene …</LoadingState>}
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
      </HoverScroll>
    </section>
  );
}
