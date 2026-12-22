/**
 * The transit layer's wiring on MapLibre's map: its code loaded once it's
 * turned on, the marks (a picked station, lines brought out), what's drawn
 * where for the pointer (transit-pointer.ts), and the live vehicles.
 * The style it adds is composed with the rest by the map (`compose()`).
 */
import { type RefObject, useEffect, useRef, useState } from "react";
import type maplibregl from "maplibre-gl";
import type { Point } from "../lib/data";
import { type TransitMode, transitFiles } from "../lib/transit";
import type { BaseTone } from "./base-style";
import type { TransitLayer, TransitStation } from "./map-api";
import { maplibreSurface } from "./maplibre-surface";
import { beneathCandidates } from "./map-osm";
import { mapAlive, type XY, zoomOf } from "./map-view";
import type { TransitLookup, TransitPointer } from "./transit-pointer";
import type { VehicleHost } from "./transit-vehicles";
import type { VehicleLayerHost } from "./transit-vehicle-layer";

/**
 * The transit layer's map code (its style, marks, vehicles and tooltips),
 * loaded only once the layer is turned on: the map costs nothing more
 * while it's off.
 */
export type TransitKit = typeof import("./transit-map");
let transitCode: Promise<TransitKit> | null = null;
/**
 * The network's files, downloaded while the code is: MapLibre's workers
 * then read them from the browser's cache rather than starting once the
 * code is in. A failure leaves them to read them themselves.
 */
const warmTransitFiles = () =>
  Promise.all(
    [transitFiles.edges, transitFiles.marks].map((file) =>
      fetch(file)
        .then((response) => response.arrayBuffer())
        .catch(() => null),
    ),
  );
const loadTransitKit = () =>
  (transitCode ??= Promise.all([import("./transit-map"), warmTransitFiles()]).then(([kit]) => kit));

/** The transit layer's code, once it's first turned on; the ref has it as soon as it's in. */
export function useTransitKit(on: boolean, kitRef: RefObject<TransitKit | null>) {
  const [kit, setKit] = useState<TransitKit | null>(null);
  useEffect(() => {
    if (!on || kit) return;
    let live = true;
    loadTransitKit()
      .then((loaded) => {
        if (!live) return;
        kitRef.current = loaded;
        setKit(loaded);
      })
      .catch(() => {
        /* Retried the next time the layer is turned on. */
        transitCode = null;
      });
    return () => {
      live = false;
    };
  }, [on, kit, kitRef]);
  return kit;
}

