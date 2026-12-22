/**
 * Entur's live data, read straight from the browser: departures from a
 * station (Journey Planner) here, where vehicles are now (Vehicle
 * Positions) in entur-vehicles.ts. Both are open APIs that ask each client
 * to name itself.
 */
import type { TransitMode } from "./transit";

export const clientName = "planfri-web";
export const journeyPlanner = "https://api.entur.io/journey-planner/v3/graphql";

/** Asks one of Entur's GraphQL APIs, named as `client`. */
export async function graphql<T>(
  url: string,
  query: string,
  variables: Record<string, unknown>,
  signal?: AbortSignal,
  client = clientName,
): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "ET-Client-Name": client },
    body: JSON.stringify({ query, variables }),
    signal,
  });
  if (!response.ok) throw new Error(`Entur ${response.status}`);
  const body = (await response.json()) as { data?: T; errors?: { message: string }[] };
  if (!body.data) throw new Error(body.errors?.[0]?.message ?? "Entur svarte ikke");
  return body.data;
}

/** Entur's modes, as the layer names them; buses and the rest as they are. */
export type DepartureMode = TransitMode | "bus" | "coach" | "air" | "other";
const departureModes: Record<string, DepartureMode> = {
  rail: "rail",
  metro: "metro",
  tram: "tram",
  water: "ferry",
  funicular: "cable",
  cableway: "cable",
  bus: "bus",
  coach: "coach",
  air: "air",
};

export type Departure = {
  /** Unique within one board. */
  key: string;
  line: {
    id: string;
    code: string;
    mode: DepartureMode;
    /** Entur's colour for it, `#rrggbb`, if any. */
    color: string | null;
  };
  destination: string;
  /** Platform, track or gate, if the stop names one. */
  platform: string | null;
  aimed: Date;
  expected: Date;
  /** Times are live from the vehicle, not only the timetable. */
  realtime: boolean;
  cancelled: boolean;
  /** The trip it's a call of, to read the whole of. */
  trip: TripRef;
};

/** A call of a trip: the trip, its operating day, and the call's place among its stops. */
export type TripRef = { id: string; date: string; position: number };

export type DepartureBoard = {
  id: string;
  name: string;
  departures: Departure[];
};

const departuresQuery = `query ($id: String!) {
  stopPlace(id: $id) {
    id
    name
    estimatedCalls(
      numberOfDepartures: 24
      timeRange: 21600
      numberOfDeparturesPerLineAndDestinationDisplay: 4
      includeCancelledTrips: true
      arrivalDeparture: departures
    ) {
      realtime
      cancellation
      date
      stopPositionInPattern
      aimedDepartureTime
      expectedDepartureTime
      destinationDisplay { frontText }
      quay { publicCode }
      serviceJourney {
        id
        line { id publicCode transportMode presentation { colour } }
      }
    }
  }
}`;

type RawCall = {
  realtime: boolean;
  cancellation: boolean;
  date: string;
  stopPositionInPattern: number;
  aimedDepartureTime: string;
  expectedDepartureTime: string;
  destinationDisplay: { frontText: string | null } | null;
  quay: { publicCode: string | null } | null;
  serviceJourney: {
    id: string;
    line: {
      id: string;
      publicCode: string | null;
      transportMode: string | null;
      presentation: { colour: string | null } | null;
    };
  };
};

/** The next departures from a stop place, all of its platforms and modes. */
export async function readDepartures(id: string, signal?: AbortSignal): Promise<DepartureBoard> {
  const data = await graphql<{
    stopPlace: { id: string; name: string; estimatedCalls: RawCall[] } | null;
  }>(journeyPlanner, departuresQuery, { id }, signal);
  if (!data.stopPlace) throw new Error("Fant ikke stoppestedet");
  return {
    id: data.stopPlace.id,
    name: data.stopPlace.name,
    departures: data.stopPlace.estimatedCalls.map(departureOf),
  };
}

function lineOf(line: RawCall["serviceJourney"]["line"]): Departure["line"] {
  const color = line.presentation?.colour?.match(/^[0-9a-f]{6}$/i)?.[0];
  return {
    id: line.id,
    code: line.publicCode?.trim() ?? "",
    mode: departureModes[line.transportMode ?? ""] ?? "other",
    color: color ? `#${color.toLowerCase()}` : null,
  };
}

