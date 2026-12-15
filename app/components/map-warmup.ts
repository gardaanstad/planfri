/**
 * The map's GPU programs, compiled while the page is idle rather than when
 * a layer first draws. MapLibre compiles a program the first time a layer
 * of its kind draws, and waits for the GPU to finish it: zooming in for
 * the first time, or opening a project at a street's zoom, compiled half a
 * dozen line and fill programs at once (some 400 ms with WSL's GPU, longer
 * on a phone's), in the frame the reader was waiting for.
 *
 * A program is named for how a layer draws (a line with a dash pattern is
 * `lineSDF`) and keyed by which of its paint properties are the same for
 * all features, which vary by feature and which by zoom and feature
 * (ProgramConfiguration's `cacheKey`). None of that depends on the zoom or
 * on the tiles, so the style's layers name every program the map will ask
 * for. Built here as MapLibre's tiles build them, from its own
 * ProgramConfiguration (taken from a tile's bucket: the class isn't
 * exported), and handed to the painter, whose cache then answers the
 * draw. All of it MapLibre's internals: should they change, this does
 * nothing rather than fail.
 */
import type maplibregl from "maplibre-gl";

type Paint = { get(name: string): { constantOr(value: unknown): unknown } | unknown };
type StyleLayer = {
  id: string;
  type: string;
  paint?: Paint;
  getLayoutProperty(name: string): unknown;
  getPaintProperty(name: string): unknown;
};
type Configuration = { cacheKey: string };
type ConfigurationClass = new (layer: StyleLayer, zoom: number, filter: (property: string) => boolean) => Configuration;
type Bucket = {
  programConfigurations?: { programConfigurations?: Record<string, Configuration> };
  text?: { programConfigurations?: { programConfigurations?: Record<string, Configuration> } };
};
type TileManager = {
  getRenderableIds?(): string[];
  getTileByID?(id: string): { buckets?: Record<string, Bucket> } | undefined;
};
type Internals = {
  painter?: { useProgram(name: string, configuration?: Configuration | null): unknown };
  style?: {
    _order?: string[];
    _layers?: Record<string, StyleLayer>;
    tileManagers?: Record<string, TileManager>;
    /** Before MapLibre 5's tile managers. */
    sourceCaches?: Record<string, TileManager>;
  };
};
type Job = { name: string; layer: StyleLayer; filter: (property: string) => boolean };

const all = () => true;
const textOnly = (property: string) => property.startsWith("text");
const iconOnly = (property: string) => property.startsWith("icon");

/** A paint property's value when it's the same for every feature, else `fallback`. */
function constant(paint: Paint, name: string, fallback: unknown) {
  const value = paint.get(name) as { constantOr?: (value: unknown) => unknown } | undefined;
  return value?.constantOr ? value.constantOr(fallback) : value;
}

/** The programs a layer draws with, as MapLibre's draw functions choose them (webgl/draw/). */
function jobsOf(layer: StyleLayer): Job[] {
  const paint = layer.paint;
  if (!paint) return [];
  switch (layer.type) {
    case "fill": {
      const pattern = constant(paint, "fill-pattern", 1);
      const jobs: Job[] = [{ name: pattern ? "fillPattern" : "fill", layer, filter: all }];
      if (paint.get("fill-antialias"))
        jobs.push({
          name: pattern && !layer.getPaintProperty("fill-outline-color") ? "fillOutlinePattern" : "fillOutline",
          layer,
          filter: all,
        });
      return jobs;
    }
    case "line": {
      const pattern = constant(paint, "line-pattern", 1);
      const dashes = constant(paint, "line-dasharray", 1);
      const gradient = paint.get("line-gradient");
      const name = pattern
        ? "linePattern"
        : dashes && gradient
          ? "lineGradientSDF"
          : dashes
            ? "lineSDF"
            : gradient
              ? "lineGradient"
              : "line";
      return [{ name, layer, filter: all }];
    }
    case "circle":
      return [{ name: "circle", layer, filter: all }];
    case "symbol": {
      const jobs: Job[] = [];
      if (layer.getLayoutProperty("text-field") !== undefined)
        jobs.push({ name: "symbolSDF", layer, filter: textOnly });
      if (layer.getLayoutProperty("icon-image") !== undefined)
        jobs.push({ name: "symbolIcon", layer, filter: iconOnly });
      return jobs;
    }
    default:
      return [];
  }
}