/** The layer on MapLibre's map, while it's on; whether its live vehicles are on their way. */
export function useTransitLayer(
  mapRef: RefObject<maplibregl.Map | null>,
  /** Filled with what answers the pointer over the layer, while it's on. */
  pointerRef: RefObject<TransitPointer | null>,
  options: {
    /** The map's style is in. */
    styled: boolean;
    /** Counts styles built afresh. */
    styleCount: number;
    kit: TransitKit | null;
    /** The layer, while it's on (never on drawing maps and previews). */
    transit: TransitLayer | null;
    tone: () => BaseTone;
    /** Whether the layer steps back, for projects over it. */
    quiet: () => boolean;
  },
) {
  const { styled, styleCount, kit, transit } = options;
  const on = transit !== null;
  const speeds = transit?.speeds ?? false;
  // Whether the live vehicles of the area in view are still on their way.
  const [vehiclesLoading, setVehiclesLoading] = useState(false);
  const vehicles = useRef<ReturnType<TransitKit["showVehicles"]> | null>(null);
  // The line of an open vehicle, the station under the pointer, and where a
  // station or stretch was just picked, to keep clear of what shows it.
  const vehicleLine = useRef<string | null>(null);
  const hovered = useRef<string | null>(null);
  const picked = useRef<Point | null>(null);
  // Sets the marks on the map as they stand now; a no-op until it can.
  const remark = useRef(() => {});
  // The layer and the style as they are now, for what's asked later.
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  // In the speed view, vehicles ride its one line a corridor rather than
  // their strands. The railways being built, drawn in either view, are
  // read, to name their projects.
  useEffect(() => {
    if (!kit) return;
    kit.collapseVehicleStrands(on && speeds);
    if (on)
      kit.loadConstruction().catch(() => {
        /* Unnamed: they still draw. */
      });
  }, [kit, on, speeds]);
  // Marks on the map (the picked station, lines brought out), as feature
  // state: it repaints without re-reading the network. A network read
  // afresh, as the base map's style is rebuilt, starts unmarked.
  useEffect(() => {
    const map = mapRef.current;
    if (!styled || !map || !on || !kit) return;
    let marker: ReturnType<TransitKit["transitMarker"]> | null = null;
    let cancelled = false;
    remark.current = () => {
      const { transit } = latest.current;
      // Lines brought out, the first that asks winning: the panel, an open
      // vehicle's card, a picked stretch.
      const highlight = transit?.highlight ?? (vehicleLine.current ? [vehicleLine.current] : transit?.kept) ?? null;
      marker?.apply({ picked: transit?.picked ?? [], hovered: hovered.current, highlight });
      vehicles.current?.fade(highlight);
    };
    // Read once the network is drawn, so as not to hold it up.
    kit
      .corridorsRead(map)
      .then(() => kit.loadNetworkIndex())
      .then((index) => {
        if (cancelled) return;
        marker = kit.transitMarker(map, index);
        remark.current();
        // Read ahead, so a press on a line opens its stretch at once.
        kit.loadSections().catch(() => {
          /* Read again at the press. */
        });
      })
      .catch(() => {
        /* Unmarked: the layer still draws. */
      });
    const fresh = (event: maplibregl.MapSourceDataEvent) => {
      if (!kit.transitSources.includes(event.sourceId) || event.sourceDataType !== "metadata") return;
      marker?.reset();
      remark.current();
    };
    // A style rebuilt in place (the page's tone) keeps the network and its
    // marks, but not the paint that fades it.
    const restyled = () => {
      marker?.restyle();
      kit.setTransitQuiet(map, latest.current.quiet());
    };
    map.on("sourcedata", fresh);
    map.on("styledata", restyled);
    return () => {
      cancelled = true;
      map.off("sourcedata", fresh);
      map.off("styledata", restyled);
      remark.current = () => {};
    };
  }, [styled, on, styleCount, kit, mapRef]);
  // The lines brought out and the stations picked changed.
  const marksKey = [transit?.picked, transit?.highlight, transit?.kept].map((ids) => ids?.join() ?? "").join("|");
  useEffect(() => {
    remark.current();
  }, [marksKey]);
  // The layer under the pointer: it's all drawn by the base map, so it's
  // found there.
  useEffect(() => {
    const map = mapRef.current;
    if (!styled || !map || !on || !kit) return;
    const pointer = kit.transitPointer(maplibreSurface(map), transitLookup(map, kit, () => Boolean(latest.current.transit?.speeds)), {
      now: () => ({ transit: latest.current.transit!, tone: latest.current.tone() }),
      vehicles: () => vehicles.current,
      onStation(id) {
        hovered.current = id;
        remark.current();
      },
      onPicked(point) {
        picked.current = point;
      },
    });
    pointerRef.current = pointer;
    return () => {
      pointerRef.current = null;
      pointer.remove();
    };
  }, [styled, on, kit, mapRef, pointerRef]);
  // What's picked moves clear of what shows it, as the panel comes in:
  // where that comes to rest is known at once.
  const selectedId = transit?.selectedId ?? null;
  useEffect(() => {
    const map = mapRef.current;
    const point = picked.current;
    picked.current = null;
    if (!map || !kit || !point || !selectedId) return;
    const frame = requestAnimationFrame(() => {
      const cover = latest.current.transit?.cover?.();
      if (cover) kit.moveClear(maplibreSurface(map), point, cover);
    });
    return () => cancelAnimationFrame(frame);
  }, [selectedId, kit, mapRef]);
  // Live vehicles, once the lines that colour them are in, unless hidden.
  const lines = transit?.vehicles ? transit.lines : null;
  useEffect(() => {
    const map = mapRef.current;
    if (!styled || !map || !lines || !kit) return;
    const host: VehicleHost = {
      surface: maplibreSurface(map),
      bounds: () => {
        const seen = map.getBounds();
        return { south: seen.getSouth(), west: seen.getWest(), north: seen.getNorth(), east: seen.getEast() };
      },
      network: () => kit.loadSnapNetwork(map),
      route: kit.maplibreRoute(map),
      // Under the candidates and projects.
      layer: maplibreVehicleLayer(map, () => beneathCandidates(map)),
    };
    const shown = kit.showVehicles(host, lines, {
      // An open vehicle brings its line out, if the layer draws it: a
      // bus's has nothing to show.
      onPick: (vehicle) => {
        vehicleLine.current = vehicle && lines.has(vehicle.line) ? vehicle.line : null;
        remark.current();
      },
      onLoading: setVehiclesLoading,
    });
    vehicles.current = shown;
    remark.current();
    return () => {
      shown.stop();
      setVehiclesLoading(false);
      vehicles.current = null;
      vehicleLine.current = null;
      remark.current();
    };
  }, [styled, lines, kit, mapRef]);

  return vehiclesLoading;
}