function departureOf(call: RawCall): Departure {
  return {
    key: `${call.serviceJourney.id}@${call.aimedDepartureTime}`,
    line: lineOf(call.serviceJourney.line),
    destination: call.destinationDisplay?.frontText?.trim() ?? "",
    platform: call.quay?.publicCode?.trim() || null,
    aimed: new Date(call.aimedDepartureTime),
    expected: new Date(call.expectedDepartureTime),
    realtime: call.realtime,
    cancelled: call.cancellation,
    trip: { id: call.serviceJourney.id, date: call.date, position: call.stopPositionInPattern },
  };
}

/** A stop on a trip, with its times there. */
export type TripStop = {
  /** The stop place. */
  id: string;
  name: string;
  platform: string | null;
  aimedArrival: Date;
  expectedArrival: Date;
  aimedDeparture: Date;
  expectedDeparture: Date;
  /** The vehicle has left it (arrived, at the last). */
  passed: boolean;
  cancelled: boolean;
  /** Only setting down, or only taking on. */
  boarding: boolean;
  alighting: boolean;
  /** Stops only when asked. */
  request: boolean;
};

export type Trip = {
  id: string;
  line: Departure["line"] & { name: string };
  operator: string | null;
  destination: string;
  realtime: boolean;
  stops: TripStop[];
  /** Deviations Entur reports for it, in Norwegian where it has them. */
  notices: string[];
};

const tripQuery = `query ($id: String!, $date: Date!) {
  serviceJourney(id: $id) {
    id
    line { id name publicCode transportMode presentation { colour } operator { name } }
    operator { name }
    estimatedCalls(date: $date) {
      realtime
      cancellation
      forBoarding
      forAlighting
      requestStop
      aimedArrivalTime
      expectedArrivalTime
      actualArrivalTime
      aimedDepartureTime
      expectedDepartureTime
      actualDepartureTime
      destinationDisplay { frontText }
      quay { publicCode stopPlace { id name } }
      situations { summary { value language } description { value language } }
    }
  }
}`;

type Text = { value: string; language: string | null }[];
type RawTripCall = {
  realtime: boolean;
  cancellation: boolean;
  forBoarding: boolean;
  forAlighting: boolean;
  requestStop: boolean;
  aimedArrivalTime: string;
  expectedArrivalTime: string;
  actualArrivalTime: string | null;
  aimedDepartureTime: string;
  expectedDepartureTime: string;
  actualDepartureTime: string | null;
  destinationDisplay: { frontText: string | null } | null;
  quay: { publicCode: string | null; stopPlace: { id: string; name: string } | null } | null;
  situations: { summary: Text; description: Text }[];
};

/** The text in Norwegian if there is one, else the first. */
function norwegian(text: Text) {
  const pick = text.find((t) => /^(no|nb|nob|nn)$/i.test(t.language ?? "")) ?? text[0];
  return pick?.value.trim() ?? "";
}

/** A whole trip, every stop with its times, live where the vehicle reports. */
export async function readTrip(ref: TripRef, signal?: AbortSignal): Promise<Trip> {
  const data = await graphql<{
    serviceJourney: {
      id: string;
      line: RawCall["serviceJourney"]["line"] & { name: string | null; operator: { name: string } | null };
      operator: { name: string } | null;
      estimatedCalls: RawTripCall[];
    } | null;
  }>(journeyPlanner, tripQuery, { id: ref.id, date: ref.date }, signal);
  const journey = data.serviceJourney;
  if (!journey?.estimatedCalls.length) throw new Error("Fant ikke turen");
  const calls = journey.estimatedCalls;
  const notices = new Set<string>();
  for (const call of calls.slice(ref.position))
    for (const situation of call.situations) {
      const text = norwegian(situation.summary) || norwegian(situation.description);
      if (text) notices.add(text);
    }
  // A stop left behind: one the vehicle has left, or any before it.
  const lastLeft = calls.findLastIndex((call) => call.actualDepartureTime || call.actualArrivalTime);
  return {
    id: journey.id,
    line: { ...lineOf(journey.line), name: journey.line.name?.trim() ?? "" },
    operator: journey.operator?.name ?? journey.line.operator?.name ?? null,
    destination: calls[ref.position]?.destinationDisplay?.frontText?.trim() ?? "",
    realtime: calls.some((call) => call.realtime),
    stops: calls.map((call, index) => ({
      id: call.quay?.stopPlace?.id ?? "",
      name: call.quay?.stopPlace?.name ?? "",
      platform: call.quay?.publicCode?.trim() || null,
      aimedArrival: new Date(call.aimedArrivalTime),
      expectedArrival: new Date(call.actualArrivalTime ?? call.expectedArrivalTime),
      aimedDeparture: new Date(call.aimedDepartureTime),
      expectedDeparture: new Date(call.actualDepartureTime ?? call.expectedDepartureTime),
      passed: index < lastLeft || (index === lastLeft && Boolean(call.actualDepartureTime || index === calls.length - 1)),
      cancelled: call.cancellation,
      boarding: call.forBoarding,
      alighting: call.forAlighting,
      request: call.requestStop,
    })),
    notices: [...notices],
  };
}

