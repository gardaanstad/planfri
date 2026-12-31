/**
 * The projects as the map's own renderer draws them: each the thing it's of,
 * as the map draws such a thing, in its status's colour (native-shapes.ts).
 * A road, a line and an area are tinted whole; one on something that's there
 * already is outlined, hollow, so nothing the map has is covered. Drawn in
 * the map, under its names, over what it has there. What each
 * layer draws of a project is also what the specs read off the map
 * (`drawnLayers` in tests/support.ts). MapLibre's fallback keeps the lines
 * and fills of before (maplibre-projects.ts).
 */
import { type Status, statuses } from "../lib/data";
import { isLongDone } from "../lib/time-travel";
import type { TransitLadder } from "../lib/transit";
import type { Rgba } from "./gl-map/gl";
import type { ProjectDot, ProjectStroke } from "./gl-map/shapes";
import { farUntil, type Size } from "./gl-map/sizes";
import { areaWeight, brighter, districtBand, type DotState, type Drawn, innerWidthOf, type ShapeState, Tier } from "./map-projects";
import { isAlongExisting, type LineOf, lineOf, nativeLine, newLine, outlineOf } from "./native-shapes";

/** What a layer draws of a project: the MapLibre layer's id, its place among them, lowest first, and its stroke or fill, or its dot. */
export type Draw<What> = { layer: string; at: number; draw: What };
type Stroke = Omit<ProjectStroke, "key">;

/** The map's own colours, for what a project's of: the ground names and signs stand on, a road's core, the ink of what runs on rails; and the keyboard's ring. */
export type Ink = { ground: Rgba; accent: Rgba; road: Rgba; rail: Record<"rail" | "metro" | "tram", Rgba> };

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

/** The strokes and fills a project's shape is drawn with as it stands, lowest first, each by the layer it's in. `year`: the one shown, null today. */
export function strokesOf(entry: PaintEntry, ink: Ink, year: number | null = null): Draw<Stroke>[] {
  const { drawn, shape } = entry;
  if (!drawn.kind || shape.tier === Tier.Hidden || isUnmarked(entry, year)) return [];
  return layersOf(entry)
    .filter(({ holds }) => holds(entry))
    .flatMap(farther)
    .map(({ id: layer, look, clear }) => {
      const { opacity, ...rest } = look(entry, ink);
      return {
        layer,
        at: layerAt.get(layer.replace(/-far$/, ""))!,
        draw: { fill: false, join: "round", cap: "round", width: 0, ...rest, ...strengthOf(drawn, shape.selected, opacity), ...(clear && { clear }) },
      };
    });
}

/** How wide a line is far out, by its status. */
const farWidth: Record<Status, number> = { proposed: 1.3, planned: 2.2, construction: 3, completed: 2 };
const farLadder = (status: Status, wider: number): TransitLadder => {
  const wide = farWidth[status] + wider;
  return [[4, wide * 0.85], [7, wide], [10, wide * 1.3]];
};
const farDashes: [number, number] = [3, 2.5];
/** Far out every line is one plain stretch of its colour, whatever it's of; what it is comes as that goes (`farUntil`). */
function farther(layer: Layer): Layer[] {
  const [, name] = /-(ground|lit|track|outline|casing|line)$/.exec(layer.id) ?? [];
  if (!name) return [layer];
  const near: Layer = { ...layer, look: (entry, ink) => {
    const look = layer.look(entry, ink);
    return { ...look, since: look.since ?? farUntil };
  } };
  if (name !== "outline" && name !== "line") return [near];
  return [{ id: `${layer.id}-far`, holds: layer.holds, look: farLook }, near];
}
function farLook(entry: PaintEntry, ink: Ink): ReturnType<Layer["look"]> {
  const { shape, drawn } = entry;
  const { status } = drawn.project;
  return {
    color: shape.focused ? ink.accent : colorOf(entry, shape.lit),
    opacity: 1,
    width: farLadder(status, shape.focused ? 2.5 : shape.emphasized ? 1.6 : 0),
    until: farUntil,
    ...(status === "proposed" && { dashes: farDashes, cap: "butt" as const }),
  };
}

/** How strong a stroke or dot is: open, at its own strength; else faded by its project's own, and stepped back while another's open. */
const strengthOf = (drawn: Drawn, selected: boolean, opacity: number) => (selected ? { opacity } : { opacity: opacity * drawn.fade, aside: opacity * 0.4 });

/** Layer by layer, lowest first, each layer's in the order given: as they're drawn. */
export function layered<What>(draws: Iterable<readonly Draw<What>[]>): Draw<What>[] {
  const layers: Draw<What>[][] = [];
  for (const own of draws) for (const draw of own) (layers[draw.at] ??= []).push(draw);
  return layers.flat();
}

const colorOf = ({ drawn }: PaintEntry, lit: boolean) => {
  const css = statuses[drawn.project.status].color;
  return rgbaOf(lit ? brighter(css) : css);
};

