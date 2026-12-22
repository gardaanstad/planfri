/**
 * Where Entur's vehicles are now (Vehicle Positions): every bus, train,
 * metro, tram and boat that reports where it is, followed over one
 * WebSocket. Entur sends an area's vehicles once and then only those that
 * report again, a few seconds' worth at a time, and the socket compresses
 * them: a small part of reading the whole area every few seconds over
 * HTTP, which Entur serves uncompressed. Where no socket connects, the
 * area is read over HTTP every few seconds instead.
 *
 * Operators that report no positions (Ruter's buses, trams, metros and
 * boats) are placed by their trips' live timetables on the server
 * (api/transit/estimated), read for the whole region every few seconds,
 * the same for every map so the CDN can keep it, and kept to the area here.
 */
import { clientName, graphql } from "./entur";
import { inEstimatedRegion } from "./transit-estimate";
import type { TransitMode } from "./transit";

const http = "https://api.entur.io/realtime/v2/vehicles/graphql";
const socketUrl = "wss://api.entur.io/realtime/v2/vehicles/subscriptions";

/** The layer's modes, and buses (coaches too). */
export type VehicleMode = TransitMode | "bus";

export type Vehicle = {
  /** Its operator's codespace and its own id for it: RUT:1234. */
  id: string;
  /** Entur's line id, as the layer's lines name them. */
  line: string;
  code: string;
  mode: VehicleMode;
  /** Entur's colour for its line, `#rrggbb`, if any. */
  color: string | null;
  lat: number;
  lon: number;
  /** Degrees clockwise from north, if known. */
  bearing: number | null;
  /** When it last reported, in milliseconds since 1970. */
  updated: number;
  /** Seconds behind the timetable. */
  delay: number;
  destination: string;
  origin: string;
  /** How full it is, in words, if the operator says. */
  occupancy: string | null;
  /**
   * Placed by its trip's live timetable, not reported: where it'll be
   * `in` milliseconds from now, to glide there. Null for those reported.
   */
  estimated: { lat: number; lon: number; in: number } | null;
};

export type VehicleArea = { south: number; west: number; north: number; east: number };

/** Which vehicles an area is followed for: only trains (far out), all but buses, or all. */
export type VehicleScope = "trains" | "transit" | "all";

const occupancies: Record<string, string> = {
  EMPTY: "God plass",
  MANY_SEATS_AVAILABLE: "God plass",
  FEW_SEATS_AVAILABLE: "Få ledige seter",
  STANDING_ROOM_ONLY: "Bare ståplasser",
  CRUSHED_STANDING_ROOM_ONLY: "Fullt",
  FULL: "Fullt",
  NOT_ACCEPTING_PASSENGERS: "Tar ikke med flere",
};

const modes: Record<string, VehicleMode> = {
  RAIL: "rail",
  METRO: "metro",
  TRAM: "tram",
  FERRY: "ferry",
  BUS: "bus",
  COACH: "bus",
};
/** Entur's modes other than buses, each asked for on its own while buses are left out. */
const railModes = ["RAIL", "METRO", "TRAM", "FERRY"];
/** The modes asked for in a scope, null for all. */
const modesIn = (scope: VehicleScope) => (scope === "all" ? [null] : scope === "trains" ? ["RAIL"] : railModes);
/** Vehicles that haven't reported for this long are left out. */
const maxAge = "PT5M";
/** How long Entur gathers reports before sending them on. */
const bufferTime = 3000;
/** How often the area is read again where no socket connects, and how long before one is tried for again. */
const every = 8000;
const socketAgain = 2 * 60_000;
/** An area that has sent nothing by now is taken as empty: Entur sends nothing for one. */
const settle = bufferTime + 7000;
/** How often the estimated vehicles are read again; sooner after a read that failed. */
const estimateEvery = 10_000;
const estimateRetry = 3000;

const fields = `vehicleId mode line { lineRef publicCode presentation { colour } }
  location { latitude longitude } bearing lastUpdatedEpochSecond delay
  destinationName originName occupancyStatus`;

const subscription = `subscription ($box: BoundingBox!, $mode: VehicleModeEnumeration) {
  vehicles(boundingBox: $box, mode: $mode, maxDataAge: "${maxAge}", bufferTime: ${bufferTime}, bufferSize: 500) { ${fields} }
}`;

type RawVehicle = {
  vehicleId: string;
  mode: string | null;
  line: {
    lineRef: string | null;
    publicCode: string | null;
    presentation: { colour: string | null } | null;
  } | null;
  location: { latitude: number; longitude: number } | null;
  bearing: number | null;
  lastUpdatedEpochSecond: number | null;
  delay: number | null;
  destinationName: string | null;
  originName: string | null;
  occupancyStatus: string | null;
};

