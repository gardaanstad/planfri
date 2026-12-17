/**
 * The projects as the map's own renderer draws them: the layers MapLibre
 * draws from map-projects.ts (`projectLayers`), the same ids in the same
 * order with the same filters and paint, evaluated here for each project's
 * state rather than read from style expressions. What each layer draws of
 * a project is also what the specs read off the map (`drawnLayers` in
 * tests/support.ts), so the two engines answer alike.
 */
import { statuses } from "../lib/data";
import type { Band } from "./gl-map/band";
import {
  areaDots,
  areaWeight,
  brighter,
  districtBand,
  type DotState,
  dotRadius,
  type Drawn,
  innerWidthOf,
  lineMode,
  lineWeight,
  proposedDashes,
  railDashes,
  railInlay,
  railWeight,
  roadCore,
  roadWeight,
  type ShapeState,
  Tier,
} from "./map-projects";

/** A colour, each part from 0 to 1, alpha not multiplied in. */
export type Rgba = [number, number, number, number];

/** A stroke or fill of one project's shape, as one of MapLibre's layers draws it. */
export type StrokeDraw = {
  /** The MapLibre layer's id. */
  layer: string;
  id: string;
  fill: boolean;
  color: Rgba;
  opacity: number;
  /** A line's width, in CSS pixels; a district band's follows the zoom (`band`). */
  width: number;
  dashes?: [number, number];
  join: "round" | "miter";
  cap: "round" | "butt";
  /** A district's band, its width and offset inward following the zoom. */
  band?: Band;
};

/** A project's dot, as MapLibre's circle layers draw it: a disc ringed by its stroke. */
export type DotDraw = {
  layer: string;
  id: string;
  /** Its place in world pixels at zoom 0. */
  x: number;
  y: number;
  color: Rgba;
  opacity: number;
  radius: number;
  strokeColor: Rgba;
  strokeOpacity: number;
  strokeWidth: number;
};

/** The base map's tone that halos, casings and inlays are drawn in, and the keyboard's ring. */
export type Ink = { halo: Rgba; accent: Rgba };

/** A project as drawn, with its state. */
export type PaintEntry = { drawn: Drawn; shape: ShapeState; dot: DotState; appear: number };

const parsed = new Map<string, Rgba>();
/** A CSS colour as the projects use them: `#rrggbb` or `hsl(h s% l%)` (`brighter`). */
export function rgbaOf(css: string): Rgba {
  let rgba = parsed.get(css);
  if (rgba) return rgba;
  if (css.startsWith("#")) rgba = [1, 3, 5].map((at) => parseInt(css.slice(at, at + 2), 16) / 255).concat(1) as Rgba;
  else {
    // As CSS (and MapLibre's parser) reads hsl().
    const [h, s, l] = (css.match(/[\d.]+/g) ?? ["0", "0", "0"]).map(Number);
    const hue = (((h % 360) + 360) % 360) / 360;
    const sat = s / 100;
    const light = l / 100;
    const m2 = light <= 0.5 ? light * (sat + 1) : light + sat - light * sat;
    const m1 = light * 2 - m2;
    const channel = (x: number) => {
      const t = x < 0 ? x + 1 : x > 1 ? x - 1 : x;
      if (t * 6 < 1) return m1 + (m2 - m1) * t * 6;
      if (t * 2 < 1) return m2;
      if (t * 3 < 2) return m1 + (m2 - m1) * (2 / 3 - t) * 6;
      return m1;
    };
    rgba = [channel(hue + 1 / 3), channel(hue), channel(hue - 1 / 3), 1];
  }
  parsed.set(css, rgba);
  return rgba;
}

/**
 * A pattern's dashes in CSS pixels at a width: MapLibre measures dashes in
 * line widths, so a line drawn wider than its pattern's (the keyboard's
 * ring) has them longer by as much.
 */
const dashesOf = (pattern: string, scale = 1): [number, number] => {
  const [on, off] = pattern.split(",").map(Number);
  return [on * scale, off * scale];
};

/**
 * Every layer's strokes and fills for the projects, lowest first, and their
 * dots over them, as MapLibre draws them: layer by layer, each layer's
 * projects in the order given (stacked by status).
 */
