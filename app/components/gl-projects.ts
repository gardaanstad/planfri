/**
 * The projects as the map's own renderer draws them (gl-map/): the project
 * layer's sink (map-project-layer.ts), keeping each project's state, giving
 * the renderer each project's shape once and, as states change, every
 * layer's strokes and dots (project-paint.ts), once a task at most. Also
 * what the specs read of it (tests/support.ts): what each layer draws of a
 * project, as they read MapLibre's.
 */
import type { GlMap } from "./gl-map/gl-map";
import { bandWidth } from "./gl-map/band";
import type { Rgba } from "./gl-map/gl";
import type { Geometry, ProjectDot, ProjectStroke } from "./gl-map/shapes";
import { sizeAt, strengthNow } from "./gl-map/sizes";
import type { ProjectSink } from "./map-project-layer";
import { type Drawn, hiddenDot, hiddenShape, Tier } from "./map-projects";
import type { XY } from "./map-view";
import { type Draw, dotOf, type Ink, layered, type PaintEntry, strokesOf } from "./project-paint";

/** A layer's paint for a project, as the specs read it (tests/support.ts's `DrawnPaint`). */
export type DrawnPaint = { width?: number; opacity: number; color: string };

const hex = ([r, g, b]: Rgba) => `#${[r, g, b].map((part) => Math.round(part * 255).toString(16).padStart(2, "0")).join("")}`;

/** A project with its state, and what it's drawn with in it, until that changes. */
type Entry = PaintEntry & { strokes?: Draw<ProjectStroke>[]; dots?: Draw<ProjectDot>[] };

// Each shape's key on the GPU: a project changed is a new key.
const keys = new WeakMap<Drawn, string>();
let made = 0;
const keyOf = (drawn: Drawn) => {
  let key = keys.get(drawn);
  if (!key) keys.set(drawn, (key = `${drawn.project.id}#${++made}`));
  return key;
};

/** Projects' shapes for the renderer, their points parts of one array, which goes to its worker as one. Rings are kept open; drawn, an area's outline closes on its first point. */
function geometriesOf(shapes: { key: string; drawn: Drawn }[]): Geometry[] {
  const all = new Float64Array(shapes.reduce((sum, { drawn }) => sum + drawn.world.length + 1, 0) * 2);
  let at = 0;
  return shapes.map(({ key, drawn: { kind, world } }) => {
    const area = kind !== "line";
    const from = at;
    const put = ([x, y]: XY) => {
      all[at++] = x;
      all[at++] = y;
    };
    for (const place of world) put(place);
    const [first] = world;
    const last = world[world.length - 1];
    if (area && (last[0] !== first[0] || last[1] !== first[1])) put(first);
    return { key, area, points: all.subarray(from, at) };
  });
}

export type GlProjectSink = ProjectSink & {
  /** A project is open: the others step back. */
  setSelecting: (on: boolean) => void;
  /** The year shown, null today: what was long done by then has no outline. */
  setYear: (year: number | null) => void;
  /** The base map's tone or the accent changed. */
  setInk: (ink: Ink) => void;
  /** What each layer draws of a project in sight now, as the specs read it. */
  drawnLayers: (id: string) => Record<string, DrawnPaint>;
  /** Points on a project as drawn (its dot, or along its shape's lines), in world pixels, for specs to press it at. */
  pointsOf: (id: string) => [number, number][];
  /** Keeps what's drawn as it is from now on, as the map goes. */
  freeze: () => void;
};