/** MapLibre's ProgramConfiguration, from any bucket a tile holds. */
function configurationClass(style: NonNullable<Internals["style"]>): ConfigurationClass | null {
  for (const manager of Object.values(style.tileManagers ?? style.sourceCaches ?? {}))
    for (const id of manager.getRenderableIds?.() ?? [])
      for (const bucket of Object.values(manager.getTileByID?.(id)?.buckets ?? {})) {
        const set = bucket.programConfigurations ?? bucket.text?.programConfigurations;
        const configuration = Object.values(set?.programConfigurations ?? {})[0];
        if (configuration) return configuration.constructor as ConfigurationClass;
      }
  return null;
}

// Safari has no idle callbacks: there, a turn every fifth of a second.
const idleCallbacks = typeof requestIdleCallback === "function";
const idle = (run: (deadline?: IdleDeadline) => void) =>
  idleCallbacks ? requestIdleCallback(run, { timeout: 4000 }) : window.setTimeout(run, 200);
const cancelIdle = (handle: number) => (idleCallbacks ? cancelIdleCallback(handle) : window.clearTimeout(handle));

/**
 * Compiles the programs of the map's layers, a few at a time while the page
 * is idle, from a while after the map first rests; and of layers added
 * later (the transit layer, another base map) as the map rests again.
 * Returns what stops it.
 */
export function warmMapPrograms(map: maplibregl.Map) {
  const internals = map as unknown as Internals;
  // Layers already looked at, by their style layer: replaced, a layer is looked at again.
  const seen = new WeakSet<StyleLayer>();
  // Programs asked for, by name and configuration.
  const asked = new Set<string>();
  const queue: Job[] = [];
  let handle = 0;
  let started = false;
  let stopped = false;

  const step = (deadline?: IdleDeadline) => {
    handle = 0;
    if (stopped) return;
    const { painter, style } = internals;
    const Configuration = style && configurationClass(style);
    if (!painter || !style || !Configuration) return;
    // Not while the reader moves the map, nor on a page that's busy (asked
    // for past the idle callback's timeout): later, or not at all.
    if (map.isMoving() || deadline?.didTimeout) {
      handle = idle(step);
      return;
    }
    const zoom = map.getZoom();
    // One compile a turn: each waits for the GPU, up to a frame's time or more.
    while (queue.length) {
      const job = queue.shift()!;
      try {
        const configuration = new Configuration(job.layer, zoom, job.filter);
        const key = job.name + configuration.cacheKey;
        if (asked.has(key)) continue;
        asked.add(key);
        painter.useProgram(job.name, configuration);
      } catch {
        // MapLibre's internals have moved on: nothing more to warm.
        queue.length = 0;
        return;
      }
      if (!deadline || deadline.timeRemaining() < 10) break;
    }
    if (queue.length) handle = idle(step);
  };

  const scan = () => {
    if (stopped) return;
    const style = internals.style;
    for (const id of style?._order ?? []) {
      const layer = style?._layers?.[id];
      if (!layer || seen.has(layer)) continue;
      seen.add(layer);
      queue.push(...jobsOf(layer));
    }
    if (queue.length && !handle) handle = idle(step);
  };

  let timer = 0;
  const onIdle = () => {
    if (started) return scan();
    started = true;
    // After the page has settled: its first loads, the reader's first moves.
    timer = window.setTimeout(scan, 2000);
  };
  map.on("idle", onIdle);
  return () => {
    stopped = true;
    window.clearTimeout(timer);
    if (handle) cancelIdle(handle);
    map.off("idle", onIdle);
  };
}