/** What the layer draws where, as MapLibre's rendered features say. */
function transitLookup(map: maplibregl.Map, kit: TransitKit, speeds: () => boolean): TransitLookup {
  const { transitLabelLayer, transitStationLayer } = kit;
  const corridorLayers = [...kit.transitSpeedLayers(), ...kit.transitCorridorLayers()];
  const around = ([x, y]: XY, width: number, height = width): [XY, XY] => [
    [x - width, y - height],
    [x + width, y + height],
  ];
  const rendered = (box: [XY, XY], ids: string[]) => {
    const layers = ids.filter((id) => map.getLayer(id));
    return layers.length ? map.queryRenderedFeatures(box, { layers }) : [];
  };
  return {
    speeds,
    stationAt(at, reach) {
      let best: TransitStation | null = null;
      let nearest = Infinity;
      for (const { geometry, properties: p } of rendered(around(at, reach), [transitStationLayer, transitLabelLayer])) {
        if (geometry.type !== "Point") continue;
        const [lng, lat] = geometry.coordinates;
        const spot = map.project([lng, lat]);
        const away = Math.hypot(spot.x - at[0], spot.y - at[1]);
        if (away >= nearest) continue;
        nearest = away;
        best = { kind: "station", id: p.p, name: p.name, mode: p.m, point: [lat, lng] };
      }
      return best;
    },
    lineAt(at, reach) {
      for (const { properties: p } of rendered(around(at, reach), corridorLayers)) {
        const own = { mode: p.m as TransitMode, section: typeof p.h === "number" ? p.h : null };
        // The speed view's line, or a railway being built.
        if (typeof p.v === "number")
          return { ...own, lines: [], speed: p.v, building: typeof p.c === "number" ? { name: typeof p.n === "string" ? p.n : undefined, line: p.c } : null };
        // Every line on it, strand by strand.
        const ids = Array.from({ length: Number(p.n) || 0 }, (_, slot) => String(p[`l${slot}`] ?? "").split("|").filter(Boolean)).flat();
        if (ids.length) return { ...own, lines: [...new Set(ids)], speed: null, building: null };
      }
      return null;
    },
    // Its name near it.
    named({ id, point: [lat, lng] }) {
      const { x, y } = map.project([lng, lat]);
      return rendered(around([x, y], 160, 60), [transitLabelLayer]).some((feature) => feature.properties?.p === id);
    },
    construction: () => kit.constructionRead()?.features ?? null,
  };
}

/**
 * The vehicles' layer on MapLibre's map: drawn in its context as a custom
 * layer under the layer `before` names (added again after each style set
 * afresh). Once the map's at rest, its labels show and hide at once until
 * it moves again: at rest, every frame a vehicle asks for would otherwise
 * start a placement that fades over a dozen frames more.
 */
function maplibreVehicleLayer(map: maplibregl.Map, before: () => string): VehicleLayerHost {
  return {
    container: map.getContainer(),
    canvas: map.getCanvas(),
    view: () => {
      const center = map.getCenter();
      const container = map.getContainer();
      // As the map draws: at most twice the CSS pixels.
      return { zoom: zoomOf(map), center: [center.lat, center.lng], width: container.clientWidth, height: container.clientHeight, ratio: map.getPixelRatio() };
    },
    attach(drawn) {
      const layer: maplibregl.CustomLayerInterface = {
        id: "transit-vehicles",
        type: "custom",
        renderingMode: "2d",
        onAdd: (_, context) => drawn.onAdd(context),
        render: (context) => drawn.render(context),
        onRemove: () => drawn.onRemove(),
      };
      const add = () => {
        if (map.getLayer(layer.id)) return;
        const under = before();
        map.addLayer(layer, under && map.getLayer(under) ? under : undefined);
      };
      add();
      // A style set afresh leaves custom layers out.
      map.on("style.load", add);
      const faded = map as unknown as { _fadeDuration: number };
      const fade = faded._fadeDuration;
      const rest = () => {
        faded._fadeDuration = 0;
      };
      const move = () => {
        faded._fadeDuration = fade;
      };
      map.on("idle", rest);
      map.on("movestart", move);
      return () => {
        map.off("style.load", add);
        map.off("idle", rest);
        map.off("movestart", move);
        move();
        // Gone with the map, if it went first.
        if (mapAlive(map) && map.getLayer(layer.id)) map.removeLayer(layer.id);
      };
    },
    redraw: () => map.triggerRepaint(),
    // A frame draws the whole map, base map and all.
    step: 1,
    onResize(listener) {
      map.on("resize", listener);
      return () => map.off("resize", listener);
    },
  };
}