const kinds = new WeakMap<Drawn, { line: LineOf; outlined: boolean }>();
/** What a project's line is of, and whether it's outlined: on something that's there, or track being laid, which shows how far it's come. Read off it once. */
function kindOf(drawn: Drawn) {
  let kind = kinds.get(drawn);
  if (!kind) {
    const line = lineOf(drawn.project);
    const { status } = drawn.project;
    const outlined = line.is !== "other" && status !== "proposed" && (isAlongExisting(drawn.project) || (line.is === "rail" && status === "construction"));
    kinds.set(drawn, (kind = { line, outlined }));
  }
  return kind;
}

/** Long done and at rest, what's outlined is the map's own, with nothing drawn; it answers the pointer as before. */
const isUnmarked = ({ drawn, shape }: PaintEntry, year: number | null) =>
  drawn.kind === "line" && shape.tier === Tier.Base && !shape.focused && kindOf(drawn).outlined && isLongDone(drawn.project, year);

/** One layer of the projects' shapes: those it draws, and how. */
type Layer = {
  id: string;
  holds: (entry: PaintEntry) => boolean;
  /** At its full strength. Joins and caps are round unless it says. */
  look: (entry: PaintEntry, ink: Ink) => Pick<Stroke, "color" | "opacity"> & Partial<Stroke>;
  /** The map's names keep clear of it. */
  clear?: boolean;
};

/** Districts, under every other project: a soft band inside its edge, as the map draws a border. */
const districtLayers: Layer[] = [
  {
    id: "p-district-band",
    holds: () => true,
    look: (entry) => {
      const { emphasized, hovered } = entry.shape;
      return {
        color: colorOf(entry, false),
        opacity: districtBand(emphasized || hovered).opacity,
        join: "miter",
        cap: "butt",
        band: { cap: districtBand(emphasized).weight / 2, inner: innerWidthOf(entry.drawn.world) },
      };
    },
  },
  {
    id: "p-district-edge",
    holds: () => true,
    look: (entry, ink) => ({ color: entry.shape.focused ? ink.accent : colorOf(entry, false), width: entry.shape.focused ? focusRing : entry.shape.emphasized ? areaWeight(true) : 0.8, opacity: entry.shape.focused || entry.shape.emphasized ? 1 : 0.6 }),
  },
];

/** What isn't decided on is a thin broken line, where it would run. */
const broken: [number, number] = [4, 3.5];
/** Track as far as it's come: laid here and there, then most of it. */
const track: Partial<Record<Status, [number, number]>> = { planned: [2.5, 5], construction: [7, 4] };
/** A plan's few sleepers are too fine to be read farther out. */
const trackSince = [12.6, 13.4] as const;
/** How much of its status's colour an area takes, over what the map has there. */
const tint: Record<Status, number> = { proposed: 0.2, planned: 0.36, construction: 0.48, completed: 0.3 };
/** How firm the ring is round an area the keyboard's on, in the accent; a line is wider by as much as an outline is, on each side. */
const focusRing = 5;
const wider = (width: TransitLadder, by: number): TransitLadder => width.map(([zoom, at]) => [zoom, at + by]);