export function glProjectSink(map: GlMap, initialInk: Ink): GlProjectSink {
  let ink = initialInk;
  let selecting = false;
  let year: number | null = null;
  let frozen = false;
  let order: Drawn[] = [];
  const entries = new Map<string, Entry>();
  const entryOf = (drawn: Drawn): Entry => {
    const id = drawn.project.id;
    let entry = entries.get(id);
    if (!entry || entry.drawn !== drawn) {
      entry = { drawn, shape: entry?.shape ?? hiddenShape, dot: entry?.dot ?? hiddenDot, appear: entry?.appear ?? 1 };
      entries.set(id, entry);
    }
    return entry;
  };

  /** The shapes given to the renderer, by key: each as it's first drawn, as far out hardly one is. */
  const given = new Map<string, Geometry>();
  /** What a project's drawn with, worked out as it changes. */
  const strokesNow = (entry: Entry) => (entry.strokes ??= strokesOf(entry, ink, year).map(({ draw, ...rest }) => ({ ...rest, draw: { key: keyOf(entry.drawn), ...draw } })));
  const dotNow = (entry: Entry) => (entry.dots ??= dotOf(entry, ink));

  // Changes come in runs (a regrouping sets hundreds of states): drawn once
  // they're all in, before the next frame.
  let queued = false;
  const draw = () => {
    queued = false;
    if (!map.surface.alive()) return;
    const all = order.map(entryOf);
    const fresh = all.flatMap((entry) => {
      const key = strokesNow(entry)[0]?.draw.key;
      return key === undefined || given.has(key) ? [] : [{ key, drawn: entry.drawn }];
    });
    if (fresh.length) {
      for (const geometry of geometriesOf(fresh)) given.set(geometry.key, geometry);
      map.setGeometries("projects", [...given.values()]);
    }
    map.setDraws(
      "projects",
      layered(all.map(strokesNow)).map(({ draw }) => draw),
      layered(all.map(dotNow)).map(({ draw }) => draw),
    );
  };
  const redraw = () => {
    if (queued || frozen) return;
    queued = true;
    queueMicrotask(draw);
  };

  /** A project's entry changed, if it's among those drawn. */
  const change = (id: string, to: Partial<PaintEntry>) => {
    const entry = entries.get(id);
    if (!entry) return;
    Object.assign(entry, to, to.shape ? { strokes: undefined } : { dots: undefined });
    redraw();
  };

  return {
    linesFar: true,
    setDrawn(list) {
      if (frozen) return;
      order = [...list];
      const ids = new Set(order.map((drawn) => drawn.project.id));
      for (const id of entries.keys()) if (!ids.has(id)) entries.delete(id);
      // There for the states that follow at once: one changed was forgotten, and its dot or line was gone until the next zoom.
      order.forEach(entryOf);
      // One changed or gone lets its shape go.
      const kept = new Set(order.map(keyOf));
      for (const key of given.keys()) if (!kept.has(key)) given.delete(key);
      map.setGeometries("projects", [...given.values()]);
      redraw();
    },
    shape: (id, shape) => change(id, { shape }),
    dot: (id, dot) => change(id, { dot }),
    appear: (id, appear) => change(id, { appear }),
    forget(id) {
      entries.delete(id);
      redraw();
    },
    alive: () => !frozen && map.surface.alive(),
    freeze() {
      frozen = true;
    },
    setSelecting(on) {
      selecting = on;
      map.setStepBack(on);
    },
    setYear(next) {
      if (next === year) return;
      year = next;
      for (const entry of entries.values()) entry.strokes = undefined;
      redraw();
    },
    setInk(next) {
      ink = next;
      for (const entry of entries.values()) entry.strokes = entry.dots = undefined;
      redraw();
    },
    pointsOf(id) {
      const entry = entries.get(id);
      if (!entry) return [];
      if (entry.dot.tier !== Tier.Hidden) return [entry.drawn.anchor];
      if (entry.shape.tier === Tier.Hidden) return [];
      const { world } = entry.drawn;
      const points: [number, number][] = [];
      for (let index = 0; index < world.length; index++) {
        const a = world[index];
        points.push(a);
        const b = world[index + 1] ?? (entry.drawn.kind !== "line" ? world[0] : undefined);
        if (!b) continue;
        for (const t of [0.5, 0.25, 0.75]) points.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
      return points;
    },
    drawnLayers(id) {
      const entry = entries.get(id);
      if (!entry) return {};
      const view = map.surface.view();
      // Only what's in sight, as MapLibre's rendered features are.
      const inSight = (x0: number, y0: number, x1: number, y1: number) =>
        x1 * view.scale - view.left >= 0 &&
        x0 * view.scale - view.left <= view.width &&
        y1 * view.scale - view.top >= 0 &&
        y0 * view.scale - view.top <= view.height;
      const out: Record<string, DrawnPaint> = {};
      const box = entry.drawn.box;
      if (box && inSight(...box))
        for (const { layer, draw } of strokesNow(entry)) {
          const width = draw.band ? bandWidth(draw.band, 1, view.zoom - 1) : sizeAt(draw.width, view.zoom);
          // Its far look farther out, what it is closer in.
          if ((!draw.fill && width === 0) || (draw.until && view.zoom >= draw.until[1]) || (draw.since && view.zoom <= draw.since[0])) continue;
          out[layer] = { ...(!draw.fill && { width }), opacity: strengthNow(draw, selecting), color: hex(draw.color) };
        }
      for (const { layer, draw } of dotNow(entry)) {
        const opacity = strengthNow(draw, selecting);
        if (!inSight(draw.x, draw.y, draw.x, draw.y) || opacity === 0) continue;
        out[layer] = { width: draw.radius, opacity, color: hex(draw.strokeWidth ? draw.strokeColor : draw.color) };
      }
      return out;
    },
  };
}
