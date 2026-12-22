/**
 * OpenStreetMap candidates, for moderators: railways and roads that may be
 * projects, drawn beneath the projects, so a project over one still takes
 * the click. How they're drawn (MapLibre's layers, part of the style
 * `compose()` builds; the map's own renderer draws them as gl-candidates.ts
 * says), and what answers the pointer and the keyboard over them once
 * they're drawn, on either map.
 */
import type maplibregl from "maplibre-gl";
import {
  formatLength,
  formatRef,
  type OsmCandidate,
  osmColors,
  osmModeLabels,
  osmStatusLabels,
} from "../lib/osm-candidates";
import { boxOf, distanceToPath, type Pointer, worldAt, worldOf, type XY } from "./map-view";
import { lowestProjectLayer } from "./maplibre-projects";
import type { MapSurface } from "./map-surface";
import { mapTooltip } from "./map-tooltip";
import { placeOverBox, standInLayer } from "./map-stand-ins";

export type OsmLine = {
  candidate: OsmCandidate;
  title: string;
  /** New, already covered by a project, or hidden by a moderator. */
  state: "new" | "exists" | "dismissed";
  /** The covering project's title. */
  match?: string;
};

export const osmSource = "osm-lines";
/** Global state: whether a candidate is picked, so the others step back. */
export const osmSelectingState = "osmSelecting";
export const osmLineWeight = (selected: boolean) => (selected ? 6 : 3.5);
export const osmHoverWeight = 5.5;
/** Proposed lines dotted: round dots spaced evenly at every zoom, in pixels. */
export const osmDots: [number, number] = [0.1, 7];
/** With one picked, the others step back to this. */
export const osmStepBack = 0.45;
/** A hidden candidate's line and casing. */
export const osmDismissed = { line: 0.45, casing: 0.4 };
/** The casing: in the base map's tone, wider than the line by this, all but opaque. */
export const osmCasing = { wider: 4, opacity: 0.9 };

/** The lowest of the candidates' layers. */
const lowestCandidateLayer = "osm-casing";
/**
 * The layer what's drawn beneath the candidates and the projects goes
 * under: the candidates' lowest while they're drawn (only in their mode),
 * else the projects'.
 */
export const beneathCandidates = (map: maplibregl.Map) =>
  map.getLayer(lowestCandidateLayer) ? lowestCandidateLayer : lowestProjectLayer;

/** The candidates' layers, their halo in the base map's tone. */
export function osmLayers(halo: string): maplibregl.LayerSpecification[] {
  const flag = (key: string): maplibregl.ExpressionSpecification => ["boolean", ["feature-state", key], false];
  // With one picked, the others step back.
  const stepBack: maplibregl.ExpressionSpecification = [
    "case",
    ["all", ["boolean", ["global-state", osmSelectingState], false], ["!", flag("s")]],
    osmStepBack,
    1,
  ];
  const dismissed = (on: number, off: number): maplibregl.ExpressionSpecification => [
    "case",
    ["get", "dismissed"],
    on,
    off,
  ];
  const weight: maplibregl.ExpressionSpecification = [
    "case",
    flag("s"),
    osmLineWeight(true),
    flag("h"),
    osmHoverWeight,
    osmLineWeight(false),
  ];
  const round = { "line-cap": "round", "line-join": "round" } as const;
  // Dotted lines, one layer for each width, so the dots keep their spacing.
  const dotted = (id: string, state: "normal" | "h" | "s", width: number): maplibregl.LayerSpecification => ({
    id,
    type: "line",
    source: osmSource,
    filter: ["==", ["get", "proposed"], true],
    layout: round,
    paint: {
      "line-color": ["get", "color"],
      "line-width": [
        "case",
        state === "s"
          ? flag("s")
          : state === "h"
            ? ["all", flag("h"), ["!", flag("s")]]
            : ["all", ["!", flag("h")], ["!", flag("s")]],
        width,
        0,
      ],
      "line-opacity": ["*", dismissed(osmDismissed.line, 1), stepBack],
      "line-dasharray": osmDots.map((length) => length / width),
    },
  });
  return [
    // Casings first, so no candidate's halo cuts through another's line.
    {
      id: lowestCandidateLayer,
      type: "line",
      source: osmSource,
      layout: round,
      paint: {
        "line-color": halo,
        "line-width": ["+", weight, osmCasing.wider],
        "line-opacity": ["*", dismissed(osmDismissed.casing, osmCasing.opacity), stepBack],
      },
    },
    {
      id: "osm-line",
      type: "line",
      source: osmSource,
      filter: ["==", ["get", "proposed"], false],
      layout: round,
      paint: {
        "line-color": ["get", "color"],
        "line-width": weight,
        "line-opacity": ["*", dismissed(osmDismissed.line, 1), stepBack],
      },
    },
    dotted("osm-dotted", "normal", osmLineWeight(false)),
    dotted("osm-dotted-hovered", "h", osmHoverWeight),
    dotted("osm-dotted-picked", "s", osmLineWeight(true)),
  ];
}

/** The candidates as the map's source holds them. */
export function osmFeatures(lines: OsmLine[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: lines.map(({ candidate, state }) => ({
      type: "Feature",
      geometry: {
        type: "MultiLineString",
        coordinates: candidate.lines.map((line) => line.map(([lat, lng]) => [lng, lat])),
      },
      properties: {
        id: candidate.id,
        color: osmColors[candidate.kind],
        proposed: candidate.status === "proposed",
        dismissed: state === "dismissed",
      },
    })),
  };
}

