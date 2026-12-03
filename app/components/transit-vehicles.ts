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
 */
import L from "leaflet";
import { createElement, Fragment, isValidElement, type ReactNode } from "react";
import { followVehicles, type Vehicle, type VehicleMode } from "../lib/entur-vehicles";
import { reducedMotion } from "../lib/media";
import {
  lineName,
  textOn,
  type TransitLine,
  transitModeColors,
  transitModeLabels,
} from "../lib/transit";
import { CloseIcon } from "./icons";
import { busRoute } from "./transit-route";
import { busZoom, type Drawn, positionOf, vehicleLayer } from "./transit-vehicle-layer";

/** Below this zoom the map shows too much to read vehicles from. */
export const vehicleZoom = 12;
const glide = 1400;
/** A vehicle not heard from for this long is taken off; one placed by its timetable, sooner. */
const forget = 5 * 60_000;
const forgetEstimated = 30_000;
/** A vehicle that moved further than this, in metres, jumps there. */
const leap = 2000;
const clock = new Intl.DateTimeFormat("nb-NO", { hour: "2-digit", minute: "2-digit" });

const modeLabels: Record<VehicleMode, string> = { ...transitModeLabels, bus: "Buss" };
/** Buses whose line has no colour of its own: Ruter's red, which most of them wear. */
const busColor = "#e60000";

/** Trams wear Oslo's tram blue, whatever their line's colour. */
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

/**
 * An icon from ./icons as a DOM node, for the card Leaflet holds outside
 * React: its components are plain SVG, so their elements are made here as
 * React would, without a root.
 */
function iconNode(node: ReactNode): Node[] {
  if (node == null || typeof node === "boolean") return [];
  if (Array.isArray(node)) return node.flatMap(iconNode);
  if (typeof node === "string" || typeof node === "number")
    return [document.createTextNode(String(node))];
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const { type, props } = node;
  if (type === Fragment) return iconNode(props.children as ReactNode);
  if (typeof type === "function") return iconNode((type as (props: object) => ReactNode)(props));
  if (typeof type !== "string") return [];
  const element = document.createElementNS("http://www.w3.org/2000/svg", type);
  for (const [name, value] of Object.entries(props))
    if (name !== "children" && value != null && value !== false)
      element.setAttribute(name === "className" ? "class" : name, String(value));
  element.append(...iconNode(props.children as ReactNode));
  return [element];
}
let closeIcon: Node | undefined;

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
  closeIcon ??= iconNode(createElement(CloseIcon, { size: 16 }))[0];
  close.append(closeIcon.cloneNode(true));
  head.append(chip, text, close);
  const status = document.createElement("p");
  status.className = "mt-1.5 text-xs text-ink-soft";
  status.textContent = [
    punctuality(vehicle),
    vehicle.occupancy,
    vehicle.estimated
      ? "posisjon beregnet fra rutetiden"
      : vehicle.updated
        ? `posisjon kl. ${clock.format(vehicle.updated)}`
        : "",
  ]
    .filter(Boolean)
    .join(" · ");
  card.append(head, status);
}

type Shown = Drawn & { vehicle: Vehicle; heard: number };

/**
 * Shows vehicles on the map until `stop`. `lines` gives each line its
 * colour; `onPick` hears a vehicle's card open (or close, with null);
 * `onLoading`, whether the vehicles of the area just followed are still
 * to come. The
 * map passes on the pointer: `hover` and `press` take a point on its
 * container and say whether a vehicle is there.
 */
