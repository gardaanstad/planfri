/**
 * The transit layer's live vehicles: trains, metros, trams, boats and,
 * closer in, buses, where Entur last heard from them, followed while the
 * map is close enough in to see them move. Each is a dot in its line's
 * colour with an arrow for where it's heading; buses are smaller and lie
 * under the rest, and line codes show only close in. New positions glide
 * there, not jump; those placed by their trips' timetables, not reported,
 * glide on to where they'll be by the next read. They're drawn on a canvas of their own
 * (transit-vehicle-layer.ts); hovering one names it, a press opens a card
 * on it, which rides along with it, until pressed again or closed.
 *
 * Trains, metros, trams and boats near their lines are put on them, on
 * their own strands, and glide along the track, facing the way they run
 * (transit-snap.ts); buses, and those far from any line, stay where they
 * say they are.
 */
import { followVehicles, type Vehicle, type VehicleMode, type VehicleScope } from "../lib/entur-vehicles";
import { reducedMotion } from "../lib/media";
import {
  bearingOf,
  metresPerPixel,
  type Snap,
  type SnapNetwork,
  shiftAt,
  snapVehicle,
  wayBetween,
  worldPoint,
} from "../lib/transit-snap";
import {
  lineName,
  textOn,
  type TransitLine,
  transitModeColors,
  transitModeLabels,
} from "../lib/transit";
import { busRoute } from "./transit-route";
import { busZoom, type Drawn, placeOf, positionOf, vehicleLayer, type VehicleLayerHost } from "./transit-vehicle-layer";
import type { MapSurface } from "./map-surface";
import type { Point } from "../lib/data";
import { mapTooltip } from "./map-tooltip";
import { pointOf } from "./map-view";

/** What vehicles need of the map they're shown on: MapLibre's (map-transit.ts) or the own one's (gl-transit-layer.ts). */
export type VehicleHost = {
  surface: MapSurface;
  /** The view's bounds, in degrees. */
  bounds: () => Area;
  /** The network's corridors, to put vehicles on their lines. */
  network: () => Promise<SnapNetwork>;
  /** Draws an open bus's route (its paths, in its colour), or none. */
  route: (paths: [number, number][][] | null, color: string) => void;
  /** What the vehicles are drawn with. */
  layer: VehicleLayerHost;
};

