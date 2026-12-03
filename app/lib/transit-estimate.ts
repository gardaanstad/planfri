/**
 * Where vehicles that don't report their position are, worked out from
 * their trips' live timetables. Ruter's buses, trams, metros and boats send
 * Entur no positions, only when each trip left the stops behind it and
 * when it's expected at those ahead (SIRI ET): a trip between two stops is
 * placed along its route's path, as far as the time since it left the one
 * is of the time to the next. The server reads the timetables and paths
 * (server/estimated-vehicles.ts); this file holds the reading and placing,
 * which specs try without it.
 */

/**
 * Where the operators placed by their timetables run (Ruter: Oslo and
 * Akershus, with some to spare): an area outside it isn't asked about.
 */
export const estimatedRegion = { south: 59.45, west: 10.1, north: 60.5, east: 11.9 };

/** Whether an area reaches into `estimatedRegion`. */
export function inEstimatedRegion(area: { south: number; west: number; north: number; east: number }) {
  const region = estimatedRegion;
  return area.south < region.north && area.north > region.south && area.west < region.east && area.east > region.west;
}

export type EstimatedCall = {
  quay: string;
  /** Its place among its pattern's stops, from 1. */
  order: number;
  name: string;
  /** What the vehicle shows as it leaves here, if Entur says. */
  destination: string;
  /** When it comes and leaves, as it did or is expected to, in milliseconds since 1970. */
  arrive: number | null;
  depart: number | null;
  /** Seconds behind the timetable here. */
  delay: number;
  cancelled: boolean;
};

export type EstimatedJourney = {
  /** Entur's id for the trip: RUT:ServiceJourney:…. */
  trip: string;
  line: string;
  /** The operator's id for the vehicle running it, if known. */
  vehicle: string | null;
  cancelled: boolean;
  /** Its stops in order, those behind it and those ahead. */
  calls: EstimatedCall[];
};

const tags = Object.fromEntries(
  [
    "LineRef",
    "DatedVehicleJourneyRef",
    "VehicleRef",
    "Cancellation",
    "StopPointRef",
    "Order",
    "StopPointName",
    "DestinationDisplay",
    "AimedArrivalTime",
    "ExpectedArrivalTime",
    "ActualArrivalTime",
    "AimedDepartureTime",
    "ExpectedDepartureTime",
    "ActualDepartureTime",
  ].map((name) => [name, new RegExp(`<${name}>([^<]*)</${name}>`)]),
);
const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const text = (xml: string, name: string) =>
  xml.match(tags[name])?.[1].replace(/&(amp|lt|gt|quot|apos);/g, (_, entity: string) => entities[entity]) ?? null;
const time = (value: string | null) => {
  const ms = value ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? ms : null;
};

/** The trips in a SIRI ET delivery, as Entur's REST feed serves it. */
export function parseEstimatedTimetable(xml: string): EstimatedJourney[] {
  const journeys: EstimatedJourney[] = [];
  for (const part of xml.split("<EstimatedVehicleJourney>").slice(1)) {
    const body = part.slice(0, part.indexOf("</EstimatedVehicleJourney>"));
    const callsAt = body.search(/<(Recorded|Estimated)Calls>/);
    const head = callsAt < 0 ? body : body.slice(0, callsAt);
    const trip = text(head, "DatedVehicleJourneyRef");
    const line = text(head, "LineRef");
    if (!trip || !line) continue;
    const calls: EstimatedCall[] = [];
    for (const [, , call] of body.matchAll(/<(Recorded|Estimated)Call>([\s\S]*?)<\/\1Call>/g)) {
      const quay = text(call, "StopPointRef");
      const order = Number(text(call, "Order"));
      if (!quay || !order) continue;
      const aimedArrive = time(text(call, "AimedArrivalTime"));
      const aimedDepart = time(text(call, "AimedDepartureTime"));
      const arrive = time(text(call, "ActualArrivalTime") ?? text(call, "ExpectedArrivalTime")) ?? aimedArrive;
      const depart = time(text(call, "ActualDepartureTime") ?? text(call, "ExpectedDepartureTime")) ?? aimedDepart;
      const late =
        depart !== null && aimedDepart !== null
          ? depart - aimedDepart
          : arrive !== null && aimedArrive !== null
            ? arrive - aimedArrive
            : 0;
      calls.push({
        quay,
        order,
        name: text(call, "StopPointName")?.trim() ?? "",
        destination: text(call, "DestinationDisplay")?.trim() ?? "",
        arrive,
        depart,
        delay: Math.round(late / 1000),
        cancelled: text(call, "Cancellation") === "true",
      });
    }
    calls.sort((a, b) => a.order - b.order);
    journeys.push({
      trip,
      line,
      vehicle: text(head, "VehicleRef"),
      cancelled: text(head, "Cancellation") === "true",
      calls,
    });
  }
  return journeys;
}

