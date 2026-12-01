/**
 * The transit layer's live vehicles: trains, trams and boats where Entur
 * last heard from them, read again every few seconds while the map is close
 * enough in to see them move. Each is a dot in its line's colour, an arrow
 * for where it's heading, its line's code beside it zoomed in. New
 * positions glide there, not jump. Hovering one names it; a press opens a
 * card on it, which rides along with it, until pressed again or closed.
 */
import L from "leaflet";
import { readVehicles, type Vehicle } from "../lib/entur";
import {
  lineName,
  textOn,
  type TransitLine,
  transitModeColors,
  transitModeLabels,
} from "../lib/transit";

/** Below this zoom the map shows too much to read vehicles from. */
export const vehicleZoom = 12;
const every = 8000;
const glide = 1400;
const clock = new Intl.DateTimeFormat("nb-NO", { hour: "2-digit", minute: "2-digit" });

const colorOf = (vehicle: Vehicle, line: TransitLine | undefined) =>
  line?.color ?? transitModeColors[vehicle.mode];

function icon(vehicle: Vehicle, line: TransitLine | undefined) {
  const color = colorOf(vehicle, line);
  const element = document.createElement("div");
  element.className = "transit-vehicle";
  element.style.setProperty("--vehicle", color);
  element.style.setProperty("--vehicle-ink", textOn(color));
  const arrow = document.createElement("span");
  arrow.className = "transit-vehicle-arrow";
  const dot = document.createElement("span");
  dot.className = "transit-vehicle-dot";
  const code = document.createElement("span");
  code.className = "transit-vehicle-code";
  code.textContent = vehicle.code || line?.code || "";
  element.append(arrow, dot, code);
  return element;
}