export function projectDraws(entries: readonly PaintEntry[], selecting: boolean, ink: Ink) {
  const strokes: StrokeDraw[] = [];
  const dots: DotDraw[] = [];
  const shapes = entries.filter((entry) => entry.drawn.kind && entry.shape.tier !== Tier.Hidden);
  for (const layer of shapeLayers) for (const entry of shapes) layer(entry, selecting, ink, strokes);
  const shown = entries.filter((entry) => entry.dot.tier !== Tier.Hidden);
  for (const tier of [Tier.Base, Tier.Top] as const)
    for (const entry of shown) if (entry.dot.tier === tier) dots.push(dotDraw(entry, selecting, ink, tier === Tier.Top ? "p-dot-up" : "p-dot"));
  return { strokes, dots };
}

/** Open, at full strength; else stepped back for another open one, or by its own. */
const fadeOf = ({ drawn, shape }: PaintEntry, selecting: boolean) =>
  shape.selected ? 1 : selecting ? 0.4 : drawn.fade;

type Layer = (entry: PaintEntry, selecting: boolean, ink: Ink, out: StrokeDraw[]) => void;

const colorOf = (entry: PaintEntry, lit: boolean) => {
  const css = statuses[entry.drawn.project.status].color;
  return rgbaOf(lit ? brighter(css) : css);
};