/** When a trip ends, or null if it has no times. */
export function journeyEnd(journey: EstimatedJourney) {
  for (let i = journey.calls.length - 1; i >= 0; i--) {
    const call = journey.calls[i];
    const at = call.arrive ?? call.depart;
    if (at !== null) return at;
  }
  return null;
}

/** When a trip leaves its first stop, or null if it has no times. */
export function journeyStart(journey: EstimatedJourney) {
  for (const call of journey.calls) {
    const at = call.depart ?? call.arrive;
    if (at !== null) return at;
  }
  return null;
}

/**
 * The earliest and latest of a trip's times, or null if it has none: it's
 * placed (placeJourney) only between them.
 */
export function journeySpan(journey: EstimatedJourney): [start: number, end: number] | null {
  let start = Infinity;
  let end = -Infinity;
  for (const call of journey.calls)
    for (const at of [call.arrive, call.depart])
      if (at !== null) {
        if (at < start) start = at;
        if (at > end) end = at;
      }
  return start <= end ? [start, end] : null;
}

/** A pattern's path and its stops along it, in metres from its start. */
export type PatternShape = {
  quays: { id: string; lat: number; lon: number; at: number }[];
  points: [lat: number, lon: number][];
  along: number[];
};

/** Google's encoded polyline, as Entur gives paths, to latitudes and longitudes. */
export function decodePolyline(encoded: string): [number, number][] {
  const points: [number, number][] = [];
  let lat = 0;
  let lon = 0;
  let i = 0;
  const next = () => {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(i++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && i < encoded.length);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < encoded.length) {
    lat += next();
    lon += next();
    points.push([lat / 1e5, lon / 1e5]);
  }
  return points;
}

const metresPerDegree = 111_320;

/**
 * A pattern's shape from its path and stops: each stop is measured along
 * the path where it comes nearest after the one before, so a route that
 * passes a place twice takes the pass that comes first. Without a path,
 * or with one too short to hold its stops, straight lines join the stops.
 */
export function shapeOf(
  path: [number, number][] | null,
  quays: { id: string; latitude: number; longitude: number }[],
): PatternShape {
  const straight = quays.map((quay) => [quay.latitude, quay.longitude] as [number, number]);
  const points = path && path.length >= 2 ? path : straight;
  const k = Math.cos(((points[0]?.[0] ?? 60) * Math.PI) / 180);
  const n = points.length;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    xs[i] = points[i][1] * metresPerDegree * k;
    ys[i] = points[i][0] * metresPerDegree;
  }
  const along = [0];
  for (let i = 1; i < n; i++) along.push(along[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]));
  // For each segment from where the last stop was found: how far off the
  // stop its nearest point is, and how far along. Reused stop to stop.
  const offs = new Float64Array(n);
  const ats = new Float64Array(n);
  let from = 0;
  const measured = quays.map((quay) => {
    const x = quay.longitude * metresPerDegree * k;
    const y = quay.latitude * metresPerDegree;
    if (n < 2 || from >= n - 1) return { id: quay.id, lat: quay.latitude, lon: quay.longitude, at: 0 };
    let least = Infinity;
    for (let i = from; i < n - 1; i++) {
      const ax = xs[i];
      const ay = ys[i];
      const dx = xs[i + 1] - ax;
      const dy = ys[i + 1] - ay;
      const length = dx * dx + dy * dy;
      const t = length ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
      offs[i] = Math.hypot(ax + dx * t - x, ay + dy * t - y);
      ats[i] = along[i] + Math.sqrt(length) * t;
      if (offs[i] < least) least = offs[i];
    }
    // The first pass about as near as the nearest.
    const near = Math.max(least * 1.5, least + 20);
    let pick = from;
    while (offs[pick] > near) pick++;
    from = pick;
    return { id: quay.id, lat: quay.latitude, lon: quay.longitude, at: ats[pick] };
  });
  return { quays: measured, points, along };
}

