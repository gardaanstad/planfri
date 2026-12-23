/**
 * The transit layer's live vehicles: trains, metros, trams, boats and,
 * closer in, buses, where Entur last heard from them, followed while the
 * map is close enough in to see them move. Each is drawn as what it is, from
 * above, in its line's colour and facing the way it runs; buses are smaller
 * and lie under the rest, and line codes show only close in. New positions glide
 * there, not jump; those placed by their trips' timetables, not reported,
 * glide on to where they'll be by the next read. The map draws them in its
 * own frames (gl-map/transit/vehicles.ts), from where this says each is
 * going; hovering one names it, a press opens a card
 * on it, which rides along with it, until pressed again or closed.
 *
 * Trains, metros, trams and boats near their lines are put on them, on
 * their own strands, and glide along the track, facing the way they run
 * (transit-snap.ts), trains their GPS has lost in a tunnel too; buses, and
 * others far from any line, stay where they say they are.
 */
import { followVehicles, type Vehicle, type VehicleMode, type VehicleScope } from "../lib/entur-vehicles";
import { reducedMotion } from "../lib/media";
import {
  bearingOf,
  metresPerPixel,
  onward,
  type Snap,
  type SnapNetwork,
  shiftAt,
  snapVehicle,
  strayedOff,
  turnBetween,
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
import { lineChip } from "./transit-tooltips";
import { type Drawn, eased, lengthsOf, placeOf, positionOf, type Track } from "./transit-vehicle-glide";
import { busZoom, codesIn, liesAt, shows, sizeOf } from "./transit-vehicle-shape";
import type { VehiclesShow } from "./gl-map/transit/vehicles";
import type { MapSurface } from "./map-surface";
import { tellOfVehicle, type VehicleFacts } from "./open-vehicle";
import type { TransitVehicle } from "./map-api";
import type { Point } from "../lib/data";
import { element, nameAnd } from "./map-dom";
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
  /** Draws these from now on, or, with null, none. */
  show: (vehicles: VehiclesShow | null) => void;
  /** Hears of each frame of the map that drew them, for the specs. */
  onDrawn: (listener: () => void) => void;
};

/** Below this zoom the map shows too much to read vehicles from, but for trains, from further out. */
export const vehicleZoom = 12;
const trainZoom = 6;
const glide = 1400;
/** A vehicle not heard from for this long is taken off; one placed by its timetable, sooner. */
const forget = 5 * 60_000;
const forgetEstimated = 30_000;
/** A vehicle that moved further than this, in metres, jumps there. */
const leap = 2000;
/** Moved this far, in metres, a vehicle that says no heading is taken to face the way it went. */
const going = 25;
/** How far either side of a bend one on its track is placed anew, in metres: it turns evenly between. */
const bends = [15, 60];
/** How far on from it, both ways, its track is followed for it to lie along, in metres: past that, straight on. */
const trackReach = 700;
/** How near a press must come to a vehicle, past its edge. */
const reach = { bus: 3, other: 5 };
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
 * Trams wear Oslo's tram blue, whatever their line's colour, as their lines
 * are drawn; metros their own line's, so each tells which strand it's on.
 */
const colorOf = (vehicle: Vehicle, line: TransitLine | undefined) =>
  vehicle.mode === "tram"
    ? transitModeColors.tram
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

// Lucide's X, for the card the map holds outside React.
const closeIcon =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

/** What's said, dots between, what isn't known left out. */
const said = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(" · ");