function osmTooltip({ candidate, title, match }: OsmLine, draw: boolean) {
  const tooltip = document.createElement("div");
  const heading = document.createElement("strong");
  heading.className = "block text-ui font-semibold";
  heading.textContent = title;
  const meta = document.createElement("span");
  meta.className = "mt-0.5 block text-xs text-muted";
  meta.textContent = [
    osmStatusLabels[candidate.status],
    osmModeLabels[candidate.mode],
    candidate.ref && formatRef(candidate.ref),
    formatLength(candidate.length),
  ]
    .filter(Boolean)
    .join(" · ");
  tooltip.append(heading, meta);
  if (match) {
    const exists = document.createElement("span");
    exists.className = "mt-0.5 block text-xs text-muted";
    exists.textContent = `Finnes: ${match}`;
    tooltip.append(exists);
  }
  if (draw) {
    const use = document.createElement("span");
    use.className = "mt-0.5 block text-xs text-muted";
    use.textContent = "Klikk for å bruke som trasé";
    tooltip.append(use);
  }
  return tooltip;
}

/** A candidate's state as it's drawn: picked (`s`), hovered (`h`). */
export type CandidateState = { s: boolean; h: boolean };

export type OsmCandidates = {
  /** What's under the pointer, and what a press or hover on one does. */
  pointer: Pointer<string>;
  /** States told afresh, after a style that came back new. */
  restate: () => void;
  /** Another candidate is picked. */
  select: (previous: string | null, next: string | null) => void;
  destroy: () => void;
};

/**
 * The candidates' stand-ins, hover and presses, for lines the map draws
 * (MapLibre's source, `osmFeatures`; or the own renderer, gl-candidates.ts),
 * told each one's state as it changes (`state`).
 */
export function osmCandidates(
  surface: MapSurface,
  lines: OsmLine[],
  options: {
    state: (id: string, state: CandidateState) => void;
    /** A drawing map: a press makes the line the drawing. */
    draw: boolean;
    /** The drawing's picked points: while there are any, clicks draw on over the lines. */
    picked: () => readonly number[];
    selected: () => string | null;
    onSelect: (id: string) => void;
  },
): OsmCandidates {
  const { draw } = options;
  const reach = window.matchMedia("(pointer: coarse)").matches ? 13 : 8;
  const tip = mapTooltip(surface, { className: "project-tooltip", opacity: 0.9 });
  const standIns = standInLayer(surface.container);
  const drawn = new Map<string, { item: OsmLine; world: XY[][]; box: ReturnType<typeof boxOf> }>();
  const press = (id: string) => {
    tip.hide();
    options.onSelect(id);
  };
  const buttons: [HTMLButtonElement, ReturnType<typeof boxOf>][] = [];
  for (const item of lines) {
    const world = item.candidate.lines.map((line) => line.map(worldOf));
    const box = boxOf(item.candidate.lines.flat());
    const standIn = document.createElement("button");
    standIn.type = "button";
    standIn.setAttribute("aria-label", item.title);
    standIn.setAttribute("data-osm-id", item.candidate.id);
    standIn.setAttribute("data-osm-hit", item.candidate.id);
    standIn.setAttribute("data-osm-state", item.state);
    standIn.addEventListener("click", () => press(item.candidate.id));
    standIns.append(standIn);
    buttons.push([standIn, box]);
    drawn.set(item.candidate.id, { item, world, box });
  }
  const layout = () => {
    const view = surface.view();
    for (const [button, box] of buttons) placeOverBox(view, button, box);
  };
  layout();
  surface.on("moveend", layout);

  let hovered: string | null = null;
  const state = (id: string) => ({ s: id === options.selected(), h: id === hovered });
  const setState = (id: string | null) => {
    if (id && drawn.has(id)) options.state(id, state(id));
  };
  const restate = () => {
    for (const id of drawn.keys()) setState(id);
  };
  restate();

  return {
    pointer: {
      at: (point) => {
        // While points are picked, clicks draw on over the lines rather
        // than take one as the drawing.
        if (draw && options.picked().length) return null;
        const view = surface.view();
        const at = worldAt(view, point);
        // The nearest within reach: where two run side by side, the first
        // there is took presses meant for the other.
        let near = reach / view.scale;
        let found: string | null = null;
        for (const [id, { world, box }] of drawn) {
          if (at[0] < box[0] - near || at[0] > box[2] + near || at[1] < box[1] - near || at[1] > box[3] + near) continue;
          for (const line of world) {
            const away = distanceToPath(at, line, false);
            if (away > near) continue;
            near = away;
            found = id;
          }
        }
        return found;
      },
      hover: (id, point) => {
        if (id !== hovered) {
          const previous = hovered;
          hovered = id;
          setState(previous);
          setState(id);
        }
        const entry = id ? drawn.get(id) : undefined;
        if (!id || !entry || !point || id === options.selected()) tip.hide();
        else tip.show(id, () => osmTooltip(entry.item, draw), surface.unproject(point));
      },
      press,
    },
    restate,
    select(previous, next) {
      setState(previous);
      setState(next);
      if (next) tip.hide();
    },
    destroy() {
      surface.off("moveend", layout);
      tip.remove();
      standIns.remove();
    },
  };
}
