/**
 * Entur's live data, read straight from the browser: departures from a
 * station (Journey Planner) and where vehicles are now (Vehicle
 * Positions). Both are open APIs that ask each client to name itself.
 */
import type { TransitMode } from "./transit";

const clientName = "planfri-web";
const journeyPlanner = "https://api.entur.io/journey-planner/v3/graphql";
const vehiclePositions = "https://api.entur.io/realtime/v2/vehicles/graphql";

async function graphql<T>(
  url: string,
  query: string,
  variables: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "ET-Client-Name": clientName },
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
};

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
    departures: data.stopPlace.estimatedCalls.map((call) => {
      const line = call.serviceJourney.line;
      const color = line.presentation?.colour?.match(/^[0-9a-f]{6}$/i)?.[0];
      return {
        key: `${call.serviceJourney.id}@${call.aimedDepartureTime}`,
        line: {
          id: line.id,
          code: line.publicCode?.trim() ?? "",
          mode: departureModes[line.transportMode ?? ""] ?? "other",
          color: color ? `#${color.toLowerCase()}` : null,
        },
        destination: call.destinationDisplay?.frontText?.trim() ?? "",
        platform: call.quay?.publicCode?.trim() || null,
        aimed: new Date(call.aimedDepartureTime),
        expected: new Date(call.expectedDepartureTime),
        realtime: call.realtime,
        cancelled: call.cancellation,
      };
    }),
  };
}

export type Vehicle = {
  id: string;
  /** Entur's line id, as the layer's lines name them. */
  line: string;
  code: string;
  mode: TransitMode;
  lat: number;
  lon: number;
  /** Degrees clockwise from north, if known. */
  bearing: number | null;
  updated: Date;
  /** Seconds behind the timetable. */
  delay: number;
  destination: string;
  origin: string;
  /** How full it is, in words, if the operator says. */
  occupancy: string | null;
};

const occupancies: Record<string, string> = {
  EMPTY: "God plass",
  MANY_SEATS_AVAILABLE: "God plass",
  FEW_SEATS_AVAILABLE: "Få ledige seter",
  STANDING_ROOM_ONLY: "Bare ståplasser",
  CRUSHED_STANDING_ROOM_ONLY: "Fullt",
  FULL: "Fullt",
  NOT_ACCEPTING_PASSENGERS: "Tar ikke med flere",
};

const vehicleModes: Record<string, TransitMode> = {
  RAIL: "rail",
  METRO: "metro",
  TRAM: "tram",
  FERRY: "ferry",
  CABLEWAY: "cable",
  FUNICULAR: "cable",
};

const vehiclesQuery = `query ($box: BoundingBox!) {
  vehicles(boundingBox: $box) {
    vehicleId
    mode
    line { lineRef publicCode }
    location { latitude longitude }
    bearing
    lastUpdated
    delay
    destinationName
    originName
    occupancyStatus
  }
}`;

type RawVehicle = {
  vehicleId: string;
  mode: string | null;
  line: { lineRef: string | null; publicCode: string | null } | null;
  location: { latitude: number; longitude: number } | null;
  bearing: number | null;
  lastUpdated: string;
  delay: number | null;
  destinationName: string | null;
  originName: string | null;
  occupancyStatus: string | null;
};

/** Trains, trams, boats and cable cars inside the box, reported in the last minutes. */
export async function readVehicles(
  box: { south: number; west: number; north: number; east: number },
  signal?: AbortSignal,
): Promise<Vehicle[]> {
  const data = await graphql<{ vehicles: RawVehicle[] | null }>(
    vehiclePositions,
    vehiclesQuery,
    {
      box: { minLat: box.south, minLon: box.west, maxLat: box.north, maxLon: box.east },
    },
    signal,
  );
  const stale = Date.now() - 5 * 60_000;
  return (data.vehicles ?? []).flatMap((raw): Vehicle[] => {
    const mode = vehicleModes[raw.mode ?? ""];
    const updated = new Date(raw.lastUpdated);
    if (!mode || !raw.location || !raw.line?.lineRef || updated.getTime() < stale) return [];
    return [
      {
        id: raw.vehicleId,
        line: raw.line.lineRef,
        code: raw.line.publicCode?.trim() ?? "",
        mode,
        lat: raw.location.latitude,
        lon: raw.location.longitude,
        bearing: typeof raw.bearing === "number" ? raw.bearing : null,
        updated,
        delay: raw.delay ?? 0,
        destination: raw.destinationName?.trim() ?? "",
        origin: raw.originName?.trim() ?? "",
        occupancy: occupancies[raw.occupancyStatus ?? ""] ?? null,
      },
    ];
  });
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
    if (weekday >= 1 && weekday <= 5 && !holidays.has(iso.slice(5))) return iso;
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