export type Placed = { lat: number; lon: number; bearing: number };

/** The point `at` metres along a shape's path, and which way the path heads there. */
function pointAlong(shape: PatternShape, at: number): Placed {
  const { points, along } = shape;
  let low = 0;
  let high = along.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (along[mid] <= at) low = mid;
    else high = mid;
  }
  const span = along[high] - along[low];
  const t = span > 0 ? Math.max(0, Math.min(1, (at - along[low]) / span)) : 0;
  const [aLat, aLon] = points[low];
  const [bLat, bLon] = points[high] ?? points[low];
  return {
    lat: aLat + (bLat - aLat) * t,
    lon: aLon + (bLon - aLon) * t,
    bearing: bearingOf(aLat, aLon, bLat, bLon),
  };
}

function bearingOf(aLat: number, aLon: number, bLat: number, bLon: number) {
  const east = (bLon - aLon) * Math.cos((aLat * Math.PI) / 180);
  const north = bLat - aLat;
  return ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360;
}

/** Where a trip is at a time: a fraction `f` of the way from stop `a` to stop `b` of its pattern. */
function between(shape: PatternShape, a: number, b: number, f: number): Placed {
  const from = shape.quays[a];
  const to = shape.quays[b];
  // Measured backwards, the path can't be trusted here: straight across.
  if (to.at < from.at || (a !== b && to.at === from.at)) {
    if (a === b) return { lat: from.lat, lon: from.lon, bearing: 0 };
    return {
      lat: from.lat + (to.lat - from.lat) * f,
      lon: from.lon + (to.lon - from.lon) * f,
      bearing: bearingOf(from.lat, from.lon, to.lat, to.lon),
    };
  }
  return pointAlong(shape, from.at + (to.at - from.at) * f);
}

export type TripPosition = Placed & {
  /** The stop it's at or heading for next, for where it's going and how late. */
  next: EstimatedCall;
};

/**
 * Where a trip is at `now`, by its pattern's shape: at a stop while it's
 * there, between two as far along as the time since it left the one, or
 * null before it sets off, after it's done, or where its stops can't be
 * found on the pattern.
 */
export function placeJourney(journey: EstimatedJourney, shape: PatternShape, now: number): TripPosition | null {
  if (journey.cancelled) return null;
  const stops: { call: EstimatedCall; index: number; come: number; leave: number }[] = [];
  let index = 0;
  for (const call of journey.calls) {
    if (call.cancelled) continue;
    const come = call.arrive ?? call.depart;
    const leave = call.depart ?? call.arrive;
    if (come === null || leave === null) continue;
    let at = shape.quays[call.order - 1]?.id === call.quay ? call.order - 1 : -1;
    if (at < index) at = shape.quays.findIndex((quay, i) => i >= index && quay.id === call.quay);
    if (at < 0) return null;
    index = at;
    stops.push({ call, index: at, come, leave: Math.max(come, leave) });
  }
  if (stops.length < 2 || now < stops[0].leave || now > stops[stops.length - 1].come) return null;
  for (let i = 0; i < stops.length; i++) {
    const stop = stops[i];
    const after = stops[i + 1];
    if (now <= stop.leave) {
      // Waiting here, facing the way it'll go.
      const placed = after ? between(shape, stop.index, after.index, 0) : between(shape, stops[i - 1].index, stop.index, 1);
      return { ...placed, next: after?.call ?? stop.call };
    }
    if (after && now < after.come) {
      const f = (now - stop.leave) / Math.max(1, after.come - stop.leave);
      return { ...between(shape, stop.index, after.index, f), next: after.call };
    }
  }
  const last = stops[stops.length - 1];
  return { ...between(shape, stops[stops.length - 2].index, last.index, 1), next: last.call };
}