const lineDeparturesQuery = `query ($id: String!, $lines: [ID]) {
  stopPlace(id: $id) {
    estimatedCalls(
      numberOfDepartures: 30
      timeRange: 21600
      includeCancelledTrips: true
      arrivalDeparture: departures
      whiteListed: { lines: $lines }
    ) {
      realtime
      cancellation
      date
      stopPositionInPattern
      aimedDepartureTime
      expectedDepartureTime
      destinationDisplay { frontText }
      quay { publicCode }
      serviceJourney {
        id
        journeyPattern { quays { stopPlace { id } } }
        line { id publicCode transportMode presentation { colour } }
      }
    }
  }
}`;

/**
 * A line's next departures from a stop place going the same way as a
 * trip from there, the way told by the stop each calls at next: trips
 * turning short count, trips going back don't.
 */
export async function readLineDepartures(
  stopPlace: string,
  line: string,
  next: string | null,
  signal?: AbortSignal,
): Promise<Departure[]> {
  const data = await graphql<{
    stopPlace: {
      estimatedCalls: (RawCall & {
        serviceJourney: { journeyPattern: { quays: { stopPlace: { id: string } | null }[] } | null };
      })[];
    } | null;
  }>(journeyPlanner, lineDeparturesQuery, { id: stopPlace, lines: [line] }, signal);
  return (data.stopPlace?.estimatedCalls ?? [])
    .filter((call) => {
      if (!next) return true;
      const quays = call.serviceJourney.journeyPattern?.quays;
      const after = quays?.[call.stopPositionInPattern + 1]?.stopPlace?.id;
      return !quays || after === next;
    })
    .map(departureOf);
}

/** One line's service in one direction from a station, on a typical day. */
export type LineService = {
  key: string;
  line: Departure["line"];
  /** Where most of its departures go. */
  destination: string;
  /** Other ends some go to, shorter or further, most first. */
  also: string[];
  /** Departures in the window. */
  count: number;
  /** Minutes from the first to the last. */
  span: number;
};
export type LineServices = {
  /** The day read, YYYY-MM-DD, and the window's hours. */
  day: string;
  from: number;
  to: number;
  services: LineService[];
};

/** Days most lines run a holiday timetable, as MM-DD. */
const holidays = new Set(["01-01", "05-01", "05-17", "12-24", "12-25", "12-26", "12-27", "12-28", "12-29", "12-30", "12-31"]);
/** Easter Sunday's day of a year, in ms (the anonymous Gregorian computus). */
function easter(year: number) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const e = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - d - (c % 4)) % 7;
  const f = d + e - 7 * Math.floor((a + 11 * d + 22 * e) / 451) + 114;
  return Date.UTC(year, Math.floor(f / 31) - 1, (f % 31) + 1);
}
/** Weekdays off that move with Easter: Maundy Thursday, Good Friday, Easter Monday, Ascension Day, Whit Monday. */
const afterEaster = new Set([-3, -2, 1, 39, 50]);
const isHoliday = (day: string) =>
  holidays.has(day.slice(5)) ||
  afterEaster.has(Math.round((Date.parse(day) - easter(Number(day.slice(0, 4)))) / 86_400_000));
/** Oslo's offset from UTC on a day, such as +01:00. */
function osloOffset(day: string) {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Oslo", timeZoneName: "longOffset" })
    .formatToParts(new Date(`${day}T12:00:00Z`))
    .find((part) => part.type === "timeZoneName")?.value;
  return name?.replace("GMT", "") || "+01:00";
}
/**
 * Today if it's an ordinary weekday in Oslo and not yet `until` o'clock,
 * else the next ordinary weekday.
 */
