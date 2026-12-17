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
import type { ProjectStroke } from "./gl-map/renderer";
import type { ProjectSink } from "./map-project-layer";
import { type DotState, type Drawn, type ShapeState, Tier } from "./map-projects";
import { type Ink, type PaintEntry, projectDraws, type Rgba } from "./project-paint";

/** A layer's paint for a project, as the specs read it (tests/support.ts's `DrawnPaint`). */
export type DrawnPaint = { width?: number; opacity: number; color: string };

const hidden: ShapeState = { tier: Tier.Hidden, selected: false, lit: false, emphasized: false, hovered: false, focused: false };
const hiddenDot: DotState = { tier: Tier.Hidden, selected: false, lit: false, grown: false, focused: false };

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
      entry = { drawn, shape: entry?.shape ?? hidden, dot: entry?.dot ?? hiddenDot, appear: entry?.appear ?? 1 };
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
    const list = order.map(entryOf);
    const { strokes, dots } = projectDraws(list, selecting, ink);
    map.setDraws(
      "projects",
      strokes.map((stroke): ProjectStroke => {
        const entry = entries.get(stroke.id)!;
        return {
          key: keyOf(entry.drawn),
          fill: stroke.fill,
          color: stroke.color,
          opacity: stroke.opacity,
          width: stroke.width,
          ...(stroke.dashes && { dashes: stroke.dashes }),
          join: stroke.join,
          cap: stroke.cap,
          ...(stroke.band && { band: stroke.band }),
        };
      }),
      dots.map(({ x, y, color, opacity, radius, strokeColor, strokeOpacity, strokeWidth }) => ({
        x,
        y,
        color,
        opacity,
        radius,
        strokeColor,
        strokeOpacity,
        strokeWidth,
      })),
    );
  };
  const redraw = () => {
    if (queued || frozen) return;
    queued = true;
    queueMicrotask(draw);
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
    shape(id, state) {
      const entry = entries.get(id);
      if (!entry) return;
      entry.shape = state;
      redraw();
    },
    dot(id, state) {
      const entry = entries.get(id);
      if (!entry) return;
      entry.dot = state;
      redraw();
    },
    appear(id, progress) {
      const entry = entries.get(id);
      if (!entry) return;
      entry.appear = progress;
      redraw();
    },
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
        for (const stroke of strokes) {
          const width = stroke.band ? bandWidth(stroke.band, 1, view.zoom - 1) : stroke.width;
          if (stroke.opacity === 0 || (!stroke.fill && width === 0)) continue;
          out[stroke.layer] = { ...(!stroke.fill && { width }), opacity: stroke.opacity, color: hex(stroke.color) };
        }
      for (const dot of dots) {
        if (!inSight(dot.x, dot.y, dot.x, dot.y) || dot.radius === 0 || dot.opacity === 0) continue;
        out[dot.layer] = { width: dot.radius, opacity: dot.opacity, color: hex(dot.color) };
      }
      return out;
    },
  };
}