/** "R13 mot Drammen". */
function title(vehicle: Vehicle, line: TransitLine | undefined) {
  const code = vehicle.code || line?.code;
  return [
    code ? `${transitModeLabels[vehicle.mode]} ${code}` : transitModeLabels[vehicle.mode],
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

const closeIcon =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

/** The card a press opens: the line, where it's going, how late and how full. */
function fillCard(card: HTMLElement, vehicle: Vehicle, line: TransitLine | undefined) {
  const color = colorOf(vehicle, line);
  card.replaceChildren();
  const head = document.createElement("div");
  head.className = "flex items-start gap-2";
  const chip = document.createElement("span");
  chip.className =
    "mt-px inline-flex h-5 min-w-8 shrink-0 items-center justify-center rounded-sm px-1.5 text-2xs font-semibold tabular-nums";
  chip.style.background = color;
  chip.style.color = textOn(color);
  chip.textContent = vehicle.code || line?.code || transitModeLabels[vehicle.mode];
  const text = document.createElement("div");
  text.className = "min-w-0 flex-1";
  const heading = document.createElement("strong");
  heading.className = "block text-ui font-semibold text-ink";
  heading.textContent = vehicle.destination ? `mot ${vehicle.destination}` : transitModeLabels[vehicle.mode];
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
    `posisjon kl. ${clock.format(vehicle.updated)}`,
  ]
    .filter(Boolean)
    .join(" · ");
  card.append(head, status);
}

const tooltipOptions: L.TooltipOptions = {
  className: "project-tooltip",
  direction: "top",
  offset: [0, -10],
  opacity: 1,
};

/**
 * Shows vehicles on the map until `stop`. `lines` gives each line its
 * colour; `onHover` hears the pointer come onto a vehicle and leave it,
 * `onPick` a vehicle's card opening (or closing, with null).
 */
export function showVehicles(
  map: L.Map,
  lines: Map<string, TransitLine>,
  { onHover, onPick }: { onHover?: (over: boolean) => void; onPick?: (vehicle: Vehicle | null) => void } = {},
) {
  // Lines brought out on the map: the others' vehicles fade too.
  let highlight: string[] | null = null;
  if (!map.getPane("transit")) {
    const pane = map.createPane("transit");
    // Under the projects (400) and moderators' OSM candidates (390).
    pane.style.zIndex = "380";
  }
  const pane = map.getPane("transit")!;
  type Shown = { marker: L.Marker; vehicle: Vehicle; card: HTMLElement };
  const markers = new Map<string, Shown>();
  let open: string | null = null;
  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settle: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const zoomClass = () => {
    pane.toggleAttribute("data-codes", map.getZoom() >= 15);
  };
  const faded = (vehicle: Vehicle) => Boolean(highlight && !highlight.includes(vehicle.line));
  const dress = ({ marker, vehicle }: Shown) => {
    const element = marker.getElement();
    element?.style.setProperty("--bearing", `${vehicle.bearing ?? 0}deg`);
    element?.toggleAttribute("data-heading", vehicle.bearing !== null);
    element?.toggleAttribute("data-faded", faded(vehicle) && open !== vehicle.id);
  };

  /** Opens a vehicle's card, closing any other; null closes it. */
  const pick = (id: string | null) => {
    if (id === open) return;
    const previous = open ? markers.get(open) : undefined;
    if (previous) {
      previous.marker.getElement()?.removeAttribute("data-open");
      previous.marker.setZIndexOffset(0);
    }
    open = id;
    const next = id ? markers.get(id) : undefined;
    if (next) {
      fillCard(next.card, next.vehicle, lines.get(next.vehicle.line));
      next.marker.closeTooltip();
      next.marker.getElement()?.setAttribute("data-open", "");
      // Over the vehicles around it.
      next.marker.setZIndexOffset(10_000);
    } else open = null;
    // Vehicles ride under the projects; an open card comes over them.
    pane.style.zIndex = open ? "610" : "380";
    for (const shown of markers.values()) dress(shown);
    onPick?.(next?.vehicle ?? null);
  };

  const apply = (vehicles: Vehicle[]) => {
    const seen = new Set<string>();
    // Glide to new positions, but only for this update: zooming and panning
    // place markers at once.
    pane.classList.add("is-gliding");
    clearTimeout(settle);
    settle = setTimeout(() => pane.classList.remove("is-gliding"), glide + 100);
    for (const vehicle of vehicles) {
      seen.add(vehicle.id);
      const line = lines.get(vehicle.line);
      const latlng = L.latLng(vehicle.lat, vehicle.lon);
      const existing = markers.get(vehicle.id);
      if (existing) {
        existing.marker.setLatLng(latlng);
        existing.vehicle = vehicle;
        existing.marker.setTooltipContent(describe(vehicle, line));
        if (open === vehicle.id) fillCard(existing.card, vehicle, line);
        dress(existing);
        continue;
      }
      const element = icon(vehicle, line);
      const card = document.createElement("div");
      card.className = "transit-vehicle-card";
      card.setAttribute("role", "group");
      card.setAttribute("aria-label", title(vehicle, line));
      element.append(card);
      const marker = L.marker(latlng, {
        pane: "transit",
        icon: L.divIcon({ html: element, className: "transit-vehicle-icon", iconSize: [0, 0] }),
        keyboard: false,
        interactive: true,
        bubblingMouseEvents: false,
      })
        .bindTooltip(describe(vehicle, line), tooltipOptions)
        .addTo(map);
      const shown: Shown = { marker, vehicle, card };
      marker.getElement()?.setAttribute("data-vehicle", vehicle.id);
      marker.on("click", (event: L.LeafletMouseEvent) => {
        const target = event.originalEvent.target as Element | null;
        // Inside the card only its ✕ does anything.
        if (target?.closest("[data-close]")) return pick(null);
        if (target?.closest(".transit-vehicle-card")) return;
        pick(open === shown.vehicle.id ? null : shown.vehicle.id);
      });
      marker.on("mouseover", () => onHover?.(true));
      marker.on("mouseout", () => onHover?.(false));
      // An open card says it all.
      marker.on("tooltipopen", () => {
        if (open === shown.vehicle.id) marker.closeTooltip();
      });
      markers.set(vehicle.id, shown);
      dress(shown);
    }
    for (const [id, { marker }] of markers)
      if (!seen.has(id)) {
        if (open === id) pick(null);
        marker.remove();
        markers.delete(id);
      }
  };

  const read = async () => {
    clearTimeout(timer);
    if (stopped) return;
    if (map.getZoom() < vehicleZoom || document.hidden) {
      apply([]);
      return;
    }
    controller?.abort();
    controller = new AbortController();
    const view = map.getBounds().pad(0.25);
    try {
      apply(
        await readVehicles(
          {
            south: view.getSouth(),
            west: view.getWest(),
            north: view.getNorth(),
            east: view.getEast(),
          },
          controller.signal,
        ),
      );
    } catch (error) {
      if ((error as Error).name === "AbortError") return;
      // Vehicles are a nicety: try again next round.
    }
    if (!stopped) timer = setTimeout(read, every);
  };

  const moved = () => {
    zoomClass();
    // Read the new view soon, not on every frame of a pan.
    clearTimeout(timer);
    timer = setTimeout(read, 400);
  };
  const visibility = () => {
    if (!document.hidden) void read();
  };
  zoomClass();
  map.on("moveend", moved);
  document.addEventListener("visibilitychange", visibility);
  void read();
  return {
    /** Fades the vehicles of lines other than these. */
    fade(next: string[] | null) {
      highlight = next;
      for (const shown of markers.values()) dress(shown);
    },
    /** Closes the open card, if any. */
    close: () => pick(null),
    stop() {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(settle);
      controller?.abort();
      map.off("moveend", moved);
      document.removeEventListener("visibilitychange", visibility);
      for (const { marker } of markers.values()) marker.remove();
      markers.clear();
    },
  };
}