/** What there is to say of one. */
function factsOf({ vehicle, strayed }: Shown, line: TransitLine | undefined): VehicleFacts {
  const mode = modeLabels[vehicle.mode];
  const name = line ? lineName(line) : null;
  return {
    mode: vehicle.mode,
    code: vehicle.code || line?.code || mode,
    color: colorOf(vehicle, line),
    destination: vehicle.destination || null,
    line: name,
    // Its line may be named by its ends.
    origin: vehicle.origin && vehicle.origin !== vehicle.destination && !name?.includes(vehicle.origin) ? vehicle.origin : null,
    status: punctuality(vehicle),
    late: Math.abs(Math.round(vehicle.delay / 60)) >= 1,
    occupancy: vehicle.occupancy,
    seen: vehicle.estimated ? "posisjon beregnet fra rutetiden" : vehicle.updated ? `${strayed ? "omtrentlig " : ""}posisjon kl. ${clockTime(vehicle.updated)}` : null,
    about: vehicle.estimated ? "beregnet fra rutetiden" : strayed ? "omtrentlig posisjon" : null,
  };
}

/** The card a press opens: the line, where it's going, how late and how full. */
function fillCard(card: HTMLElement, facts: VehicleFacts, name: string) {
  const close = element("button", "-mt-1 -mr-1.5 grid size-7 shrink-0 place-items-center rounded-md text-muted hover:bg-ink/[0.05] hover:text-ink");
  close.type = "button";
  close.setAttribute("aria-label", "Lukk");
  close.setAttribute("data-close", "");
  close.innerHTML = closeIcon;
  card.setAttribute("aria-label", name);
  card.replaceChildren(
    element(
      "div",
      "flex items-start gap-2",
      lineChip("mt-px", facts.code, facts.color),
      element(
        "div",
        "min-w-0 flex-1",
        element("strong", "block text-ui font-semibold text-ink", facts.destination ? `mot ${facts.destination}` : modeLabels[facts.mode]),
        element("span", "block text-xs text-muted", said(facts.line, facts.origin && `fra ${facts.origin}`)),
      ),
      close,
    ),
    element("p", "mt-1.5 text-xs text-ink-soft", said(facts.status, facts.occupancy, facts.seen)),
  );
}

type Shown = Drawn & {
  vehicle: Vehicle;
  heard: number;
  snap: Snap | null;
  /** Put on its track from too far off to be where it says: only about there. */
  strayed: boolean;
};

/** What the map draws of one: it's sent to the map's worker, without the rest. */
const asDrawn = ({ path, shifts, strands, start, glide, bearing, track, kind, bus, color, ink, code, faded, open, pointed }: Shown): Drawn => ({ path, shifts, strands, start, glide, bearing, track, kind, bus, color, ink, code, faded, open, pointed });

/** Which way a path's last leg goes, or its first (`from` its start), or null if none goes anywhere: one shorter than `least` is only where two places meant to be one differ a little. */
function headingOf(path: number[], least: number, from: "start" | "end") {
  const last = path.length / 2 - 1;
  for (let i = 1; i <= last; i++) {
    const at = 2 * (from === "start" ? i : last + 1 - i);
    const [dx, dy] = [path[at] - path[at - 2], path[at + 1] - path[at - 1]];
    if (Math.hypot(dx, dy) > least) return bearingOf(dx, dy);
  }
  return null;
}
/** The other way round: the last of its x, y pairs first. */
const turnedRound = (points: number[]) => points.flatMap((_, i) => (i % 2 ? [] : points.slice(points.length - 2 - i, points.length - i)));

/** As far as Norway's trains go, Stockholm and Gothenburg among it. */
const reachOfTrains = { south: 57.5, west: 4.5, north: 69, east: 18.5 };
/** An area followed: south, west, north and east. */
type Area = { south: number; west: number; north: number; east: number };
const inArea = (area: Area, lat: number, lon: number) =>
  lat >= area.south && lat <= area.north && lon >= area.west && lon <= area.east;
const holds = (outer: Area, inner: Area) =>
  inner.south >= outer.south && inner.north <= outer.north && inner.west >= outer.west && inner.east <= outer.east;

/**
 * Shows vehicles on the map its host gives until `stop`. `lines` gives each line its colour; `onPick` hears a vehicle's
 * card open (or close, with null); `onSheet`, where a sheet tells of it
 * (phones) in the card's place, that one's pressed, or that it's closed or
 * gone; `onLoading`, whether the vehicles of
 * the area just followed are still to come. The map passes on the
 * pointer: `hover` and `press` take a point on its container and say
 * whether a vehicle is there.
 */