/** SJ's buses in place of trains, which report as the train they replace: Nobina runs no trains. */
const busForTrain = /^nobina-/i;

function parse(raw: RawVehicle): Vehicle[] {
  const mode = busForTrain.test(raw.vehicleId) ? "bus" : modes[raw.mode ?? ""];
  const line = raw.line?.lineRef;
  if (!mode || !raw.location || !line) return [];
  const color = raw.line?.presentation?.colour?.match(/^[0-9a-f]{6}$/i)?.[0];
  return [
    {
      // Ids are the operators' own, so two may share one.
      id: `${line.split(":")[0]}:${raw.vehicleId}`,
      line,
      code: raw.line?.publicCode?.trim() ?? "",
      mode,
      color: color ? `#${color.toLowerCase()}` : null,
      lat: raw.location.latitude,
      lon: raw.location.longitude,
      bearing: typeof raw.bearing === "number" ? raw.bearing : null,
      updated: (raw.lastUpdatedEpochSecond ?? 0) * 1000,
      delay: raw.delay ?? 0,
      destination: raw.destinationName?.trim() ?? "",
      origin: raw.originName?.trim() ?? "",
      occupancy: occupancies[raw.occupancyStatus ?? ""] ?? null,
      estimated: null,
    },
  ];
}

const boxOf = (area: VehicleArea) => ({
  minLat: area.south,
  minLon: area.west,
  maxLat: area.north,
  maxLon: area.east,
});

/** The vehicles of a scope in an area now, read once over HTTP. */
export async function readVehicles(area: VehicleArea, scope: VehicleScope, signal?: AbortSignal) {
  const asked = modesIn(scope);
  const query = `query ($box: BoundingBox!) { ${asked
    .map(
      (mode, i) =>
        `v${i}: vehicles(boundingBox: $box, maxDataAge: "${maxAge}"${mode ? `, mode: ${mode}` : ""}) { ${fields} }`,
    )
    .join(" ")} }`;
  const data = await graphql<Record<string, RawVehicle[] | null>>(http, query, { box: boxOf(area) }, signal);
  return Object.values(data).flatMap((list) => (list ?? []).flatMap(parse));
}

/**
 * Follows the vehicles in an area: `onVehicles` hears those there when the
 * area is followed, then whichever report again, a batch every few seconds.
 * `onLoading` hears whether a newly followed area's vehicles are still to
 * come. `follow` moves to another area, for a scope of vehicles, or stops
 * with null; `stop` ends it all.
 */