export function ordinaryWeekday(now = new Date(), until = 24) {
  const day = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Oslo" }).format(now)}T12:00:00Z`);
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Oslo", hour: "numeric", hourCycle: "h23" }).format(now),
  );
  if (hour >= until) day.setUTCDate(day.getUTCDate() + 1);
  for (;;) {
    const iso = day.toISOString().slice(0, 10);
    const weekday = day.getUTCDay();
    if (weekday >= 1 && weekday <= 5 && !isHoliday(iso)) return iso;
    day.setUTCDate(day.getUTCDate() + 1);
  }
}

/**
 * The window's departures, with only the given lines if any: then every
 * call, the trains only setting down too (on their way into Oslo S,
 * Trondheim's), as a stretch counts the trains running it.
 */
const windowQuery = (filtered: boolean) => `query ($id: String!, $start: DateTime!, $range: Int!${filtered ? ", $lines: [ID]" : ""}) {
  stopPlace(id: $id) {
    estimatedCalls(
      startTime: $start
      timeRange: $range
      numberOfDepartures: 2000
      numberOfDeparturesPerLineAndDestinationDisplay: 300
      arrivalDeparture: ${filtered ? "both\n      whiteListed: { lines: $lines }" : "departures"}
    ) {
      aimedDepartureTime
      destinationDisplay { frontText }
      quay { stopPlace { id } }
      serviceJourney {
        id
        journeyPattern { id }
        line { id publicCode transportMode presentation { colour } }
      }
    }
  }
}`;
type WindowCall = {
  aimedDepartureTime: string;
  destinationDisplay: { frontText: string | null } | null;
  quay: { stopPlace: { id: string } | null } | null;
  serviceJourney: {
    id: string;
    journeyPattern: { id: string } | null;
    line: RawCall["serviceJourney"]["line"];
  };
};
/** A departure in the window: its line, where it says it goes, when, and the stop it calls at next. */
type WindowDeparture = {
  line: Departure["line"];
  destination: string;
  time: number;
  /** The stop place it leaves from, and the one it calls at next, if any. */
  here: string | null;
  next: string | null;
  /** A trip of its pattern, and the stops that calls at. */
  trip: string;
  calls: string[];
};
type Window = { day: string; from: number; to: number };

/**
 * The departures from a stop place on an ordinary weekday between `from`
 * and `to` o'clock, each with its next stop. Two reads: the day's
 * departures, then the stops of one trip of each pattern among them.
 */
async function readWindow(
  id: string,
  { from, to }: { from: number; to: number },
  signal?: AbortSignal,
  lines?: string[],
): Promise<Window & { departures: WindowDeparture[] }> {
  // Today's window if it's still ahead, so live changes show; else the
  // next weekday's.
  const day = ordinaryWeekday(new Date(), to);
  const start = `${day}T${String(from).padStart(2, "0")}:00:00${osloOffset(day)}`;
  const data = await graphql<{ stopPlace: { estimatedCalls: WindowCall[] } | null }>(
    journeyPlanner,
    windowQuery(Boolean(lines)),
    { id, start, range: (to - from) * 3600, ...(lines ? { lines } : {}) },
    signal,
  );
  const calls = data.stopPlace?.estimatedCalls ?? [];
  // One trip for each pattern, to read its stops.
  const trips = new Map<string, string>();
  for (const call of calls) {
    const pattern = call.serviceJourney.journeyPattern?.id;
    if (pattern && !trips.has(pattern)) trips.set(pattern, call.serviceJourney.id);
  }
  const stopsOf = new Map<string, string[]>();
  const patterns = [...trips];
  for (let i = 0; i < patterns.length; i += 120) {
    const batch = patterns.slice(i, i + 120);
    const query = `{ ${batch
      .map(([, trip], k) => `t${k}: serviceJourney(id: ${JSON.stringify(trip)}) { quays { stopPlace { id } } }`)
      .join(" ")} }`;
    const result = await graphql<Record<string, { quays: { stopPlace: { id: string } | null }[] } | null>>(
      journeyPlanner,
      query,
      {},
      signal,
    );
    batch.forEach(([pattern], k) =>
      stopsOf.set(pattern, result[`t${k}`]?.quays.map((quay) => quay.stopPlace?.id ?? "") ?? []),
    );
  }
  const departures = calls.map((call): WindowDeparture => {
    const line = call.serviceJourney.line;
    const here = call.quay?.stopPlace?.id ?? null;
    const stops = stopsOf.get(call.serviceJourney.journeyPattern?.id ?? "") ?? [];
    const at = here ? stops.indexOf(here) : -1;
    const color = line.presentation?.colour?.match(/^[0-9a-f]{6}$/i)?.[0];
    return {
      line: {
        id: line.id,
        code: line.publicCode?.trim() ?? "",
        mode: departureModes[line.transportMode ?? ""] ?? "other",
        color: color ? `#${color.toLowerCase()}` : null,
      },
      destination: call.destinationDisplay?.frontText?.trim() ?? "",
      time: new Date(call.aimedDepartureTime).getTime(),
      here,
      next: at >= 0 && at + 1 < stops.length ? stops[at + 1] : null,
      trip: trips.get(call.serviceJourney.journeyPattern?.id ?? "") ?? call.serviceJourney.id,
      calls: stops,
    };
  });
  return { day, from, to, departures };
}