/** The layers' strokes and fills, lowest first (map-projects.ts's `projectLayers`). */
const shapeLayers: Layer[] = (() => {
  const layers: Layer[] = [];
  const push = (out: StrokeDraw[], draw: StrokeDraw) => {
    // Nothing at no width or opacity, as MapLibre draws nothing there.
    if (draw.opacity <= 0 || (!draw.fill && draw.width <= 0 && !draw.band)) return;
    out.push(draw);
  };
  // Districts, under every other project: a soft band inside its edge.
  layers.push((entry, selecting, _ink, out) => {
    const { drawn, shape } = entry;
    if (drawn.kind !== "district") return;
    const cap = districtBand(shape.emphasized).weight / 2;
    push(out, {
      layer: "p-district-band",
      id: drawn.project.id,
      fill: false,
      color: colorOf(entry, false),
      opacity: fadeOf(entry, selecting) * (shape.emphasized || shape.hovered ? 0.3 : 0.2),
      width: 0,
      join: "miter",
      cap: "butt",
      band: { cap, inner: innerWidthOf(drawn.world) },
    });
  });
  layers.push((entry, selecting, ink, out) => {
    const { drawn, shape } = entry;
    if (drawn.kind !== "district") return;
    push(out, {
      layer: "p-district-edge",
      id: drawn.project.id,
      fill: false,
      color: shape.focused ? ink.accent : colorOf(entry, false),
      opacity: fadeOf(entry, selecting),
      width: shape.focused ? 5 : areaWeight(shape.emphasized),
      join: "round",
      cap: "round",
    });
  });
  // A tier of projects (map-projects.ts's `tier`).
  const tier = (prefix: string, tierOf: Tier, holds: "proposed" | "decided" | "both", emphasized: boolean, lit: boolean | "state") => {
    const holdsIt = (entry: PaintEntry) => {
      if (entry.drawn.kind === "district" || entry.shape.tier !== tierOf) return false;
      const proposed = entry.drawn.project.status === "proposed";
      return holds === "both" || (holds === "proposed") === proposed;
    };
    const litOf = (entry: PaintEntry) => (lit === "state" ? entry.shape.lit : lit);
    const has = (proposal: boolean) => holds === "both" || (holds === "proposed") === proposal;
    layers.push((entry, selecting, _ink, out) => {
      if (!holdsIt(entry) || entry.drawn.kind !== "area") return;
      const { shape } = entry;
      const fade = fadeOf(entry, selecting);
      push(out, {
        layer: `${prefix}-fill`,
        id: entry.drawn.project.id,
        fill: true,
        color: colorOf(entry, false),
        opacity: shape.focused ? 0.4 : shape.hovered ? 0.3 * fade : (emphasized ? 0.34 : 0.2) * fade,
        width: 0,
        join: "round",
        cap: "round",
      });
    });
    for (const dotted of [false, true].filter(has))
      layers.push((entry, selecting, ink, out) => {
        if (!holdsIt(entry) || entry.drawn.kind !== "area" || (entry.drawn.project.status === "proposed") !== dotted) return;
        push(out, {
          layer: `${prefix}-edge${dotted ? "-dotted" : ""}`,
          id: entry.drawn.project.id,
          fill: false,
          color: entry.shape.focused ? ink.accent : colorOf(entry, false),
          opacity: fadeOf(entry, selecting),
          width: entry.shape.focused ? 5 : areaWeight(emphasized),
          ...(dotted && { dashes: dashesOf(areaDots, entry.shape.focused ? 5 / areaWeight(emphasized) : 1) }),
          join: "round",
          cap: "round",
        });
      });
    const mode = (entry: PaintEntry) => lineMode(entry.drawn.project) ?? "plain";
    const byMode = (entry: PaintEntry, road: number, rail: number, plain: number) => {
      const of = mode(entry);
      return of === "road" ? road : of === "rail" ? rail : plain;
    };
    layers.push((entry, selecting, ink, out) => {
      if (!holdsIt(entry) || entry.drawn.kind !== "line") return;
      push(out, {
        layer: `${prefix}-casing`,
        id: entry.drawn.project.id,
        fill: false,
        color: ink.halo,
        opacity: 0.95 * fadeOf(entry, selecting),
        width: byMode(entry, roadWeight(emphasized) + 4, railWeight(emphasized) + 4, lineWeight(emphasized) + 4),
        join: "round",
        cap: "round",
      });
    });
    if (has(true))
      layers.push((entry, selecting, ink, out) => {
        if (!holdsIt(entry) || entry.drawn.kind !== "line" || entry.drawn.project.status !== "proposed") return;
        push(out, {
          layer: `${prefix}-line-dashed`,
          id: entry.drawn.project.id,
          fill: false,
          color: entry.shape.focused ? ink.accent : colorOf(entry, litOf(entry)),
          opacity: fadeOf(entry, selecting),
          width: entry.shape.focused ? 5 : lineWeight(emphasized),
          dashes: dashesOf(proposedDashes, entry.shape.focused ? 5 / lineWeight(emphasized) : 1),
          join: "round",
          cap: "butt",
        });
      });
    if (!has(false)) return;
    layers.push((entry, selecting, ink, out) => {
      if (!holdsIt(entry) || entry.drawn.kind !== "line" || entry.drawn.project.status === "proposed") return;
      push(out, {
        layer: `${prefix}-line`,
        id: entry.drawn.project.id,
        fill: false,
        color: entry.shape.focused ? ink.accent : colorOf(entry, litOf(entry)),
        opacity: fadeOf(entry, selecting),
        width: entry.shape.focused ? 5 : byMode(entry, roadWeight(emphasized), railWeight(emphasized), lineWeight(emphasized)),
        join: "round",
        cap: "round",
      });
    });
    layers.push((entry, selecting, ink, out) => {
      if (!holdsIt(entry) || mode(entry) !== "road") return;
      push(out, {
        layer: `${prefix}-road`,
        id: entry.drawn.project.id,
        fill: false,
        color: ink.halo,
        opacity: fadeOf(entry, selecting),
        width: roadCore(emphasized),
        join: "round",
        cap: "butt",
      });
    });
    layers.push((entry, selecting, ink, out) => {
      if (!holdsIt(entry) || mode(entry) !== "rail") return;
      push(out, {
        layer: `${prefix}-rail`,
        id: entry.drawn.project.id,
        fill: false,
        color: ink.halo,
        opacity: fadeOf(entry, selecting),
        width: railInlay(emphasized),
        dashes: dashesOf(railDashes),
        join: "round",
        cap: "butt",
      });
    });
  };
  // Proposals beneath everything decided on, a hovered one just over them.
  tier("p-proposed", Tier.Base, "proposed", false, false);
  tier("p-proposed-up", Tier.Raised, "proposed", true, true);
  tier("p-decided", Tier.Base, "decided", false, false);
  // Open or hovered, over all the rest; hovered, an alignment brightens.
  tier("p-up", Tier.Top, "both", true, "state");
  return layers;
})();

/** A dot as its tier's circle layer draws it. */
function dotDraw(entry: PaintEntry, selecting: boolean, ink: Ink, layer: string): DotDraw {
  const { drawn, dot, appear } = entry;
  const fade = dot.selected ? 1 : selecting ? 0.4 : drawn.fade;
  return {
    layer,
    id: drawn.project.id,
    x: drawn.anchor[0],
    y: drawn.anchor[1],
    color: colorOf(entry, dot.lit),
    opacity: (dot.focused ? 0.4 : fade) * appear,
    // The 2px halo straddles the edge, as an outline does; focused, 5px in the accent.
    radius: dot.focused ? dotRadius(dot.grown) - 2.5 : dotRadius(dot.grown) - 1,
    strokeColor: dot.focused ? ink.accent : ink.halo,
    strokeOpacity: fade * appear,
    strokeWidth: dot.focused ? 5 : 2,
  };
}