export function followVehicles(
  onVehicles: (vehicles: Vehicle[]) => void,
  onLoading?: (loading: boolean) => void,
) {
  let want: { area: VehicleArea; scope: VehicleScope } | null = null;
  let socket: WebSocket | null = null;
  // Entur has taken the connection: subscriptions can go out.
  let ready = false;
  let ids: string[] = [];
  let count = 0;
  // Connections in a row that never opened. Past a few, it's read over
  // HTTP instead.
  let failures = 0;
  let polling = false;
  let pollingSince = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | null = null;
  let estimating: ReturnType<typeof setTimeout> | undefined;
  let estimateController: AbortController | null = null;
  let stopped = false;
  let loading = false;
  let settling: ReturnType<typeof setTimeout> | undefined;
  const load = (next: boolean) => {
    clearTimeout(settling);
    if (next) settling = setTimeout(() => load(false), settle);
    if (next === loading) return;
    loading = next;
    onLoading?.(next);
  };
  const heard = (vehicles: Vehicle[]) => {
    onVehicles(vehicles);
    if (loading) load(false);
  };

  const send = (message: object) => socket?.send(JSON.stringify(message));
  const subscribe = () => {
    for (const id of ids) send({ id, type: "complete" });
    ids = [];
    if (!want) return;
    const variables = { box: boxOf(want.area) };
    for (const mode of modesIn(want.scope)) {
      const id = String(++count);
      ids.push(id);
      send({ id, type: "subscribe", payload: { query: subscription, variables: { ...variables, mode } } });
    }
  };
  const disconnect = () => {
    const closing = socket;
    socket = null;
    ready = false;
    ids = [];
    closing?.close(1000);
  };

  const read = async () => {
    clearTimeout(timer);
    controller?.abort();
    if (stopped || !want) return;
    if (performance.now() - pollingSince > socketAgain) {
      // The network may be back: one try, then this again.
      polling = false;
      failures = 2;
      connect();
      return;
    }
    controller = new AbortController();
    try {
      heard(await readVehicles(want.area, want.scope, controller.signal));
    } catch (error) {
      if ((error as Error).name === "AbortError") return;
      // Vehicles are a nicety: try again next round.
    }
    if (!stopped && want) timer = setTimeout(read, every);
  };

  // The region's estimated vehicles last read, and when (performance.now()
  // less how long the CDN had kept them), for an area followed next.
  let region: { vehicles: Vehicle[]; at: number } | null = null;
  /** Hands on the last read's vehicles in the area followed; those placed ahead get there as much sooner. */
  const keep = () => {
    if (!region || !want) return;
    const { area, scope } = want;
    const age = performance.now() - region.at;
    const here = region.vehicles
      .filter(
        (vehicle) =>
          (scope === "all" || vehicle.mode !== "bus") &&
          vehicle.lat >= area.south &&
          vehicle.lat <= area.north &&
          vehicle.lon >= area.west &&
          vehicle.lon <= area.east,
      )
      .map((vehicle) =>
        vehicle.estimated && age > 0
          ? { ...vehicle, estimated: { ...vehicle.estimated, in: Math.max(0, vehicle.estimated.in - age) } }
          : vehicle,
      );
    if (here.length) heard(here);
  };

  /**
   * Reads the region's estimated vehicles, and again every few seconds. A
   * read under a few seconds old serves a newly followed area at once.
   */
  const estimate = async (fresh = false) => {
    clearTimeout(estimating);
    estimateController?.abort();
    // Nothing to ask for out of sight, away from where they run, or for
    // trains alone: those placed by their timetables are no trains.
    if (stopped || !want || document.hidden || want.scope === "trains" || !inEstimatedRegion(want.area)) return;
    if (!fresh && region && performance.now() - region.at < estimateEvery - estimateRetry) {
      keep();
      estimating = setTimeout(() => void estimate(true), region.at + estimateEvery - performance.now());
      return;
    }
    const controller = new AbortController();
    estimateController = controller;
    let next = estimateRetry;
    try {
      const response = await fetch("/api/transit/estimated", { signal: controller.signal });
      if (response.ok) {
        const { vehicles } = (await response.json()) as { vehicles: Vehicle[] };
        if (Array.isArray(vehicles)) {
          // Kept by the CDN a few seconds, it's as old as it says.
          region = { vehicles, at: performance.now() - (Number(response.headers.get("age")) || 0) * 1000 };
          next = estimateEvery;
          keep();
        }
      }
    } catch (error) {
      if ((error as Error).name === "AbortError") return;
      // A nicety too: next round.
    }
    if (!stopped && want && estimateController === controller)
      estimating = setTimeout(() => void estimate(true), next);
  };

  const connect = () => {
    clearTimeout(timer);
    if (stopped || !want || socket) return;
    if (polling || failures >= 3) {
      if (!polling) pollingSince = performance.now();
      polling = true;
      void read();
      return;
    }
    const ws = new WebSocket(socketUrl, "graphql-transport-ws");
    socket = ws;
    ws.onopen = () =>
      ws.send(JSON.stringify({ type: "connection_init", payload: { "ET-Client-Name": clientName } }));
    ws.onmessage = (event) => {
      if (socket !== ws) return;
      let message: { type?: string; id?: string; payload?: { data?: { vehicles?: RawVehicle[] | null } } };
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message.type === "connection_ack") {
        ready = true;
        failures = 0;
        subscribe();
      } else if (message.type === "next" && ids.includes(message.id ?? "")) {
        const vehicles = message.payload?.data?.vehicles;
        if (Array.isArray(vehicles)) heard(vehicles.flatMap(parse));
      } else if (message.type === "ping") {
        ws.send(JSON.stringify({ type: "pong" }));
      }
    };
    ws.onclose = () => {
      if (socket !== ws) return;
      if (!ready) failures++;
      socket = null;
      ready = false;
      ids = [];
      // A connection that ran its course comes back at once; one that
      // never opened waits longer each time.
      if (!stopped && want) timer = setTimeout(connect, failures ? 1000 * 2 ** failures : 500);
    };
  };

  return {
    follow(area: VehicleArea | null, scope: VehicleScope) {
      want = area ? { area, scope } : null;
      load(Boolean(want));
      void estimate();
      if (!want) {
        clearTimeout(timer);
        controller?.abort();
        disconnect();
      } else if (polling) void read();
      else if (ready) subscribe();
      else connect();
    },
    stop() {
      stopped = true;
      want = null;
      clearTimeout(timer);
      clearTimeout(settling);
      controller?.abort();
      clearTimeout(estimating);
      estimateController?.abort();
      disconnect();
    },
  };
}
