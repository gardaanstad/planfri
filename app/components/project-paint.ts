/**
 * The projects as the map's own renderer draws them: the layers MapLibre
 * draws from maplibre-projects.ts (`projectLayers`), the same ids in the same
 * order with the same filters and paint, evaluated here for each project's
 * state rather than read from style expressions. What each layer draws of
 * a project is also what the specs read off the map (`drawnLayers` in
 * tests/support.ts), so the two engines answer alike.
 */
import { statuses } from "../lib/data";
import type { Rgba } from "./gl-map/gl";
import type { ProjectDot, ProjectStroke } from "./gl-map/shapes";
import {
  areaDots,
  areaWeight,
  bandWeight,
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
  roadCore,
  type ShapeState,
  Tier,
} from "./map-projects";

/** What a layer draws of a project: the MapLibre layer's id, the project's, and its stroke or fill, or its dot. */
type Draw<What> = { layer: string; id: string; draw: What };
type Stroke = Omit<ProjectStroke, "key">;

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
  const strokes: Draw<Stroke>[] = [];
  const dots: Draw<ProjectDot>[] = [];
  const shapes = entries.filter((entry) => entry.drawn.kind && entry.shape.tier !== Tier.Hidden);
  for (const { id: layer, holds, look } of shapeLayers)
    for (const entry of shapes) {
      if (!holds(entry)) continue;
      const { drawn, shape } = entry;
      const draw: Stroke = { fill: false, join: "round", cap: "round", ...look(entry, fadeOf(drawn, shape.selected, selecting), ink) };
      // Nothing at no width or opacity, as MapLibre draws nothing there.
      if (draw.opacity > 0 && (draw.fill || draw.width > 0 || draw.band)) strokes.push({ layer, id: drawn.project.id, draw });
    }
  for (const [layer, tier] of [["p-dot", Tier.Base], ["p-dot-up", Tier.Top]] as const)
    for (const entry of entries) if (entry.dot.tier === tier) dots.push({ layer, id: entry.drawn.project.id, draw: dotOf(entry, selecting, ink) });
  return { strokes, dots };
}

/** Open, at full strength; else stepped back for another open one, or by its own. */
const fadeOf = (drawn: Drawn, selected: boolean, selecting: boolean) => (selected ? 1 : selecting ? 0.4 : drawn.fade);

const colorOf = ({ drawn }: PaintEntry, lit: boolean) => {
  const css = statuses[drawn.project.status].color;
  return rgbaOf(lit ? brighter(css) : css);
};

/** One of MapLibre's layers for the projects' shapes (maplibre-projects.ts's `projectLayers`): those it draws, and how. */
type Layer = {
  id: string;
  holds: (entry: PaintEntry) => boolean;
  /** `fade`: how far the project is stepped back. Joins and caps are round unless it says. */
  look: (entry: PaintEntry, fade: number, ink: Ink) => Pick<Stroke, "color" | "opacity" | "width"> & Partial<Stroke>;
};

/** The keyboard's ring: what has focus draws its own line in the accent, 5px wide, its dashes as much longer. */
const ringed = ({ shape }: PaintEntry, ink: Ink, color: Rgba, width: number, dashes?: string) => ({
  color: shape.focused ? ink.accent : color,
  width: shape.focused ? 5 : width,
  ...(dashes && { dashes: dashesOf(dashes, shape.focused ? 5 / width : 1) }),
});

/** Districts, under every other project: a soft band inside its edge. */
const districtLayers: Layer[] = [
  {
    id: "p-district-band",
    holds: ({ drawn }) => drawn.kind === "district",
    look: (entry, fade) => {
      const { emphasized, hovered } = entry.shape;
      return {
        color: colorOf(entry, false),
        opacity: fade * districtBand(emphasized || hovered).opacity,
        width: 0,
        join: "miter",
        cap: "butt",
        band: { cap: districtBand(emphasized).weight / 2, inner: innerWidthOf(entry.drawn.world) },
      };
    },
  },
  {
    id: "p-district-edge",
    holds: ({ drawn }) => drawn.kind === "district",
    look: (entry, opacity, ink) => ({ ...ringed(entry, ink, colorOf(entry, false), areaWeight(entry.shape.emphasized)), opacity }),
  },
];