/** Below this zoom the map shows too much to read vehicles from, but for trains, from further out. */
export const vehicleZoom = 12;
const trainZoom = 9;
const glide = 1400;
/** A vehicle not heard from for this long is taken off; one placed by its timetable, sooner. */
const forget = 5 * 60_000;
const forgetEstimated = 30_000;
/** A vehicle that moved further than this, in metres, jumps there. */
const leap = 2000;
/** Moved this far, in metres, a vehicle that says no heading is taken to face the way it went. */
const going = 25;
/** Norway's time, wherever it's read. */
// Made when first asked for, as this loads ahead: 30 ms of a slow phone's.
let clock: Intl.DateTimeFormat | undefined;
const clockTime = (time: number | Date) => (clock ??= new Intl.DateTimeFormat("nb-NO", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Oslo" })).format(time);
/** How often those not heard from are looked for, should nothing more come. */
const pruneEvery = 10_000;

const modeLabels: Record<VehicleMode, string> = { ...transitModeLabels, bus: "Buss" };
/** Buses whose line has no colour of its own: Ruter's red, which most of them wear. */
const busColor = "#e60000";

/**
 * Trams wear Oslo's tram blue and metros its metro orange (line 2's),
 * whatever their line's colour.
 */
const colorOf = (vehicle: Vehicle, line: TransitLine | undefined) =>
  vehicle.mode === "tram" || vehicle.mode === "metro"
    ? transitModeColors[vehicle.mode]
    : (line?.color ?? vehicle.color ?? (vehicle.mode === "bus" ? busColor : transitModeColors[vehicle.mode]));

/** "Tog R13 mot Drammen". */
function title(vehicle: Vehicle, line: TransitLine | undefined) {
  const code = vehicle.code || line?.code;
  return [
    code ? `${modeLabels[vehicle.mode]} ${code}` : modeLabels[vehicle.mode],
    vehicle.destination && `mot ${vehicle.destination}`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** "2 min forsinket", "I rute". */
function punctuality(vehicle: Vehicle) {
  const late = Math.round(vehicle.delay / 60);
  return late >= 1 ? `${late} min forsinket` : late <= -1 ? `${-late} min før rutetiden` : "I rute";
}

function describe(vehicle: Vehicle, line: TransitLine | undefined) {
  const tooltip = document.createElement("div");
  const heading = document.createElement("strong");
  heading.className = "block text-ui font-semibold";
  heading.textContent = title(vehicle, line);
  const meta = document.createElement("span");
  meta.className = "mt-0.5 block text-xs text-muted";
  meta.textContent = punctuality(vehicle);
  tooltip.append(heading, meta);
  return tooltip;
}

// Lucide's X, for the card the map holds outside React.
const closeIcon =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

/** The card a press opens: the line, where it's going, how late and how full. */
function fillCard(card: HTMLElement, vehicle: Vehicle, line: TransitLine | undefined) {
  const color = colorOf(vehicle, line);
  card.setAttribute("aria-label", title(vehicle, line));
  card.replaceChildren();
  const head = document.createElement("div");
  head.className = "flex items-start gap-2";
  const chip = document.createElement("span");
  chip.className =
    "mt-px inline-flex h-5 min-w-8 shrink-0 items-center justify-center rounded-sm px-1.5 text-2xs font-semibold tabular-nums";
  chip.style.background = color;
  chip.style.color = textOn(color);
  chip.textContent = vehicle.code || line?.code || modeLabels[vehicle.mode];
  const text = document.createElement("div");
  text.className = "min-w-0 flex-1";
  const heading = document.createElement("strong");
  heading.className = "block text-ui font-semibold text-ink";
  heading.textContent = vehicle.destination ? `mot ${vehicle.destination}` : modeLabels[vehicle.mode];
  const name = document.createElement("span");
  name.className = "block text-xs text-muted";
  name.textContent = [
    line ? lineName(line) : "",
    vehicle.origin && vehicle.origin !== vehicle.destination ? `fra ${vehicle.origin}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  text.append(heading, name);
  const close = document.createElement("button");
  close.type = "button";
  close.className =
    "-mt-1 -mr-1.5 grid size-7 shrink-0 place-items-center rounded-md text-muted hover:bg-ink/[0.05] hover:text-ink";
  close.setAttribute("aria-label", "Lukk");
  close.setAttribute("data-close", "");
  close.innerHTML = closeIcon;
  head.append(chip, text, close);
  const status = document.createElement("p");
  status.className = "mt-1.5 text-xs text-ink-soft";
  status.textContent = [
    punctuality(vehicle),
    vehicle.occupancy,
    vehicle.estimated
      ? "posisjon beregnet fra rutetiden"
      : vehicle.updated
        ? `posisjon kl. ${clockTime(vehicle.updated)}`
        : "",
  ]
    .filter(Boolean)
    .join(" · ");
  card.append(head, status);
}

type Shown = Drawn & { vehicle: Vehicle; heard: number; snap: Snap | null };

/** The difference between two headings, in degrees, 0 to 180. */
const turnOf = (a: number, b: number) => {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
};

/** The way of a path's last leg that goes anywhere, or null if none does. */
function lastHeading(path: number[]) {
  for (let i = path.length - 2; i >= 2; i -= 2) {
    const dx = path[i] - path[i - 2];
    const dy = path[i + 1] - path[i - 1];
    if (dx || dy) return bearingOf(dx, dy);
  }
  return null;
}

/** An area followed: south, west, north and east. */
type Area = { south: number; west: number; north: number; east: number };
const inArea = (area: Area, lat: number, lon: number) =>
  lat >= area.south && lat <= area.north && lon >= area.west && lon <= area.east;
const holds = (outer: Area, inner: Area) =>
  inner.south >= outer.south && inner.north <= outer.north && inner.west >= outer.west && inner.east <= outer.east;

/**
 * Shows vehicles on the map its host gives until `stop`. `lines` gives each line its colour; `onPick` hears a vehicle's
 * card open (or close, with null); `onLoading`, whether the vehicles of
 * the area just followed are still to come. The map passes on the
 * pointer: `hover` and `press` take a point on its container and say
 * whether a vehicle is there.
 */
export function showVehicles(
  host: VehicleHost,
  lines: Map<string, TransitLine>,
  {
    onPick,
    onLoading,
  }: {
    onPick?: (vehicle: Vehicle | null) => void;
    onLoading?: (loading: boolean) => void;
  } = {},
) {
  const moving = reducedMotion() ? 0 : glide;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const shown = new Map<string, Shown>();
  // Lines brought out on the map: the others' vehicles fade.
  let highlight: string[] | null = null;
  let open: Shown | null = null;
  let hovered: Shown | null = null;
  // The area followed, and which vehicles in it.
  let area: { bounds: Area; scope: VehicleScope } | null = null;
  const inScope = (mode: VehicleMode, scope: VehicleScope) =>
    scope === "all" || (scope === "trains" ? mode === "rail" : mode !== "bus");
  let pending: Vehicle[] = [];
  let flushing: ReturnType<typeof setTimeout> | undefined;

  const surface = host.surface;
  const pointAt = (item: Drawn, now: number): Point => pointOf(positionOf(item, now, surface.zoom()));

  // The network's corridors, once read, to put vehicles on their lines.
  let network: SnapNetwork | null = null;
  let stopped = false;

  /**
   * Where a vehicle goes: the way it glides from where it's drawn now
   * (`known`'s place, or where it was when it's new), how long it takes
   * and which way it faces.
   */
  const wayOf = (vehicle: Vehicle, known: Shown | undefined, now: number) => {
    const here = worldPoint(vehicle.lat, vehicle.lon);
    // One placed by its timetable glides on to where it'll be by the next read.
    const ahead = moving && vehicle.estimated?.in ? vehicle.estimated : null;
    const there = ahead ? worldPoint(ahead.lat, ahead.lon) : here;
    const duration = ahead ? ahead.in : moving;
    const metres = metresPerPixel(vehicle.lat);
    const mode = vehicle.mode === "bus" ? null : vehicle.mode;
    const snap = (point: [number, number], last: number | null) =>
      network && mode
        ? snapVehicle(network, point, vehicle.lat, {
            mode,
            line: vehicle.line,
            bearing: vehicle.bearing,
            estimated: Boolean(vehicle.estimated),
            last,
          })
        : null;
    const end = snap(there, known?.snap?.corridor ?? null);
    const target: [number, number] = end ? [end.x, end.y] : there;
    const endShift = end && network ? shiftAt(network, end, vehicle.line) : [0, 0];
    // Where it sets off from, on its path and shifted onto its strand.
    let from: [number, number, number, number];
    let fromSnap: Snap | null = null;
    if (known) {
      from = placeOf(known, now);
      fromSnap = snap([from[0], from[1]], known.snap?.corridor ?? null);
    } else if (ahead) {
      fromSnap = snap(here, end?.corridor ?? null);
      const start = fromSnap ? ([fromSnap.x, fromSnap.y] as const) : here;
      const shift = fromSnap && network ? shiftAt(network, fromSnap, vehicle.line) : [0, 0];
      from = [start[0], start[1], shift[0], shift[1]];
    } else from = [target[0], target[1], endShift[0], endShift[1]];
    const straight = Math.hypot(target[0] - from[0], target[1] - from[1]);
    let path: number[];
    let shifts: number[];
    if (straight * metres > leap || (!known && !ahead)) {
      // Too far to glide, or nowhere to glide from: it's there.
      path = [target[0], target[1]];
      shifts = [endShift[0], endShift[1]];
    } else {
      path = [from[0], from[1]];
      shifts = [from[2], from[3]];
      // Along the track between, if it's there and not far round.
      const way =
        network && end && fromSnap && network.corridors[fromSnap.corridor].mode === network.corridors[end.corridor].mode
          ? wayBetween(network, fromSnap, end, vehicle.line, Math.max(straight * 3, straight + 300 / metres))
          : null;
      if (way) {
        path.push(...way.points);
        shifts.push(...way.shifts);
      } else {
        path.push(target[0], target[1]);
        shifts.push(endShift[0], endShift[1]);
      }
    }
    // Which way it faces: on its line, along the track, the way it went
    // if it went some way, else the way it says, else as it did.
    let bearing = vehicle.bearing;
    let turns: Drawn["turns"] = 0;
    if (end) {
      const moved = lastHeading(path);
      const distance = Math.hypot(target[0] - from[0], target[1] - from[1]) * metres;
      const facing =
        moved !== null && distance >= going
          ? moved
          : (vehicle.bearing ?? (known?.bearing !== null && known?.bearing !== undefined ? known.bearing : null));
      bearing = facing === null ? null : turnOf(facing, end.heading) <= 90 ? end.heading : (end.heading + 180) % 360;
      turns = bearing === null || moved === null ? 0 : turnOf(bearing, moved) <= 90 ? 1 : -1;
    }
    const shifted = shifts.some(Boolean);
    return {
      snap: end,
      path,
      shifts: shifted ? shifts : null,
      strands: shifted && mode ? mode : null,
      start: known || ahead ? now : now - duration,
      glide: path.length > 2 ? duration : 0,
      bearing,
      turns,
    };
  };

  // Hovering names a vehicle; the tooltip rides along as it glides.
  const tip = mapTooltip(surface, { className: "project-tooltip", offset: -10 });
  // An open vehicle's card, over the projects, above the vehicle.
  const card = document.createElement("div");
  card.className = "transit-vehicle-card";
  card.setAttribute("role", "group");
  const cardIcon = document.createElement("div");
  cardIcon.className = "transit-vehicle-card-icon";
  cardIcon.append(card);
  const cardMarker = surface.marker(cardIcon);
  cardIcon.removeAttribute("role");
  cardIcon.addEventListener("click", (event) => {
    // A press on the card isn't one on the map; inside it only its ✕ does anything.
    event.stopPropagation();
    if ((event.target as Element | null)?.closest("[data-close]")) pick(null);
  });

  // An open bus's line, which the transit diagram doesn't draw.
  const route = busRoute(host.route);
  const showRoute = () =>
    route.show(open?.bus ? open.vehicle.line : null, open ? colorOf(open.vehicle, lines.get(open.vehicle.line)) : "");

  const layer = vehicleLayer(host.layer, {
    onFrame: (now) => {
      if (open) cardMarker.setAt(pointAt(open, now));
      if (hovered && tip.point) tip.move(pointAt(hovered, now));
    },
  });

  /** Hands the layer every vehicle, faded or not, the open one on top. */
  const sync = () => {
    const rank = (item: Shown) =>
      (item === open ? 8 : 0) + (item === hovered ? 4 : 0) + (item.faded ? 0 : 2) + (item.bus ? 0 : 1);
    for (const item of shown.values()) {
      item.open = item === open;
      item.faded = Boolean(highlight && !highlight.includes(item.vehicle.line)) && !item.open;
    }
    layer.set([...shown.values()].sort((a, b) => rank(a) - rank(b)));
  };

  const showTip = () => {
    if (!hovered || hovered === open) {
      tip.hide();
      return;
    }
    const item = hovered;
    tip.show(item.vehicle.id, () => describe(item.vehicle, lines.get(item.vehicle.line)), pointAt(item, performance.now()));
  };

  /** Opens a vehicle's card, closing any other; null closes it. */
  const pick = (next: Shown | null) => {
    if (next === open) return;
    open = next;
    if (open) {
      fillCard(card, open.vehicle, lines.get(open.vehicle.line));
      cardMarker.setAt(pointAt(open, performance.now()));
    } else {
      cardMarker.remove();
    }
    showRoute();
    showTip();
    sync();
    onPick?.(open?.vehicle ?? null);
  };

  const forgetOne = (id: string, item: Shown) => {
    shown.delete(id);
    if (item === hovered) {
      hovered = null;
      showTip();
    }
    if (item === open) pick(null);
  };

  /** Takes in what Entur sent since the last time, and lets go of what's gone. */
  const flush = () => {
    flushing = undefined;
    const now = performance.now();
    // Out of sight, the last known places wait for the next.
    if (!area) {
      pending = [];
      return;
    }
    for (const vehicle of pending) {
      if (!inScope(vehicle.mode, area.scope)) continue;
      const line = lines.get(vehicle.line);
      const known = shown.get(vehicle.id);
      if (known && vehicle.updated < known.vehicle.updated) continue;
      const color = colorOf(vehicle, line);
      const looks = {
        bus: vehicle.mode === "bus",
        color,
        ink: textOn(color),
        code: vehicle.code || line?.code || "",
      };
      if (!known) {
        shown.set(vehicle.id, { vehicle, heard: now, faded: false, open: false, ...wayOf(vehicle, undefined, now), ...looks });
        continue;
      }
      known.heard = now;
      // Heard again from the same place, it stays as it goes.
      const same =
        known.vehicle.lat === vehicle.lat &&
        known.vehicle.lon === vehicle.lon &&
        known.vehicle.estimated?.lat === vehicle.estimated?.lat &&
        known.vehicle.estimated?.lon === vehicle.estimated?.lon &&
        known.vehicle.bearing === vehicle.bearing;
      if (!same) Object.assign(known, wayOf(vehicle, known, now));
      Object.assign(known, looks);
      known.vehicle = vehicle;
      if (known === open) {
        fillCard(card, vehicle, line);
        showRoute();
      }
      if (known === hovered && tip.point) {
        tip.hide();
        showTip();
      }
    }
    pending = [];
    for (const [id, item] of shown)
      if (
        now - item.heard > (item.vehicle.estimated ? forgetEstimated : forget) ||
        !inArea(area.bounds, item.vehicle.lat, item.vehicle.lon) ||
        !inScope(item.vehicle.mode, area.scope)
      )
        forgetOne(id, item);
    sync();
  };

  // Once the network is in, those shown so far are put on their lines.
  void host
    .network()
    .then((loaded) => {
      if (stopped) return;
      network = loaded;
      const now = performance.now();
      for (const item of shown.values()) if (!item.bus) Object.assign(item, wayOf(item.vehicle, item, now));
      sync();
    })
    .catch(() => {
      // Vehicles stay where they say they are.
    });

  const feed = followVehicles((vehicles) => {
    for (const vehicle of vehicles) pending.push(vehicle);
    // The first reports of an area come in several parts at once.
    flushing ??= setTimeout(flush, 30);
  }, onLoading);

  /** Follows the view, with some to spare: trains alone far out, buses too close enough in. */
  const follow = () => {
    const zoom = surface.zoom();
    if (document.hidden || zoom < trainZoom) {
      if (zoom < trainZoom && shown.size) {
        for (const [id, item] of shown) forgetOne(id, item);
        sync();
      }
      if (!area) return;
      area = null;
      feed.follow(null, "transit");
      return;
    }
    const view: Area = host.bounds();
    const scope: VehicleScope = zoom >= busZoom ? "all" : zoom >= vehicleZoom ? "transit" : "trains";
    const span = (bounds: Area) => bounds.north - bounds.south;
    // Zoomed in a long way, a smaller area brings fewer vehicles.
    if (area?.scope === scope && holds(area.bounds, view) && span(area.bounds) < 3.5 * span(view)) return;
    const dy = (view.north - view.south) * 0.25;
    const dx = (view.east - view.west) * 0.25;
    const bounds: Area = { south: view.south - dy, west: view.west - dx, north: view.north + dy, east: view.east + dx };
    area = { bounds, scope };
    feed.follow(bounds, scope);
    flush();
  };
  const pruning = setInterval(() => {
    if (area && shown.size) flush();
  }, pruneEvery);
  const visibility = () => follow();
  surface.on("moveend", follow);
  document.addEventListener("visibilitychange", visibility);
  follow();

  return {
    /** The pointer is at this point on the map's container, or gone with null. Whether a vehicle is there. */
    hover(point: [number, number] | null) {
      const found = point ? (layer.find(point) as Shown | null) : null;
      if (found !== hovered) {
        hovered = found;
        showTip();
        // Over those around it.
        sync();
      }
      return Boolean(found);
    },
    /** A press at this point: opens the vehicle there, or closes the open one. Whether it hit a vehicle. */
    press(point: [number, number]) {
      const found = layer.find(point, coarse ? 10 : 0) as Shown | null;
      pick(found && found !== open ? found : null);
      return Boolean(found);
    },
    /** Fades the vehicles of lines other than these. */
    fade(next: string[] | null) {
      highlight = next;
      sync();
    },
    /** Closes the open card; whether there was one. */
    close() {
      const had = open !== null;
      pick(null);
      return had;
    },
    stop() {
      stopped = true;
      clearTimeout(flushing);
      clearInterval(pruning);
      feed.stop();
      surface.off("moveend", follow);
      document.removeEventListener("visibilitychange", visibility);
      tip.remove();
      cardMarker.remove();
      route.remove();
      layer.remove();
      shown.clear();
    },
  };
}
