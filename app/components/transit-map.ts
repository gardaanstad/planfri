/**
 * The transit layer's code for the map, loaded by ProjectMap only once the
 * layer is turned on: its style and images, the marks it sets (feature
 * state), the stretch a press on a line picks, live vehicles, the tooltips
 * naming its lines and stations, and their styles. While the layer is off,
 * none of it is downloaded.
 */
import "./transit-map.css";
import {
  lineName,
  speedColor,
  textOn,
  type TransitLine,
  transitModeLabels,
} from "../lib/transit";
import { finishYear, type ListProject } from "../lib/data";
import type { TransitStation } from "./project-map";

export {
  addTransitImage,
  transitCorridorLayers,
  transitLabelLayer,
  transitSpeedLayers,
  transitSources,
  setTransitQuiet,
  transitStationLayer,
  withTransit,
} from "./transit-style";
export {
  constructionRead,
  corridorsRead,
  loadConstruction,
  loadNetworkIndex,
  loadSections,
  sectionAt,
  transitMarker,
} from "./transit-state";
export { matchConstruction } from "../lib/transit-construction";
export { showVehicles } from "./transit-vehicles";
export { withBusRoute } from "./transit-route";
export { collapseVehicleStrands } from "./transit-vehicle-layer";

/** A station whose name the map leaves out: its name and what calls there. */
export function stationTooltip(station: TransitStation) {
  const tooltip = document.createElement("div");
  const name = document.createElement("strong");
  name.className = "block text-ui font-semibold";
  name.textContent = station.name;
  const mode = document.createElement("span");
  mode.className = "mt-0.5 block text-xs text-muted";
  mode.textContent = transitModeLabels[station.mode];
  tooltip.append(name, mode);
  return tooltip;
}

const lineOrder = new Intl.Collator("nb", { numeric: true });
/** The lines under the pointer: each one's code and name, by code. */
export function linesTooltip(ids: string[], lines: Map<string, TransitLine> | null) {
  const tooltip = document.createElement("div");
  tooltip.className = "flex max-w-72 flex-col gap-1";
  const known = ids
    .flatMap((id) => lines?.get(id) ?? [])
    .sort((a, b) => lineOrder.compare(a.code, b.code));
  for (const line of known.slice(0, 6)) {
    const row = document.createElement("div");
    row.className = "flex items-center gap-2";
    const chip = document.createElement("span");
    chip.className =
      "inline-flex h-5 min-w-8 shrink-0 items-center justify-center rounded-sm px-1.5 text-2xs font-semibold tabular-nums";
    chip.style.background = line.color;
    chip.style.color = textOn(line.color);
    chip.textContent = line.code || transitModeLabels[line.mode];
    const name = document.createElement("span");
    name.className = "min-w-0 truncate text-xs text-ink";
    name.textContent = lineName(line) || transitModeLabels[line.mode];
    row.append(chip, name);
    tooltip.append(row);
  }
  if (known.length > 6) {
    const more = document.createElement("span");
    more.className = "text-xs text-muted";
    more.textContent = `og ${known.length - 6} til`;
    tooltip.append(more);
  }
  return tooltip;
}

/**
 * The speed limit under the pointer, in the speed view, as a project's
 * name is shown: the limit, after a dot of its colour; or that none is
 * known.
 */
export function speedTooltip(kmh: number, tone: "light" | "dark") {
  const tooltip = document.createElement("strong");
  tooltip.className = "flex items-center gap-2 whitespace-nowrap text-ui font-semibold tabular-nums";
  const dot = document.createElement("span");
  dot.className = "size-2.5 shrink-0 rounded-full";
  dot.style.background = speedColor(kmh, tone);
  tooltip.append(dot, kmh ? `${kmh} km/t` : "Fartsgrense ikke registrert");
  return tooltip;
}

/** A limit and its colour's dot, as the speed view's tooltips give it. */
function limitOf(kmh: number, tone: "light" | "dark") {
  const limit = document.createElement("span");
  limit.className = "inline-flex items-center gap-1.5";
  const dot = document.createElement("span");
  dot.className = "size-2 shrink-0 rounded-full";
  dot.style.background = speedColor(kmh, tone);
  limit.append(dot, kmh ? `${kmh} km/t` : "Fartsgrense ikke registrert");
  return limit;
}

/** Where a project being built stands, in a few words: when it opens, if it's known. */
function standing(project: Pick<ListProject, "status" | "year">) {
  const year = finishYear(project);
  switch (project.status) {
    case "construction":
      return year ? `Åpner ${year}` : "Under bygging";
    case "completed":
      return year ? `Åpnet ${year}` : "Ferdigstilt";
    case "planned":
      return year ? `Planlegges, ferdig ${year}` : "Planlegges";
    default:
      return "Foreslått";
  }
}

/**
 * A railway being built, in the speed view, as a project's name is shown:
 * the project Planfri has for it (or the line's name), then the limit it's
 * built for and when it opens.
 */
export function constructionTooltip(
  kmh: number,
  name: string | undefined,
  project: Pick<ListProject, "title" | "status" | "year"> | null,
  tone: "light" | "dark",
) {
  const tooltip = document.createElement("div");
  const title = document.createElement("strong");
  title.className = "block text-ui font-semibold";
  title.textContent = project?.title ?? name ?? "Bane under bygging";
  const meta = document.createElement("span");
  meta.className = "mt-0.5 flex items-center gap-1 whitespace-nowrap text-xs text-muted tabular-nums";
  meta.append(limitOf(kmh, tone), ` · ${project ? standing(project) : "Under bygging"}`);
  tooltip.append(title, meta);
  return tooltip;
}