/** A tier's layers (maplibre-projects.ts's `tier`), for the proposals in it, those decided on, or both. */
function tierLayers(prefix: string, tier: Tier, { proposals, decided, emphasized, lit }: { proposals: boolean; decided: boolean; emphasized: boolean; lit: boolean | "state" }): Layer[] {
  const isProposal = ({ drawn }: PaintEntry) => drawn.project.status === "proposed";
  const layer = (name: string, kind: "area" | "line", only: (entry: PaintEntry) => boolean, look: Layer["look"]): Layer => ({
    id: `${prefix}-${name}`,
    holds: (entry) => entry.shape.tier === tier && entry.drawn.kind === kind && (isProposal(entry) ? proposals : decided) && only(entry),
    look,
  });
  const any = () => true;
  const isDecided = (entry: PaintEntry) => !isProposal(entry);
  const mode = ({ drawn }: PaintEntry) => lineMode(drawn.project);
  const edge = (entry: PaintEntry, ink: Ink, dashes?: string) => ringed(entry, ink, colorOf(entry, false), areaWeight(emphasized), dashes);
  const lineColor = (entry: PaintEntry) => colorOf(entry, lit === "state" ? entry.shape.lit : lit);
  const band = (entry: PaintEntry) => bandWeight(entry.drawn.project, emphasized);
  return [
    layer("fill", "area", any, (entry, fade) => ({
      fill: true,
      color: colorOf(entry, false),
      opacity: entry.shape.focused ? 0.4 : (entry.shape.hovered ? 0.3 : emphasized ? 0.34 : 0.2) * fade,
      width: 0,
    })),
    layer("edge", "area", isDecided, (entry, opacity, ink) => ({ ...edge(entry, ink), opacity })),
    layer("edge-dotted", "area", isProposal, (entry, opacity, ink) => ({ ...edge(entry, ink, areaDots), opacity })),
    layer("casing", "line", any, (entry, fade, ink) => ({ color: ink.halo, opacity: 0.95 * fade, width: band(entry) + 4 })),
    layer("line-dashed", "line", isProposal, (entry, opacity, ink) => ({ ...ringed(entry, ink, lineColor(entry), lineWeight(emphasized), proposedDashes), opacity, cap: "butt" })),
    layer("line", "line", isDecided, (entry, opacity, ink) => ({ ...ringed(entry, ink, lineColor(entry), band(entry)), opacity })),
    layer("road", "line", (entry) => mode(entry) === "road", (_, opacity, ink) => ({ color: ink.halo, opacity, width: roadCore(emphasized), cap: "butt" })),
    layer("rail", "line", (entry) => mode(entry) === "rail", (_, opacity, ink) => ({ color: ink.halo, opacity, width: railInlay(emphasized), dashes: dashesOf(railDashes), cap: "butt" })),
  ];
}

/** Lowest first. */
const shapeLayers: Layer[] = [
  ...districtLayers,
  // Proposals beneath everything decided on, a hovered one just over them.
  ...tierLayers("p-proposed", Tier.Base, { proposals: true, decided: false, emphasized: false, lit: false }),
  ...tierLayers("p-proposed-up", Tier.Raised, { proposals: true, decided: false, emphasized: true, lit: true }),
  ...tierLayers("p-decided", Tier.Base, { proposals: false, decided: true, emphasized: false, lit: false }),
  // Open or hovered, over all the rest; hovered, an alignment brightens.
  ...tierLayers("p-up", Tier.Top, { proposals: true, decided: true, emphasized: true, lit: "state" }),
];

/** A dot as its tier's circle layer draws it. */
function dotOf(entry: PaintEntry, selecting: boolean, ink: Ink): ProjectDot {
  const { drawn, dot, appear } = entry;
  const fade = fadeOf(drawn, dot.selected, selecting);
  return {
    x: drawn.anchor[0],
    y: drawn.anchor[1],
    color: colorOf(entry, dot.lit),
    opacity: (dot.focused ? 0.4 : fade) * appear,
    // The 2px halo straddles the edge, as an outline does; focused, 5px in the accent.
    radius: dotRadius(dot.grown) - (dot.focused ? 2.5 : 1),
    strokeColor: dot.focused ? ink.accent : ink.halo,
    strokeOpacity: fade * appear,
    strokeWidth: dot.focused ? 5 : 2,
  };
}
