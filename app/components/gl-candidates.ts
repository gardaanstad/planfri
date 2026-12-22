/**
 * OpenStreetMap's candidates as the map's own renderer draws them (gl-map/),
 * beneath the projects, as MapLibre's layers for them draw them
 * (map-osm.ts's `osmLayers`): every candidate's casing in the base map's
 * tone first, so no halo cuts through another's line; then the lines, solid,
 * or dotted where proposed, wider while hovered or picked; with one picked,
 * the others step back. Changes are drawn once a task at most.
 */
import { osmColors } from "../lib/osm-candidates";
import type { GlMap } from "./gl-map/gl-map";
import type { ProjectStroke } from "./gl-map/shapes";
import {
  type CandidateState,
  osmCasing,
  osmDismissed,
  osmDots,
  osmHoverWeight,
  type OsmLine,
  osmLineWeight,
  osmStepBack,
} from "./map-osm";
import { worldOf } from "./map-view";
import type { Rgba } from "./gl-map/gl";
import { rgbaOf } from "./project-paint";

export type GlCandidates = {
  /** A candidate's state, as the candidates' pointer tells it (map-osm.ts). */
  state: (id: string, state: CandidateState) => void;
  /** A candidate is picked: the others step back. */
  setSelecting: (on: boolean) => void;
  /** The base map's tone changed: the casings' colour. */
  setHalo: (halo: Rgba) => void;
  /** Points along a candidate's lines, in world pixels, for specs to press it at. */
  pointsOf: (id: string) => [number, number][];
  /** Draws them no more. */
  remove: () => void;
};

const unpicked: CandidateState = { s: false, h: false };

export function glCandidates(map: GlMap, lines: OsmLine[], initialHalo: Rgba): GlCandidates {
  let halo = initialHalo;
  let selecting = false;
  let removed = false;
  const states = new Map<string, CandidateState>();
  // Each candidate's lines, as the renderer keeps them.
  const parts = lines.map((line) => ({
    line,
    color: rgbaOf(osmColors[line.candidate.kind]),
    keys: line.candidate.lines.map((_, index) => `osm:${line.candidate.id}:${index}`),
  }));
  map.setGeometries(
    "candidates",
    parts.flatMap(({ line, keys }) =>
      line.candidate.lines.map((points, index) => ({ key: keys[index], area: false, points: points.flatMap((point) => worldOf(point)) })),
    ),
  );

  let queued = false;
  const draw = () => {
    queued = false;
    if (removed || !map.surface.alive()) return;
    const strokes: ProjectStroke[] = [];
    const add = (keys: string[], stroke: Omit<ProjectStroke, "key" | "fill" | "join" | "cap">) => {
      for (const key of keys) strokes.push({ key, fill: false, join: "round", cap: "round", ...stroke });
    };
    const shown = parts.map((part) => {
      const state = states.get(part.line.candidate.id) ?? unpicked;
      return {
        ...part,
        state,
        weight: state.s ? osmLineWeight(true) : state.h ? osmHoverWeight : osmLineWeight(false),
        stepBack: selecting && !state.s ? osmStepBack : 1,
        dismissed: part.line.state === "dismissed",
        proposed: part.line.candidate.status === "proposed",
      };
    });
    for (const { keys, weight, stepBack, dismissed } of shown)
      add(keys, { color: halo, width: weight + osmCasing.wider, opacity: (dismissed ? osmDismissed.casing : osmCasing.opacity) * stepBack });
    for (const { keys, color, weight, stepBack, dismissed, proposed } of shown)
      if (!proposed) add(keys, { color, width: weight, opacity: (dismissed ? osmDismissed.line : 1) * stepBack });
    // Dotted, each width a layer of its own in MapLibre's: the picked over the hovered over the rest.
    const dotted = (wanted: (state: CandidateState) => boolean) => {
      for (const { keys, color, weight, stepBack, dismissed, proposed, state } of shown)
        if (proposed && wanted(state)) add(keys, { color, width: weight, opacity: (dismissed ? osmDismissed.line : 1) * stepBack, dashes: osmDots });
    };
    dotted((state) => !state.h && !state.s);
    dotted((state) => state.h && !state.s);
    dotted((state) => state.s);
    map.setDraws("candidates", strokes, []);
  };
  const redraw = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(draw);
  };
  draw();

  return {
    state(id, state) {
      states.set(id, state);
      redraw();
    },
    setSelecting(on) {
      if (on === selecting) return;
      selecting = on;
      redraw();
    },
    setHalo(next) {
      halo = next;
      redraw();
    },
    pointsOf(id) {
      const part = parts.find(({ line }) => line.candidate.id === id);
      if (!part) return [];
      // Its points, and points between them along its lines.
      const points: [number, number][] = [];
      for (const line of part.line.candidate.lines)
        line.forEach((point, index) => {
          const a = worldOf(point);
          points.push(a);
          const next = line[index + 1];
          if (!next) return;
          const b = worldOf(next);
          for (const t of [0.5, 0.25, 0.75]) points.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        });
      return points;
    },
    remove() {
      removed = true;
      map.setDraws("candidates", [], []);
      map.setGeometries("candidates", []);
    },
  };
}