export function showVehicles(
  map: L.Map,
  lines: Map<string, TransitLine>,
  {
    onPick,
    onLoading,
  }: { onPick?: (vehicle: Vehicle | null) => void; onLoading?: (loading: boolean) => void } = {},
) {
  const moving = reducedMotion() ? 0 : glide;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const shown = new Map<string, Shown>();
  // Lines brought out on the map: the others' vehicles fade.
  let highlight: string[] | null = null;
  let open: Shown | null = null;
  let hovered: Shown | null = null;
  // The area followed, and whether buses are in it.
  let area: { bounds: L.LatLngBounds; buses: boolean } | null = null;
  let pending: Vehicle[] = [];
  let flushing: ReturnType<typeof setTimeout> | undefined;

  const latLngOf = (item: Drawn, now: number) => {
    const [x, y] = positionOf(item, now);
    return map.unproject([x, y], 0);
  };

  // Hovering names a vehicle; the tooltip rides along as it glides.
  const tip = L.tooltip({ className: "project-tooltip", direction: "top", offset: [0, -10], opacity: 1 });
  // An open vehicle's card, over the projects.
  if (!map.getPane("transitCard")) map.createPane("transitCard").style.zIndex = "610";
  const card = document.createElement("div");
  card.className = "transit-vehicle-card";
  card.setAttribute("role", "group");
  const cardMarker = L.marker([0, 0], {
    pane: "transitCard",
    icon: L.divIcon({ html: card, className: "transit-vehicle-card-icon", iconSize: [0, 0] }),
    keyboard: false,
    interactive: true,
    bubblingMouseEvents: false,
  });
  cardMarker.on("click", (event: L.LeafletMouseEvent) => {
    // Inside the card only its ✕ does anything.
    if ((event.originalEvent.target as Element | null)?.closest("[data-close]")) pick(null);
  });

  // An open bus's line, which the transit diagram doesn't draw.
  const route = busRoute(map);
  const showRoute = () =>
    route.show(open?.bus ? open.vehicle.line : null, open ? colorOf(open.vehicle, lines.get(open.vehicle.line)) : "");

  const layer = vehicleLayer(map, {
    onFrame: (now) => {
      if (open) cardMarker.setLatLng(latLngOf(open, now));
      if (hovered && map.hasLayer(tip)) tip.setLatLng(latLngOf(hovered, now));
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
      tip.remove();
      return;
    }
    tip.setContent(describe(hovered.vehicle, lines.get(hovered.vehicle.line)));
    tip.setLatLng(latLngOf(hovered, performance.now()));
    if (!map.hasLayer(tip)) tip.addTo(map);
  };

  /** Opens a vehicle's card, closing any other; null closes it. */
  const pick = (next: Shown | null) => {
    if (next === open) return;
    open = next;
    if (open) {
      fillCard(card, open.vehicle, lines.get(open.vehicle.line));
      cardMarker.setLatLng(latLngOf(open, performance.now()));
      if (!map.hasLayer(cardMarker)) cardMarker.addTo(map);
    } else cardMarker.remove();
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
      if (vehicle.mode === "bus" && !area.buses) continue;
      const line = lines.get(vehicle.line);
      const { x, y } = map.project([vehicle.lat, vehicle.lon], 0);
      // Where it glides to, and how long it takes: one placed by its
      // timetable on to where it'll be by the next read.
      const ahead = moving && vehicle.estimated?.in ? vehicle.estimated : null;
      const target = ahead ? map.project([ahead.lat, ahead.lon], 0) : { x, y };
      const duration = ahead ? ahead.in : moving;
      const known = shown.get(vehicle.id);
      if (known && vehicle.updated < known.vehicle.updated) continue;
      const color = colorOf(vehicle, line);
      const looks = {
        bearing: vehicle.bearing,
        bus: vehicle.mode === "bus",
        color,
        ink: textOn(color),
        code: vehicle.code || line?.code || "",
      };
      if (!known) {
        shown.set(vehicle.id, {
          vehicle,
          heard: now,
          fromX: x,
          fromY: y,
          toX: target.x,
          toY: target.y,
          start: ahead ? now : now - duration,
          glide: duration,
          faded: false,
          open: false,
          ...looks,
        });
        continue;
      }
      known.heard = now;
      if (target.x !== known.toX || target.y !== known.toY) {
        const [fromX, fromY] = positionOf(known, now);
        // World pixels at zoom 0 are this many metres where it is.
        const metres = (40_075_016 / 256) * Math.cos((vehicle.lat * Math.PI) / 180);
        const far = Math.hypot(x - fromX, y - fromY) * metres > leap;
        Object.assign(known, {
          fromX: far ? x : fromX,
          fromY: far ? y : fromY,
          toX: target.x,
          toY: target.y,
          start: now,
          glide: duration,
        });
      }
      Object.assign(known, looks);
      known.vehicle = vehicle;
      if (known === open) {
        fillCard(card, vehicle, line);
        showRoute();
      }
      if (known === hovered && map.hasLayer(tip)) tip.setContent(describe(vehicle, line));
    }
    pending = [];
    for (const [id, item] of shown)
      if (
        now - item.heard > (item.vehicle.estimated ? forgetEstimated : forget) ||
        !area.bounds.contains([item.vehicle.lat, item.vehicle.lon]) ||
        (item.bus && !area.buses)
      )
        forgetOne(id, item);
    sync();
  };

  const feed = followVehicles((vehicles) => {
    for (const vehicle of vehicles) pending.push(vehicle);
    // The first reports of an area come in several parts at once.
    flushing ??= setTimeout(flush, 30);
  }, onLoading);

  /** Follows the view, with some to spare, and buses close enough in. */
  const follow = () => {
    const zoom = map.getZoom();
    if (document.hidden || zoom < vehicleZoom) {
      if (zoom < vehicleZoom && shown.size) {
        for (const [id, item] of shown) forgetOne(id, item);
        sync();
      }
      if (!area) return;
      area = null;
      feed.follow(null, false);
      return;
    }
    const view = map.getBounds();
    const buses = zoom >= busZoom;
    const span = (bounds: L.LatLngBounds) => bounds.getNorth() - bounds.getSouth();
    // Zoomed in a long way, a smaller area brings fewer vehicles.
    if (area?.buses === buses && area.bounds.contains(view) && span(area.bounds) < 3.5 * span(view)) return;
    const bounds = view.pad(0.25);
    area = { bounds, buses };
    feed.follow(
      { south: bounds.getSouth(), west: bounds.getWest(), north: bounds.getNorth(), east: bounds.getEast() },
      buses,
    );
    flush();
  };
  const visibility = () => follow();
  map.on("moveend", follow);
  document.addEventListener("visibilitychange", visibility);
  follow();

  return {
    /** The pointer is at this point on the map's container, or gone with null. Whether a vehicle is there. */
    hover(point: L.Point | null) {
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
    press(point: L.Point) {
      const found = layer.find(point, coarse ? 10 : 0) as Shown | null;
      pick(found && found !== open ? found : null);
      return Boolean(found);
    },
    /** Fades the vehicles of lines other than these. */
    fade(next: string[] | null) {
      highlight = next;
      sync();
    },
    /** Closes the open card, if any. */
    close: () => pick(null),
    stop() {
      clearTimeout(flushing);
      feed.stop();
      map.off("moveend", follow);
      document.removeEventListener("visibilitychange", visibility);
      tip.remove();
      cardMarker.remove();
      route.remove();
      layer.remove();
      shown.clear();
    },
  };
}
