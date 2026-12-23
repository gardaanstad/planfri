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
import { sizeAt } from "./gl-map/sizes";
import type { ProjectSink } from "./map-project-layer";
import { type Drawn, hiddenDot, hiddenShape, Tier } from "./map-projects";
import { type Ink, type PaintEntry, projectDraws } from "./project-paint";

/** A layer's paint for a project, as the specs read it (tests/support.ts's `DrawnPaint`). */
export type DrawnPaint = { width?: number; opacity: number; color: string };

const hex = ([r, g, b]: Rgba) => `#${[r, g, b].map((part) => Math.round(part * 255).toString(16).padStart(2, "0")).join("")}`;

export type GlProjectSink = ProjectSink & {
  /** A project is open: the others step back. */
  setSelecting: (on: boolean) => void;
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
  let frozen = false;
  let order: Drawn[] = [];
  const entries = new Map<string, PaintEntry>();
  // Each shape's key on the GPU: a project changed is a new key.
  const keys = new WeakMap<Drawn, string>();
  let made = 0;
  const keyOf = (drawn: Drawn) => {
    let key = keys.get(drawn);
    if (!key) keys.set(drawn, (key = `${drawn.project.id}#${++made}`));
    return key;
  };
  const entryOf = (drawn: Drawn): PaintEntry => {
    const id = drawn.project.id;
    let entry = entries.get(id);
    if (!entry || entry.drawn !== drawn) {
      entry = { drawn, shape: entry?.shape ?? hiddenShape, dot: entry?.dot ?? hiddenDot, appear: entry?.appear ?? 1 };
      entries.set(id, entry);
    }
    return entry;
  };

  // Changes come in runs (a regrouping sets hundreds of states): drawn once
  // they're all in, before the next frame.
  let queued = false;
  const draw = () => {
    queued = false;
    if (!map.surface.alive()) return;
    const { strokes, dots } = projectDraws(order.map(entryOf), selecting, ink);
    map.setDraws(
      "projects",
      // Names keep clear of a status's line, solid; a proposal's light dashes let them through.
      strokes.map(({ layer, id, draw }) => ({ key: keyOf(entries.get(id)!.drawn), ...draw, ...((layer.endsWith("-outline") || layer.endsWith("-line")) && !layer.startsWith("p-proposed") && { clear: true }) })),
      dots.map(({ draw }) => draw),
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
    Object.assign(entry, to);
    redraw();
  };

  return {
    setDrawn(list) {
      if (frozen) return;
      order = [...list];
      const ids = new Set(order.map((drawn) => drawn.project.id));
      for (const id of entries.keys()) if (!ids.has(id)) entries.delete(id);
      for (const drawn of order) entryOf(drawn);
      map.setGeometries(
        "projects",
        order.flatMap((drawn) => {
          if (!drawn.kind) return [];
          // Rings are kept open; drawn, an area's outline closes on its first point.
          const points = drawn.world.flat();
          const [x, y] = drawn.world[0];
          const last = drawn.world[drawn.world.length - 1];
          if (drawn.kind !== "line" && (last[0] !== x || last[1] !== y)) points.push(x, y);
          return [{ key: keyOf(drawn), area: drawn.kind !== "line", points }];
        }),
      );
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
      if (on === selecting) return;
      selecting = on;
      redraw();
    },
    setInk(next) {
      ink = next;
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
      const { strokes, dots } = projectDraws([entry], selecting, ink);
      const out: Record<string, DrawnPaint> = {};
      const box = entry.drawn.box;
      if (box && inSight(...box))
        for (const { layer, draw } of strokes) {
          const width = draw.band ? bandWidth(draw.band, 1, view.zoom - 1) : sizeAt(draw.width, view.zoom);
          if (!draw.fill && width === 0) continue;
          out[layer] = { ...(!draw.fill && { width }), opacity: draw.opacity, color: hex(draw.color) };
        }
      for (const { layer, draw } of dots) {
        if (!inSight(draw.x, draw.y, draw.x, draw.y) || draw.opacity === 0) continue;
        out[layer] = { width: draw.radius, opacity: draw.opacity, color: hex(draw.strokeWidth ? draw.strokeColor : draw.color) };
      }
      return out;
    },
  };
}
