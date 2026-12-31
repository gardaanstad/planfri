/**
 * The projects on the map, whichever engine draws them: their look, by kind
 * and status; where each lies in world pixels; the state it's drawn in; and
 * what lies under the pointer, found from their points in the order the
 * layers draw them. MapLibre's layers are in maplibre-projects.ts, the own
 * renderer's draws in project-paint.ts.
 */
import {
  dotZoomOf,
  isDistrict,
  isDot,
  isDotAt,
  lineMidpoint,
  type ListProject,
  type Point,
  type Status,
  transportMode,
} from "../lib/data";
import { distinct, groundLine, smoothed } from "../lib/street-line";
import { isUncertain, isYetToCome } from "../lib/time-travel";
import { type Box, distanceToPath, innerWidth, insideRing, worldOf, type XY } from "./map-view";
import { lineOf } from "./native-shapes";

// ---------------------------------------------------------------------------
// The look, in CSS pixels, as MapLibre's fallback draws it, whatever a line
// is of over the map; the map's own renderer draws projects in it, as the
// roads, railways and buildings they are (native-shapes.ts, project-paint.ts).

/** An alignment's width; open or hovered, heavier. */
export const lineWeight = (emphasized: boolean) => (emphasized ? 5 : 3.5);
/** Every area's edge, a district's too: a thin line. */
export const areaWeight = (emphasized: boolean) => (emphasized ? 2 : 1.25);
/**
 * Once decided on, a line's shape says its kind and its colour its status.
 * A road is a double line, its status colour either side of a core in the
 * base map's tone; a railway, metro or tramway a band of its colour with
 * short dashes in that tone down its middle, as maps draw railways; anything
 * else a plain line. Each over a soft casing in the map's tone.
 */
export const roadWeight = (emphasized: boolean) => (emphasized ? 9.5 : 8);
export const railWeight = (emphasized: boolean) => (emphasized ? 6.5 : 5);
export const roadCore = (emphasized: boolean) => roadWeight(emphasized) - 4.5;
export const railInlay = (emphasized: boolean) => railWeight(emphasized) - 3;
/** A railway's dashes, a little longer than the band is wide. */
export const railDashes = "6, 5";
/**
 * A proposal's line is dashed in its neutral grey, whatever its kind:
 * plainer and quieter than a line decided on. Square ends, so the dashes
 * are as long as they say.
 */
export const proposedDashes = "7, 5";
/** A proposed area's edge is dotted; round caps add the width to each dot. */
export const areaDots = "3, 9";
/** A dot's radius, its 2px halo straddling the edge; open or its card hovered, larger. */
export const dotRadius = (grown: boolean) => (grown ? 8 : 6);
/** A district's soft band inside its boundary. */
export const districtBand = (emphasized: boolean) => ({
  weight: emphasized ? 20 : 14,
  opacity: emphasized ? 0.3 : 0.2,
});
/** The width of an alignment's band as drawn, by its kind. */
export function bandWeight(project: ListProject, emphasized: boolean) {
  if (isDistrict(project) || project.geometryType !== "line") return areaWeight(emphasized);
  const mode = lineMode(project);
  return mode === "road"
    ? roadWeight(emphasized)
    : mode === "rail"
      ? railWeight(emphasized)
      : lineWeight(emphasized);
}

/** A line's kind, once decided on: a proposal is drawn plain. */
export const lineMode = (project: ListProject) =>
  project.geometryType === "line" && project.status !== "proposed"
    ? transportMode(project.categories)
    : null;

/** A status colour a little more vivid, for an alignment under the pointer; one per status. */
const brightened = new Map<string, string>();
export const brighter = (hex: string) => {
  let bright = brightened.get(hex);
  if (bright === undefined) brightened.set(hex, (bright = brighten(hex)));
  return bright;
};
const brighten = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const h =
    d === 0
      ? 0
      : max === r
        ? ((g - b) / d + 6) % 6
        : max === g
          ? (b - r) / d + 2
          : (r - g) / d + 4;
  return `hsl(${Math.round(h * 60)} ${Math.round(Math.min(1, s + 0.25) * 100)}% ${Math.round(Math.min(1, l + 0.04) * 100)}%)`;
};

/** Lower to higher: what's being built lies over what's planned, then built, then proposed. */
export const statusStack: Record<Status, number> = {
  proposed: 0,
  completed: 1,
  planned: 2,
  construction: 3,
};

/**
 * How far a project steps back: proposed ones, shelved ones further, and in
 * Tidsreise one whose status that year can't be told furthest. With a
 * project open, all the others step back alike (`selectingState`).
 */