/** A tier's layers. */
function tierLayers(prefix: string, { emphasized, lit }: { emphasized: boolean; lit: boolean | "state" }): Layer[] {
  const statusOf = ({ drawn }: PaintEntry) => drawn.project.status;
  const layer = (name: string, kind: "area" | "line", only: (entry: PaintEntry) => boolean, look: Layer["look"]): Layer => ({
    id: `${prefix}-${name}`,
    holds: (entry) => entry.drawn.kind === kind && only(entry),
    look,
    // Of a status's line, solid; a proposal's light dashes let them through.
    clear: (name === "outline" || name === "line") && !prefix.startsWith("p-proposed"),
  });
  const color = (entry: PaintEntry, ink: Ink) => (entry.shape.focused ? ink.accent : colorOf(entry, lit === "state" ? entry.shape.lit : lit));
  const of = ({ drawn }: PaintEntry) => kindOf(drawn).line;
  const isOutlined = ({ drawn }: PaintEntry) => kindOf(drawn).outlined;
  const native = (entry: PaintEntry) => nativeLine(of(entry) as Parameters<typeof nativeLine>[0], statusOf(entry), emphasized || entry.shape.focused);
  const isProposal = (entry: PaintEntry) => statusOf(entry) === "proposed";
  const width = (entry: PaintEntry): Size => (isProposal(entry) ? (emphasized ? 2.6 : 1.6) : newLine(of(entry), emphasized));
  // It's the map's already, but in a year to come.
  const isNew = ({ drawn }: PaintEntry) => drawn.project.status !== "completed" || drawn.toCome;
  return [
    // An area is tinted, as the map tints what it's of, with a hairline to its shape as its buildings have; firmer as it's open or under the pointer.
    layer("fill", "area", () => true, (entry) => ({ fill: true, color: colorOf(entry, false), opacity: Math.min(0.7, tint[statusOf(entry)] + (emphasized || entry.shape.hovered || entry.shape.focused ? 0.16 : 0)) })),
    layer("edge", "area", () => true, (entry, ink) => {
      const firm = emphasized || entry.shape.focused;
      return { color: color(entry, ink), opacity: firm ? 1 : 0.6, width: entry.shape.focused ? focusRing : firm ? outlineOf(statusOf(entry), true) : 0.8, ...(isProposal(entry) && !firm && { dashes: broken, cap: "butt" as const }) };
    }),
    // Under an outline, the ground a railway to be lies on, and a road's own: pale, with what the map has there showing through, and gone where streets are drawn lane by lane.
    layer("ground", "line", (entry) => isOutlined(entry) && isNew(entry), (entry, ink) => ({
      color: of(entry).is === "road" ? ink.road : ink.ground,
      opacity: statusOf(entry) === "planned" ? 0.55 : 0.85,
      width: native(entry).inside,
      cap: "butt",
      until: of(entry).is === "road" ? [15.2, 16] : undefined,
    })),
    // Open or under the pointer, it fills with its status.
    layer("lit", "line", (entry) => (emphasized || entry.shape.focused) && isOutlined(entry), (entry) => ({ color: colorOf(entry, false), opacity: 0.32, width: native(entry).inside, cap: "butt" })),
    layer("track", "line", (entry) => of(entry).is === "rail" && isOutlined(entry) && isNew(entry), (entry, ink) => {
      const line = of(entry);
      return { color: line.is === "rail" && line.mode !== "ferry" && line.mode !== "cable" ? ink.rail[line.mode] : ink.rail.rail, opacity: 1, width: native(entry).core, dashes: track[statusOf(entry)], cap: "butt", since: statusOf(entry) === "planned" ? trackSince : undefined };
    }),
    layer("outline", "line", isOutlined, (entry, ink) => ({ color: color(entry, ink), opacity: 1, width: entry.shape.focused ? wider(native(entry).outside, 2) : native(entry).outside, inner: native(entry).inside, join: "miter", cap: "butt" })),
    // What's new is the road or the line itself, in its colour on the map's ground.
    layer("casing", "line", (entry) => !isOutlined(entry) && !isProposal(entry), (entry, ink) => ({ color: ink.ground, opacity: 0.85, width: wider(newLine(of(entry), emphasized), 2) })),
    layer("line", "line", (entry) => !isOutlined(entry), (entry, ink) => ({ color: color(entry, ink), opacity: 1, width: entry.shape.focused ? focusRing : width(entry), ...(isProposal(entry) && !entry.shape.focused && { dashes: broken, cap: "butt" as const }) })),
  ];
}

// Proposals beneath everything decided on, a hovered one just over them;
// open or hovered, over all the rest, and hovered, an alignment brightens.
const proposedLayers = tierLayers("p-proposed", { emphasized: false, lit: false });
const proposedUpLayers = tierLayers("p-proposed-up", { emphasized: true, lit: true });
const decidedLayers = tierLayers("p-decided", { emphasized: false, lit: false });
const upLayers = tierLayers("p-up", { emphasized: true, lit: "state" });
/** Each layer's place, lowest first. */
const layerAt = new Map([districtLayers, proposedLayers, proposedUpLayers, decidedLayers, upLayers].flat().map(({ id }, at) => [id, at]));

/** The layers a project's shape is drawn in. */
function layersOf({ drawn, shape }: PaintEntry) {
  if (drawn.kind === "district") return districtLayers;
  if (shape.tier === Tier.Top) return upLayers;
  if (drawn.project.status !== "proposed") return decidedLayers;
  return shape.tier === Tier.Raised ? proposedUpLayers : proposedLayers;
}

/** A dot is a disc of its status's colour on a thin rim of the map's ground, larger the more there is to see: its radius, and the rim's width outside it. */
export const disc: Record<Status, { radius: number; rim: number }> = {
  proposed: { radius: 3.5, rim: 1.25 },
  planned: { radius: 4.25, rim: 1.25 },
  construction: { radius: 5, rim: 1.5 },
  completed: { radius: 3.75, rim: 1.25 },
};
const grownBy = 2;

/** A project's dot as it stands, while it shows. */
export function dotOf(entry: PaintEntry, ink: Ink): Draw<ProjectDot>[] {
  const { drawn, dot, appear } = entry;
  if (dot.tier === Tier.Hidden) return [];
  const { radius, rim } = disc[drawn.project.status];
  const up = dot.tier === Tier.Top;
  return [
    {
      layer: up ? "p-dot-up" : "p-dot",
      at: up ? 1 : 0,
      draw: {
        x: drawn.anchor[0],
        y: drawn.anchor[1],
        color: colorOf(entry, dot.lit),
        ...strengthOf(drawn, dot.selected, appear),
        radius: radius + (dot.grown || dot.lit ? grownBy : 0),
        strokeColor: dot.focused ? ink.accent : ink.ground,
        strokeWidth: dot.focused ? 3.5 : rim + (dot.grown ? 0.6 : 0),
      },
    },
  ];
}