/** Departures grouped by `key` (none: left out), one service each. */
function servicesOf(departures: WindowDeparture[], key: (departure: WindowDeparture) => string | null) {
  const groups = new Map<string, { line: Departure["line"]; ends: Map<string, number>; times: number[] }>();
  for (const departure of departures) {
    const id = key(departure);
    if (id === null) continue;
    let group = groups.get(id);
    if (!group) groups.set(id, (group = { line: departure.line, ends: new Map(), times: [] }));
    group.ends.set(departure.destination, (group.ends.get(departure.destination) ?? 0) + 1);
    group.times.push(departure.time);
  }
  return [...groups].map(([id, group]): LineService => {
    const ends = [...group.ends].sort((a, b) => b[1] - a[1]).map(([name]) => name);
    return {
      key: id,
      line: group.line,
      destination: ends[0] ?? "",
      also: ends.slice(1),
      count: group.times.length,
      span: (Math.max(...group.times) - Math.min(...group.times)) / 60_000,
    };
  });
}

/**
 * The lines leaving a station on an ordinary weekday between `from` and
 * `to` o'clock, by direction: each departure's next stop says which way it
 * goes, so trains turning short (L2 to Skøyen) count with the rest going
 * that way.
 */
export async function readLineServices(
  id: string,
  signal?: AbortSignal,
  { from = 7, to = 19 } = {},
): Promise<LineServices> {
  const { departures, ...window } = await readWindow(id, { from, to }, signal);
  // The next stop names the direction; without one, the destination does.
  return { ...window, services: servicesOf(departures, (d) => `${d.line.id}>${d.next ?? d.destination}`) };
}

/** A line on an ordinary weekday: how often it runs each way, and the minutes to each of its stops, those a trip was found to call at. */
export type LineDay = LineServices & { minutes: (number | null)[] };

/**
 * A line between `from` and `to` o'clock on an ordinary weekday, read at one
 * of its stations: how often it leaves, by direction, and how long the way
 * takes, stop by stop, as the trip calling at the most of `stops` runs it:
 * counted from the first of them, whichever way that trip goes. A place
 * passed twice (line 5, round the ring) has both its times.
 */