export function showVehicles(
  host: VehicleHost,
  lines: Map<string, TransitLine>,
  {
    onPick,
    onSheet,
    onLoading,
  }: {
    onPick?: (vehicle: Vehicle | null) => void;
    onSheet?: (vehicle: TransitVehicle | null) => void;
    onLoading?: (loading: boolean) => void;
  } = {},
) {
  const moving = reducedMotion() ? 0 : glide;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const shown = new Map<string, Shown>();
  // Lines brought out on the map: the others' vehicles fade.
  let highlight: string[] | null = null;
  // Modes left out.
  let without: readonly VehicleMode[] = [];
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
    const near = snap(there, known?.snap?.corridor ?? null);
    const end = near ?? (network && mode === "rail" ? strayedOff(network, there, vehicle.lat, vehicle.line) : null);
    const strayed = Boolean(end && !near);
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
    // Whether it goes along its track.
    let along = false;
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
        along = fromSnap!.off < 5;
        path.push(...way.points);
        shifts.push(...way.shifts);
      } else {
        path.push(target[0], target[1]);
        shifts.push(endShift[0], endShift[1]);
      }
    }
    // Which way it faces: on its line, along the track, the way it went
    // if it went some way, else the way it says, else as it did. Strayed, or
    // back from it, where it went and what it says are no guide: as it did.
    let bearing = vehicle.bearing;
    let track: Track | null = null;
    if (end) {
      const moved = headingOf(path, 0.5 / metres, "end");
      const distance = Math.hypot(target[0] - from[0], target[1] - from[1]) * metres;
      const did = known?.bearing ?? null;
      const facing = strayed ? (did ?? vehicle.bearing) : moved !== null && distance >= going && !known?.strayed ? moved : (vehicle.bearing ?? did);
      bearing = facing === null ? null : turnBetween(facing, end.heading) <= 90 ? end.heading : (end.heading + 180) % 360;
      const on = (from: Snap, heading: number) => onward(network!, from, heading, vehicle.line, trackReach / metres);
      // On from where it's put on its track, a hair from where it's drawn.
      const setsOff = along ? headingOf(path.slice(2), 0.5 / metres, "start") : null;
      if (setsOff !== null && moved !== null) {
        // The way it goes, and the track before and after.
        const upTo = [...turnedRound(on(fromSnap!, setsOff + 180)), ...path.slice(4)];
        track = {
          points: [...upTo, ...on(end, moved).slice(2)],
          to: lengthsOf(upTo).at(-1)!,
          along: true,
          way: bearing === null ? 0 : turnBetween(bearing, moved) <= 90 ? 1 : -1,
        };
      } else {
        const axis = bearing ?? end.heading;
        const before = turnedRound(on(end, axis + 180));
        track = { points: [...before, ...on(end, axis).slice(2)], to: lengthsOf(before).at(-1)!, along: false, way: bearing === null ? 0 : 1 };
      }
    }
    const shifted = shifts.some(Boolean);
    const way = track?.along ? eased(path, shifted ? shifts : null, bends.map((bend) => bend / metres)) : { path, shifts: shifted ? shifts : null };
    return {
      snap: end,
      strayed,
      path: way.path,
      shifts: way.shifts,
      strands: shifted && mode ? mode : null,
      start: known || ahead ? now : now - duration,
      glide: path.length > 2 ? duration : 0,
      bearing,
      track,
    };
  };

  // Hovering names a vehicle; the tooltip rides along as it glides.
  const tip = mapTooltip(surface, { className: "project-tooltip", offset: -10 });
  // An open vehicle's card, over the projects, above the vehicle.
  const card = element("div", "transit-vehicle-card");
  card.setAttribute("role", "group");
  const cardIcon = element("div", "transit-vehicle-card-icon", card);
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

  /** Those drawn, the last on top. */
  let drawn: Shown[] = [];
  // How many show, for the specs, and under automation how many of the
  // map's frames drew them.
  const box = element("div", "transit-vehicles");
  box.hidden = true;
  surface.container.append(box);
  const count = () => {
    const zoom = surface.zoom();
    box.dataset.vehicles = String(drawn.filter((item) => shows(item, zoom)).length);
  };
  if (navigator.webdriver) {
    let frames = 0;
    host.onDrawn(() => (box.dataset.framesDrawn = String(++frames)));
  }

  // Codes are as wide as the page's own type has them.
  const type = document.createElement("canvas").getContext("2d");
  const codeWidth = (code: string) => {
    if (!type) return 24;
    type.font = `600 10.5px ${getComputedStyle(surface.container).fontFamily}`;
    return type.measureText(code).width + 9;
  };
  /** The vehicle at a point on the map's container, within `slack` more pixels. */
  const find = ([px, py]: [number, number], slack = 0): Shown | null => {
    const now = performance.now();
    const view = surface.view();
    const { zoom, left, top } = view;
    const scale = 2 ** zoom;
    let best: Shown | null = null;
    let nearest = Infinity;
    for (const item of drawn.toReversed()) {
      if (!shows(item, zoom)) continue;
      const [wx, wy] = positionOf(item, now, zoom);
      const [dx, dy] = [px - (wx * scale - left), py - (wy * scale - top)];
      // Off its body, along which it lies.
      const [wide, long] = sizeOf(item, zoom);
      const { facing, bow } = liesAt(item, now, zoom) ?? { facing: 0, bow: 0 };
      const way = (facing * Math.PI) / 180;
      const along = dy * Math.cos(way) - dx * Math.sin(way);
      const aside = dx * Math.cos(way) + dy * Math.sin(way) - bow * scale * Math.min(1, Math.abs(along) / long) ** 2;
      const away = Math.hypot(aside, Math.max(0, Math.abs(along) - (long - wide))) - wide;
      if (away <= (item.bus ? reach.bus : reach.other) + slack && away < nearest) {
        nearest = away;
        best = item;
      }
    }
    // A code beside a vehicle stands for it.
    return best ?? (codesIn(drawn, now, view, codeWidth).find(({ x, y, width }) => px >= x - 3 && px <= x + width + 3 && Math.abs(py - y) <= 10)?.item as Shown | undefined) ?? null;
  };

  // The card and the tooltip ride along with their vehicles as they glide:
  // moved a pixel at a time, not a frame.
  let riding: ReturnType<typeof setTimeout> | undefined;
  const ride = () => {
    clearTimeout(riding);
    const now = performance.now();
    let wait = Infinity;
    for (const [item, move] of [
      [onSheet ? null : open, (at: Point) => cardMarker.setAt(at)],
      [hovered !== open && tip.point ? hovered : null, (at: Point) => tip.move(at)],
    ] as const) {
      if (!item) continue;
      move(pointAt(item, now));
      if (now >= item.start + item.glide) continue;
      const speed = (lengthsOf(item.path).at(-1)! / item.glide) * 2 ** surface.zoom();
      wait = Math.min(wait, Math.max(16, Math.min(500, 0.5 / speed)));
    }
    if (wait < Infinity) riding = setTimeout(() => requestAnimationFrame(ride), wait - 12);
  };

  /** Hands the map every vehicle, faded or not, the open one on top. */
  const sync = () => {
    const rank = (item: Shown) =>
      (item === open ? 8 : 0) + (item === hovered ? 4 : 0) + (item.faded ? 0 : 2) + (item.bus ? 0 : 1);
    for (const item of shown.values()) {
      item.open = item === open;
      item.pointed = item === hovered;
      item.faded = Boolean(highlight && !highlight.includes(item.vehicle.line)) && !item.open;
    }
    drawn = [...shown.values()].filter(({ vehicle }) => !without.includes(vehicle.mode)).sort((a, b) => rank(a) - rank(b));
    count();
    host.show({ items: drawn.map(asDrawn), origin: performance.timeOrigin });
    ride();
  };

  const showTip = () => {
    if (!hovered || hovered === open) {
      tip.hide();
      return;
    }
    const item = hovered;
    tip.show(item.vehicle.id, () => nameAnd(title(item.vehicle, lines.get(item.vehicle.line)), punctuality(item.vehicle)), pointAt(item, performance.now()));
  };

  /** What's known of the open one, in its card or its sheet. */
  const tell = () => {
    if (!open) return;
    const line = lines.get(open.vehicle.line);
    const facts = factsOf(open, line);
    if (onSheet) tellOfVehicle(facts);
    else fillCard(card, facts, title(open.vehicle, line));
  };
  const showSheet = () => onSheet?.(open && { kind: "vehicle", id: open.vehicle.id, name: title(open.vehicle, lines.get(open.vehicle.line)), point: pointAt(open, performance.now()) });

  /** Opens a vehicle's card, or its sheet, closing any other; null closes it. */
  const pick = (next: Shown | null) => {
    if (next === open) return;
    open = next;
    tell();
    if (!open) cardMarker.remove();
    else if (!onSheet) cardMarker.setAt(pointAt(open, performance.now()));
    showSheet();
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
        kind: vehicle.mode,
        bus: vehicle.mode === "bus",
        color,
        ink: textOn(color),
        code: vehicle.code || line?.code || "",
      };
      if (!known) {
        shown.set(vehicle.id, { vehicle, heard: now, faded: false, open: false, pointed: false, ...wayOf(vehicle, undefined, now), ...looks });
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
        tell();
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
    if (area?.scope === scope && (holds(area.bounds, view) || holds(area.bounds, reachOfTrains)) && span(area.bounds) < 3.5 * span(view)) return;
    const dy = (view.north - view.south) * 0.25;
    const dx = (view.east - view.west) * 0.25;
    // No further than Norway's trains go.
    const bounds: Area = {
      south: Math.max(view.south - dy, reachOfTrains.south),
      west: Math.max(view.west - dx, reachOfTrains.west),
      north: Math.min(view.north + dy, reachOfTrains.north),
      east: Math.min(view.east + dx, reachOfTrains.east),
    };
    area = { bounds, scope };
    feed.follow(bounds, scope);
    flush();
  };
  const pruning = setInterval(() => {
    if (area && shown.size) flush();
  }, pruneEvery);
  const visibility = () => follow();
  surface.on("moveend", follow);
  surface.on("moveend", count);
  document.addEventListener("visibilitychange", visibility);
  follow();

  return {
    /** The pointer is at this point on the map's container, or gone with null. Whether a vehicle is there. */
    hover(point: [number, number] | null) {
      const found = point ? find(point) : null;
      if (found !== hovered) {
        hovered = found;
        showTip();
        // Over those around it.
        sync();
      }
      return Boolean(found);
    },
    /** Whether a press at this point would be on a vehicle. */
    over: (point: [number, number]) => Boolean(find(point, coarse ? 10 : 0)),
    /** A press at this point: opens the vehicle there, or closes the open one. Whether it hit a vehicle. */
    press(point: [number, number]) {
      const found = find(point, coarse ? 10 : 0);
      // Pressed again it closes, or, in a sheet, it's brought back up.
      if (found && found === open && onSheet) showSheet();
      else pick(found && found !== open ? found : null);
      return Boolean(found);
    },
    /** Opens the one with this id, if it's there still: else its sheet closes. */
    open(id: string) {
      if (open?.vehicle.id === id) return;
      const found = shown.get(id);
      if (found) pick(found);
      else onSheet?.(null);
    },
    /** Fades the vehicles of lines other than these. */
    fade(next: string[] | null) {
      highlight = next;
      sync();
    },
    /** Leaves out the vehicles of these modes. */
    hide(modes: readonly VehicleMode[]) {
      without = modes;
      if (open && modes.includes(open.vehicle.mode)) pick(null);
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
      clearTimeout(riding);
      surface.off("moveend", count);
      host.show(null);
      box.remove();
      shown.clear();
    },
  };
}