function fadeOf(project: ListProject) {
  if (isUncertain(project)) return 0.3;
  if (project.status !== "proposed") return 1;
  return project.shelved ? 0.32 : 0.6;
}

// ---------------------------------------------------------------------------
// The data.

/** How far off its points a line's bends may be rounded, and how far to each side of one, in metres: they're drawn by points some hundred metres apart, which a road goes by in one curve. */
const [offPoints, sweep] = [5, 160];
/** A road's or a railway's line in one curve, its first point and last as they are. */
const swept = (line: readonly Point[]): XY[] => smoothed(groundLine(distinct(line)), offPoints, undefined, [], undefined, sweep, 0.09).points;

export type ShapeKind = "line" | "area" | "district";

/**
 * A project as the map knows it: its points in world pixels, for finding and
 * grouping it. Each part is worked out as it's first asked for: far out a
 * project is a dot or in a group, and most are never seen closer.
 */
export class Drawn {
  /** Its drawn shape, if it has one: a programme's line and a dot on an address have none. */
  readonly kind: ShapeKind | null;
  constructor(readonly project: ListProject) {
    const line = project.geometryType === "line";
    const enough = line ? project.geometry.length > 1 : project.geometry.length > 2;
    this.kind = !enough || isDot(project) ? null : isDistrict(project) ? "district" : line ? "line" : "area";
  }
  private heldWorld?: XY[];
  /** The shape's points, in world pixels at zoom 0; a road's or a railway's bends rounded, as it'll lie. */
  get world(): XY[] {
    return (this.heldWorld ??= !this.kind ? [] : this.kind === "line" && lineOf(this.project).is !== "other" ? swept(this.project.geometry) : this.project.geometry.map(worldOf));
  }
  private heldBox?: Box | null;
  /** Their extent. */
  get box() {
    if (this.heldBox !== undefined) return this.heldBox;
    if (!this.kind) return (this.heldBox = null);
    let south = Infinity;
    let west = Infinity;
    let north = -Infinity;
    let east = -Infinity;
    for (const point of this.project.geometry) {
      const lat = point[0];
      const lng = point[1];
      if (lat < south) south = lat;
      if (lng < west) west = lng;
      if (lat > north) north = lat;
      if (lng > east) east = lng;
    }
    // The world keeps the order of what it's given: its corners are the points' own.
    return (this.heldBox = [...worldOf([north, west]), ...worldOf([south, east])]);
  }
  private heldDot?: Point;
  /** Where its dot sits, and where it groups. */
  get dot() {
    const { geometryType, geometry, center } = this.project;
    return (this.heldDot ??= geometryType === "line" && geometry.length > 1 ? lineMidpoint(geometry) : center);
  }
  private heldAnchor?: XY;
  get anchor() {
    return (this.heldAnchor ??= worldOf(this.dot));
  }
  private heldDotZoom?: number;
  /** The zoom from which its shape shows rather than its dot. */
  get dotZoom() {
    return (this.heldDotZoom ??= dotZoomOf(this.project));
  }
  /** Zoomed out, areas are a few pixels wide and alignments a scribble. */
  isDotAt(zoom: number) {
    return isDotAt(this.project, zoom);
  }
  private heldFade?: number;
  get fade() {
    return (this.heldFade ??= fadeOf(this.project));
  }
  /** Done in the year shown, but not today: the map can't have it yet. */
  get toCome() {
    return isYetToCome(this.project);
  }
}

/** The same for a project as long as it's unchanged: filtered out and back, it's as it was. */
const drawnAs = new WeakMap<ListProject, Drawn>();
export function drawnOf(project: ListProject): Drawn {
  let drawn = drawnAs.get(project);
  if (!drawn) drawnAs.set(project, (drawn = new Drawn(project)));
  return drawn;
}

/**
 * Districts' widths inside, by their outlines: finding one takes a few
 * hundred tests of the outline, and the projects' data is made again each
 * time the list changes (a filter, say), its unchanged projects as drawn.
 */
const innerWidths = new WeakMap<XY[], number>();
export function innerWidthOf(ring: XY[]) {
  let width = innerWidths.get(ring);
  if (width === undefined) innerWidths.set(ring, (width = innerWidth(ring)));
  return width;
}

// ---------------------------------------------------------------------------
// The state each feature is drawn in.

/** Where a shape is drawn: hidden, in its tier, just over its tier (a proposal hovered), or over all. */
export const Tier = { Hidden: 0, Base: 1, Raised: 2, Top: 3 } as const;
export type Tier = (typeof Tier)[keyof typeof Tier];

