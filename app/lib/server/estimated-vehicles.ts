import "server-only";
import { randomUUID } from "node:crypto";
import { graphql, journeyPlanner } from "../entur";
import type { Vehicle, VehicleMode } from "../entur-vehicles";
import {
  decodePolyline,
  type EstimatedJourney,
  journeyEnd,
  journeySpan,
  journeyStart,
  parseEstimatedTimetable,
  type PatternShape,
  placeJourney,
  shapeOf,
} from "../transit-estimate";

/**
 * The vehicles of operators that send Entur no positions, placed by their
 * trips' live timetables (see transit-estimate.ts). Each server keeps the
 * timetables while it's asked for them: the first read is all of an
 * operator's running trips (Ruter's, some 20 MB), each one after it only
 * the trips that changed since, which Entur keeps track of by the
 * requestor id. Each trip's pattern, line and path are read once from the
 * Journey Planner.
 *
 * Entur allows this client only so many timetable reads, across all of
 * its servers, and every server that starts from nothing reads all of them:
 * so every map asks for the whole region at one address, which the CDN
 * keeps for a few seconds (api/transit/estimated), and a server that's
 * turned away waits a while before asking again.
 */

/** Entur's datasets for operators that report no positions. */
const datasets = ["RUT"];
const clientName = "planfri-server";
/** How long the timetables are used before they're read again. */
const fresh = 10_000;
/**
 * Where a vehicle is shown heading for: as far as it'll go in this long,
 * which covers how long the CDN keeps an answer and the client's next read.
 */
export const lookAhead = 20_000;
/** Trips starting within this long are got ready for. */
const soon = 5 * 60_000;
/** Turned away by Entur, a server waits this long, unless told how long. */
const refused = 60_000;

type LineInfo = { code: string; mode: VehicleMode; color: string | null };

const modes: Record<string, VehicleMode> = {
  bus: "bus",
  coach: "bus",
  tram: "tram",
  metro: "metro",
  rail: "rail",
  water: "ferry",
  funicular: "cable",
  cableway: "cable",
};

const requestor = randomUUID();
const journeys = new Map<string, EstimatedJourney>();
/**
 * Each trip's first and last time, kept as it's read: of the day's trips
 * only those running now are placed, on every request.
 */
const spans = new Map<string, [start: number, end: number] | null>();
/** Each trip's pattern, null where Entur has none. */
const patternOf = new Map<string, string | null>();
const lineOf = new Map<string, LineInfo>();
const shapes = new Map<string, PatternShape>();
let readAt = 0;
let reading: Promise<void> | null = null;
/** Until when Entur has asked this server to wait. */
let quietUntil = 0;

const plan = <T>(query: string) =>
  graphql<T>(journeyPlanner, query, {}, AbortSignal.timeout(15_000), clientName);