export async function readLineDay(
  line: string,
  station: string,
  stops: string[],
  signal?: AbortSignal,
  { from = 7, to = 19 } = {},
): Promise<LineDay> {
  const { departures: all, ...window } = await readWindow(station, { from, to }, signal, [line]);
  const departures = all.filter((d) => d.line.id === line);
  const services = servicesOf(departures, (d) => (d.next ? `${line}>${d.next}` : null));
  // A trip of each pattern was read for its stops: one of the fullest, for its times.
  const best = departures.reduce<WindowDeparture | null>((fullest, d) => (d.calls.length > (fullest?.calls.length ?? 0) ? d : fullest), null);
  const minutes: (number | null)[] = stops.map(() => null);
  if (best) {
    type Time = { time: string; dayOffset: number } | null;
    const data = await graphql<{ serviceJourney: { passingTimes: { departure: Time; arrival: Time; quay: { stopPlace: { id: string; parent: { id: string } | null } | null } | null }[] } | null }>(
      journeyPlanner,
      `query ($id: String!) { serviceJourney(id: $id) { passingTimes {
        departure { time dayOffset } arrival { time dayOffset } quay { stopPlace { id parent { id } } }
      } } }`,
      { id: best.trip },
      signal,
    );
    const passed = (data.serviceJourney?.passingTimes ?? []).flatMap(({ departure, arrival, quay }) => {
      const time = departure ?? arrival;
      if (!time || !quay?.stopPlace) return [];
      const [hours, mins] = time.time.split(":").map(Number);
      return { at: time.dayOffset * 1440 + hours * 60 + mins, ids: [quay.stopPlace.id, quay.stopPlace.parent?.id] };
    });
    // The other way, if that's how it goes.
    const last = stops[stops.length - 1];
    const starts = passed.findIndex(({ ids }) => ids.includes(stops[0]));
    const ends = passed.findLastIndex(({ ids }) => ids.includes(last));
    if (starts > ends || (starts < 0 && ends < passed.length / 2)) passed.reverse();
    let start: number | null = null;
    let next = 0;
    stops.forEach((stop, k) => {
      const found = passed.findIndex(({ ids }, i) => i >= next && ids.includes(stop));
      if (found < 0) return;
      start ??= passed[found].at;
      minutes[k] = Math.abs(passed[found].at - start);
      next = found + 1;
    });
  }
  return { ...window, services, minutes };
}

/**
 * A line on a stretch between two stations, x and y: the hops it runs it
 * on, each from a stop on x's side to one on y's (more than one where it
 * stops in between on some trips, or passes stations by on others).
 */
export type SectionLine = { id: string; hops: [string, string][] };
/** How often each line runs a stretch, each way: towards y, and back towards x. */
export type SectionServices = Window & { towards: LineService[]; back: LineService[] };

/**
 * How often each line runs a stretch between two stations on an ordinary
 * weekday between `from` and `to` o'clock, each way: its calls at the
 * stop at one end of a hop with the other end next, trains only setting
 * down there too. One read of each stop, for its lines only.
 */
export async function readSectionServices(
  lines: SectionLine[],
  signal?: AbortSignal,
  { from = 7, to = 19 } = {},
): Promise<SectionServices> {
  const at = new Map<string, Set<string>>();
  for (const line of lines)
    for (const hop of line.hops)
      for (const stop of hop) at.set(stop, (at.get(stop) ?? new Set()).add(line.id));
  const reads = await Promise.all(
    [...at].map(([stop, ids]) => readWindow(stop, { from, to }, signal, [...ids])),
  );
  const hops = new Map(lines.map((line) => [line.id, line.hops]));
  const departures = reads.flatMap((read) => read.departures);
  const way = (d: WindowDeparture) =>
    hops.get(d.line.id)?.some(([a, b]) => a === d.here && b === d.next)
      ? "towards"
      : hops.get(d.line.id)?.some(([a, b]) => b === d.here && a === d.next)
        ? "back"
        : null;
  return {
    day: reads[0]?.day ?? ordinaryWeekday(new Date(), to),
    from,
    to,
    towards: servicesOf(departures, (d) => (way(d) === "towards" ? d.line.id : null)),
    back: servicesOf(departures, (d) => (way(d) === "back" ? d.line.id : null)),
  };
}

// Headways as timetables keep them, to round to.
const headways = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 30, 45, 60, 90, 120];
/**
 * How often a line leaves: "hvert 15. min", "hver time", or a count when
 * it runs only now and then, or only part of the day (rush hours).
 */
export function frequency({ count, span }: Pick<LineService, "count" | "span">, window: number) {
  if (count <= 2) return count === 1 ? "1 avgang" : "2 avganger";
  if (span < window * 0.55) return `${count} avganger`;
  const every = span / (count - 1);
  if (every > 150) return `${count} avganger`;
  const nearest = headways.reduce((best, minutes) =>
    Math.abs(Math.log(minutes / every)) < Math.abs(Math.log(best / every)) ? minutes : best,
  );
  if (nearest === 1) return "hvert minutt";
  if (nearest < 60) return `hvert ${nearest}. min`;
  if (nearest === 60) return "hver time";
  if (nearest === 90) return "hvert 90. min";
  return "annenhver time";
}
