/**
 * The transit layer's code for the map, loaded by ProjectMap only once the
 * layer is turned on: its style and images, the marks it sets (feature
 * state), the stretch a press on a line picks, live vehicles, the tooltips
 * naming its lines and stations, and their styles. While the layer is off,
 * none of it is downloaded.
 */
import "./transit-map.css";
import { lineName, textOn, type TransitLine, transitModeLabels } from "../lib/transit";
import type { TransitStation } from "./project-map";

export {
  addTransitImage,
  transitCorridorLayers,
  transitLabelLayer,
  transitSources,
  setTransitQuiet,
  transitStationLayer,
  withTransit,
} from "./transit-style";
export { loadNetworkIndex, loadSections, sectionAt, transitMarker } from "./transit-state";
export { showVehicles } from "./transit-vehicles";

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