/** Runs `work` on each batch, a few at a time; a batch that fails is tried next round. */
async function inBatches<T>(items: T[], size: number, work: (batch: T[]) => Promise<void>) {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  let next = 0;
  const worker = async () => {
    while (next < batches.length) {
      const batch = batches[next++];
      await work(batch).catch(() => {});
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
}

const quoted = (id: string) => JSON.stringify(id);

type TripAnswer = {
  journeyPattern: { id: string } | null;
  line: { id: string; publicCode: string | null; transportMode: string | null; presentation: { colour: string | null } | null } | null;
} | null;
type PatternAnswer = {
  journeyPattern: {
    pointsOnLink: { points: string | null } | null;
    quays: { id: string; latitude: number; longitude: number }[];
  } | null;
} | null;

/** Reads the patterns, lines and paths of the trips running now or soon that aren't known yet. */
async function resolve(now: number) {
  const unknown = [...journeys.values()]
    .filter((journey) => !patternOf.has(journey.trip) && (journeyStart(journey) ?? Infinity) < now + soon)
    .map((journey) => journey.trip);
  await inBatches(unknown, 60, async (trips) => {
    const data = await plan<Record<string, TripAnswer>>(
      `{ ${trips
        .map(
          (trip, i) =>
            `t${i}: serviceJourney(id: ${quoted(trip)}) { journeyPattern { id } line { id publicCode transportMode presentation { colour } } }`,
        )
        .join(" ")} }`,
    );
    trips.forEach((trip, i) => {
      const answer = data[`t${i}`];
      patternOf.set(trip, answer?.journeyPattern?.id ?? null);
      const line = answer?.line;
      const mode = modes[line?.transportMode ?? ""];
      if (line && mode && !lineOf.has(line.id)) {
        const color = line.presentation?.colour?.match(/^[0-9a-f]{6}$/i)?.[0];
        lineOf.set(line.id, {
          code: line.publicCode?.trim() ?? "",
          mode,
          color: color ? `#${color.toLowerCase()}` : null,
        });
      }
    });
  });
  // One trip of each pattern whose path isn't known.
  const wanted = new Map<string, string>();
  for (const [trip, pattern] of patternOf)
    if (pattern && !shapes.has(pattern) && !wanted.has(pattern)) wanted.set(pattern, trip);
  await inBatches([...wanted], 20, async (batch) => {
    const data = await plan<Record<string, PatternAnswer>>(
      `{ ${batch
        .map(
          ([, trip], i) =>
            `p${i}: serviceJourney(id: ${quoted(trip)}) { journeyPattern { pointsOnLink { points } quays { id latitude longitude } } }`,
        )
        .join(" ")} }`,
    );
    batch.forEach(([pattern], i) => {
      const answer = data[`p${i}`]?.journeyPattern;
      if (!answer?.quays.length) return;
      const points = answer.pointsOnLink?.points;
      shapes.set(pattern, shapeOf(points ? decodePolyline(points) : null, answer.quays));
    });
  });
}

/** Reads what changed in the timetables, lets go of trips that are done, and gets new ones ready. */
async function refresh() {
  const now = Date.now();
  await Promise.all(
    datasets.map(async (dataset) => {
      const response = await fetch(
        `https://api.entur.io/realtime/v1/rest/et?datasetId=${dataset}&requestorId=${requestor}`,
        { headers: { "ET-Client-Name": clientName }, cache: "no-store", signal: AbortSignal.timeout(30_000) },
      );
      if (response.status === 429) {
        const after = Number(response.headers.get("retry-after"));
        quietUntil = Date.now() + (after > 0 ? after * 1000 : refused);
      }
      if (!response.ok) throw new Error(`Entur ${response.status}`);
      for (const journey of parseEstimatedTimetable(await response.text())) {
        journeys.set(journey.trip, journey);
        spans.set(journey.trip, journeySpan(journey));
      }
    }),
  );
  for (const [trip, journey] of journeys) {
    const end = journeyEnd(journey);
    if (end === null || end < now - 60_000) {
      journeys.delete(trip);
      spans.delete(trip);
      patternOf.delete(trip);
    }
  }
  await resolve(now);
  readAt = now;
}

/**
 * Starts reading the timetables again if they're old. Resolves at once
 * with what's known, unless nothing is yet; `pending` is the read still
 * going, for the response to wait on after it's sent.
 */
async function ready() {
  if (Date.now() - readAt > fresh && Date.now() >= quietUntil && !reading)
    reading = refresh()
      .catch((error: unknown) => {
        console.error("Estimated vehicles", error instanceof Error ? error.message : error);
      })
      .finally(() => {
        reading = null;
      });
  const pending = reading;
  if (!readAt && pending) await pending;
  return pending;
}

/**
 * The estimated vehicles of the whole region now (`estimatedRegion`); the
 * read still going, if any; and whether the timetables have been read at
 * all, which they may not have been when Entur turned this server away.
 */
export async function estimatedVehicles() {
  const pending = await ready();
  const now = Date.now();
  const vehicles: Vehicle[] = [];
  const seen = new Set<string>();
  for (const journey of journeys.values()) {
    // Not yet set off, or done: placeJourney would find it nowhere.
    const span = spans.get(journey.trip);
    if (!span || now < span[0] || now > span[1]) continue;
    const pattern = patternOf.get(journey.trip);
    const shape = pattern ? shapes.get(pattern) : undefined;
    const line = lineOf.get(journey.line);
    if (!shape || !line) continue;
    const placed = placeJourney(journey, shape, now);
    if (!placed) continue;
    // The vehicle's own id where known, so it carries on from one trip to the next.
    const id = `${journey.line.split(":")[0]}:~${journey.vehicle ?? journey.trip}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const ahead = placeJourney(journey, shape, now + lookAhead);
    const last = journey.calls.findLast((call) => !call.cancelled);
    const round = (degrees: number) => Math.round(degrees * 1e5) / 1e5;
    vehicles.push({
      id,
      line: journey.line,
      code: line.code,
      mode: line.mode,
      color: line.color,
      lat: round(placed.lat),
      lon: round(placed.lon),
      bearing: Math.round(placed.bearing),
      updated: now,
      delay: placed.next.delay,
      destination: placed.next.destination || last?.name || "",
      origin: journey.calls[0]?.name ?? "",
      occupancy: null,
      estimated: ahead
        ? { lat: round(ahead.lat), lon: round(ahead.lon), in: lookAhead }
        : { lat: round(placed.lat), lon: round(placed.lon), in: 0 },
    });
  }
  return { vehicles, pending, read: readAt > 0 };
}