export type ShapeState = {
  tier: Tier;
  /** Open, or drawn with the open one. */
  selected: boolean;
  /** Hovered or its card hovered, not open: a brighter colour. */
  lit: boolean;
  /** Open or hovered: a district's band deepens and its edge firms up. */
  emphasized: boolean;
  /** Under the pointer on the map. */
  hovered: boolean;
  /** Focused from the keyboard. */
  focused: boolean;
};

export type DotState = {
  tier: typeof Tier.Hidden | typeof Tier.Base | typeof Tier.Top;
  selected: boolean;
  lit: boolean;
  /** Open, or its card hovered: larger. */
  grown: boolean;
  focused: boolean;
};

export const hiddenShape: ShapeState = { tier: Tier.Hidden, selected: false, lit: false, emphasized: false, hovered: false, focused: false };
export const hiddenDot: DotState = { tier: Tier.Hidden, selected: false, lit: false, grown: false, focused: false };

// ---------------------------------------------------------------------------
// What's under the pointer.

/** A press or hover on a project: its dot, its shape, or a district's inside. */
export type Hit = { drawn: Drawn; part: "dot" | "shape" | "inside" };

/**
 * How high a hit lies, as the layers draw: dots over shapes, the open and
 * hovered over the rest, alignments over areas, decided over proposed,
 * districts under all, their insides lowest.
 */
function rank(drawn: Drawn, part: Hit["part"], tier: Tier, order: number) {
  const status = statusStack[drawn.project.status];
  if (part === "dot") return [3, tier === Tier.Top ? 1 : 0, status, order];
  if (part === "inside") return [0, 0, 0, order];
  if (drawn.kind === "district") return [1, 0, 0, order];
  const tierRank = tier === Tier.Top ? 4 : tier === Tier.Raised ? 2 : drawn.project.status === "proposed" ? 1 : 3;
  return [2, tierRank * 2 + (drawn.kind === "line" ? 1 : 0), status, order];
}
const above = (a: number[], b: number[]) => {
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return a[index] > b[index];
  return false;
};

/**
 * The project at a world point, at a zoom: of those the pointer is on (a
 * dot, a line, inside an area; give or take a third of its `reach` in CSS
 * pixels), the topmost; else the nearest within its reach of a line or of a
 * dot's middle; else the district it's inside. A finger reaches 24 pixels,
 * and the nearest line is the one it meant, however the others stack.
 */
export function hitAt(
  at: XY,
  zoom: number,
  candidates: Iterable<{ drawn: Drawn; shape: Tier; dot: Tier; grown: boolean; order: number; /** How far to each side of its line it reaches on the ground, in world pixels, drawn as its street. */ half?: number; /** Whether a place is on its roads, where they're drawn. */ lies?: (at: XY) => boolean }>,
  reach: number,
): Hit | null {
  const scale = 2 ** zoom;
  const on = reach / 3;
  let best: { hit: Hit; rank: number[] } | null = null;
  /** `away`: how far outside what's drawn the point is, in CSS pixels. */
  const offer = (hit: Hit, tier: Tier, order: number, away: number) => {
    const own = rank(hit.drawn, hit.part, tier, order);
    const next = hit.part === "inside" ? [0, 0, ...own] : away <= on ? [2, 0, ...own] : [1, -away, ...own];
    if (!best || above(next, best.rank)) best = { hit, rank: next };
  };
  for (const { drawn, shape, dot, grown, order, half = 0, lies } of candidates) {
    if (dot !== Tier.Hidden) {
      // The circle and its halo.
      const r = dotRadius(grown) + 1;
      const middle = Math.hypot(at[0] - drawn.anchor[0], at[1] - drawn.anchor[1]) * scale;
      if (middle <= Math.max(r, reach)) offer({ drawn, part: "dot" }, dot, order, middle - r);
    }
    if (shape === Tier.Hidden || !drawn.box) continue;
    if (lies?.(at)) {
      offer({ drawn, part: "shape" }, shape, order, 0);
      continue;
    }
    const near = Math.max((drawn.kind === "area" ? on : reach) / scale, half);
    const box = drawn.box;
    if (at[0] < box[0] - near || at[0] > box[2] + near || at[1] < box[1] - near || at[1] > box[3] + near) continue;
    const inside = drawn.kind !== "line" && insideRing(at, drawn.world);
    const edge = drawn.kind === "area" && inside ? 0 : distanceToPath(at, drawn.world, drawn.kind !== "line");
    if (edge <= near) offer({ drawn, part: "shape" }, shape, order, edge <= half ? 0 : edge * scale - bandWeight(drawn.project, false) / 2);
    else if (inside) offer({ drawn, part: "inside" }, shape, order, 0);
  }
  return (best as { hit: Hit } | null)?.hit ?? null;
}
