/**
 * The transit layer's wiring on the map: its code loaded once it's turned
 * on, the marks (a picked station, lines brought out), what answers the
 * pointer over its lines, stations and vehicles, and the live vehicles.
 * The style it adds is composed with the rest by the map (`compose()`).
 */
import { type RefObject, useEffect, useRef, useState } from "react";
import type maplibregl from "maplibre-gl";
import type { ListProject, Point } from "../lib/data";
import type { SectionLine } from "../lib/entur";
import { type TransitLine, type TransitMode, transitFiles } from "../lib/transit";
import { reducedMotion } from "../lib/media";
import type { TransitMarks } from "./transit-state";
import type { BaseTone } from "./base-style";
import type { XY } from "./map-view";
import { mapTooltip, type MapTooltip } from "./map-tooltip";
import { maplibreSurface } from "./maplibre-surface";
import { beneathCandidates } from "./map-osm";
import { mapAlive, zoomOf } from "./map-view";
import type { VehicleHost } from "./transit-vehicles";
import type { VehicleLayerHost } from "./transit-vehicle-layer";

/** A station on the transit layer, as a press on the map picks it. */
export type TransitStation = {
  kind: "station";
  /** The stop place departures are read for: a station's multimodal parent. */
  id: string;
  name: string;
  mode: TransitMode;
  point: Point;
};
/** A stretch of a transit corridor between two stations, as a press on a line picks it. */
export type TransitSection = {
  kind: "section";
  /** The corridor and its stations: another reads afresh. */
  id: string;
  /** The stations it runs between, as station features' `p` name them. */
  ends: [{ id: string; name: string }, { id: string; name: string }];
  /** Its lines, each with the hops it runs the stretch on, from the first station's side. */
  lines: SectionLine[];
  mode: TransitMode;
  /** Where it was pressed. */
  point: Point;
};
export type TransitPick = TransitStation | TransitSection;
/** A box over the map, in client pixels. */
export type TransitCover = { left: number; top: number; right: number; bottom: number };
/** The transit layer: Entur's trains, metros, trams and boats over the map. */
export type TransitLayer = {
  /** Lines by id, for vehicles' colours, once loaded. */
  lines: Map<string, TransitLine> | null;
  /** Whether its lines, stations and names show. */
  network: boolean;
  /** Whether its live vehicles show; hidden, they aren't followed at all. */
  vehicles: boolean;
  /** The speed view: each corridor one line, coloured by its speed limit. */
  speeds?: boolean;
  /** Every project, for the speed view's railways being built to name theirs. */
  projects?: ListProject[];
  /** Opens a project, as a railway being built that's its is pressed. */
  onProject?: (id: string) => void;
  /** The pick open: a station, or a stretch of line. */
  selectedId: string | null;
  /** Stations marked as picked: the station, or the stretch's ends. */
  picked?: string[];
  onSelect: (pick: TransitPick | null) => void;
  /**
   * The part of the window that what shows the picked station covers, in
   * client pixels, where it lies over the map (a sheet, a panel over its
   * left edge): the map moves the station clear of it.
   */
  cover?: () => TransitCover | null;
  /** Lines to bring out, the others fading back. */
  highlight?: string[] | null;
  /** Lines brought out while nothing else brings any out: a picked stretch's. */
  kept?: string[] | null;
};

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

/** What the transit layer answers the pointer with, under the projects and candidates. */
export type TransitPointer = {
  hover: (point: XY | null) => void;
  press: (event: maplibregl.MapMouseEvent) => void;
  /** A press on a project or candidate: an open vehicle's card closes. */
  pressedOther: () => void;
};

/** Leaves at full speed and settles gently. */
const easeOut = (t: number) => 1 - (1 - t) ** 4;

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
    /** Whether the layer is on (never on drawing maps and previews). */
    on: boolean;
    transit: TransitLayer | undefined;
    tone: () => BaseTone;
    /** Whether the layer steps back, for projects over it. */
    quiet: () => boolean;
  },
) {
  const { styled, styleCount, kit, on: transitOn, transit } = options;
  // The style's tone and quiet as they are now, read as they're needed.
  const styleNow = useRef(options);
  useEffect(() => {
    styleNow.current = options;
  });
  const transitVehicles = transit?.vehicles ?? true;
  const transitSpeeds = transit?.speeds ?? false;
  // Whether the live vehicles of the area in view are still on their way.
  const [vehiclesLoading, setVehiclesLoading] = useState(false);
  const transitSelect = useRef(transit?.onSelect);
  const transitCover = useRef(transit?.cover);
  // A station or stretch just picked, to keep clear of what shows it.
  const transitPicked = useRef<Point | null>(null);
  const transitSelected = useRef(transit?.selectedId ?? null);
  const transitStations = useRef(transit?.picked ?? []);
  // Lines brought out, by who asks, the first that asks winning: the
  // panel, an open vehicle's card, a picked stretch.
  const transitHighlight = useRef<string[] | null>(transit?.highlight ?? null);
  const transitVehicle = useRef<string | null>(null);
  // The station under the pointer.
  const transitHovered = useRef<string | null>(null);
  const transitKept = useRef<string[] | null>(transit?.kept ?? null);
  const transitLinesRef = useRef(transit?.lines ?? null);
  const transitNetworkRef = useRef(transit?.network ?? true);
  const transitProjectsRef = useRef(transit?.projects ?? null);
  const transitOnProject = useRef(transit?.onProject);
  const vehicleOpen = useRef(false);
  // Sets the marks on the map as they stand now; a no-op until it can.
  const transitRemark = useRef(() => {});
  const transitMarks = (): TransitMarks => ({
    picked: transitStations.current,
    hovered: transitHovered.current,
    highlight:
      transitHighlight.current ??
      (transitVehicle.current ? [transitVehicle.current] : null) ??
      transitKept.current,
  });
  // In the speed view, vehicles ride its one line a corridor rather than
  // their strands, and the railways being built are read, to name their
  // projects.
  useEffect(() => {
    if (!kit) return;
    kit.collapseVehicleStrands(transitOn && transitSpeeds);
    if (transitOn && transitSpeeds)
      kit.loadConstruction().catch(() => {
        /* Unnamed: they still draw. */
      });
  }, [kit, transitOn, transitSpeeds]);
  // Marks on the map (the picked station, lines brought out), as feature
  // state: it repaints without re-reading the network. A network read
  // afresh, as the base map's style is rebuilt, starts unmarked.
  const vehicles = useRef<ReturnType<TransitKit["showVehicles"]> | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!styled || !map || !transitOn || !kit) return;
    let marker: ReturnType<TransitKit["transitMarker"]> | null = null;
    let cancelled = false;
    const remark = () => {
      const marks = transitMarks();
      marker?.apply(marks);
      vehicles.current?.fade(marks.highlight);
    };
    transitRemark.current = remark;
    // Read once the network is drawn, so as not to hold it up.
    kit
      .corridorsRead(map)
      .then(() => kit.loadNetworkIndex())
      .then((index) => {
        if (cancelled) return;
        marker = kit.transitMarker(map, index);
        remark();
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
      remark();
    };
    // A style rebuilt in place (the page's tone) keeps the network and its
    // marks, but not the paint that fades it.
    const restyled = () => {
      marker?.restyle();
      kit.setTransitQuiet(map, styleNow.current.quiet());
    };
    map.on("sourcedata", fresh);
    map.on("styledata", restyled);
    return () => {
      cancelled = true;
      map.off("sourcedata", fresh);
      map.off("styledata", restyled);
      transitRemark.current = () => {};
    };
  }, [styled, transitOn, styleCount, kit, mapRef]);
  // The transit layer under the pointer: a station hovered is marked, and
  // a press picks it; hovering a line names its lines, and a press picks
  // its stretch between the stations either side; the pointer shows what
  // can be pressed. It's all drawn by the base map, so it's found there.
  // Vehicles, drawn over it, come first.
  useEffect(() => {
    transitSelect.current = transit?.onSelect;
    transitCover.current = transit?.cover;
    transitLinesRef.current = transit?.lines ?? null;
    transitNetworkRef.current = transit?.network ?? true;
    transitProjectsRef.current = transit?.projects ?? null;
    transitOnProject.current = transit?.onProject;
  });
  useEffect(() => {
    const map = mapRef.current;
    if (!styled || !map || !transitOn || !kit) return;
    const {
      constructionTooltip,
      linesTooltip,
      speedTooltip,
      stationTooltip,
      transitLabelLayer,
      transitStationLayer,
    } = kit;
    // The project each railway being built is, matched once per list of projects.
    let matched: { projects: ListProject[]; lines: Map<number, string> } | null = null;
    const projectOf = (line: number | null) => {
      const projects = transitProjectsRef.current;
      const construction = kit.constructionRead();
      if (line == null || !projects || !construction) return null;
      if (matched?.projects !== projects)
        matched = { projects, lines: kit.matchConstruction(construction.features, projects) };
      const id = matched.lines.get(line);
      return (id && projects.find((project) => project.id === id)) || null;
    };
    const element = map.getContainer();
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    const corridorLayers = [...kit.transitSpeedLayers(), ...kit.transitCorridorLayers()];
    const box = ([x, y]: XY, reach: number): [[number, number], [number, number]] => [
      [x - reach, y - reach],
      [x + reach, y + reach],
    ];
    const pick = (at: XY): TransitStation | null => {
      // Hidden lines take their stations with them, drawn yet or not.
      if (!transitNetworkRef.current || !map.getLayer(transitStationLayer)) return null;
      const found = map.queryRenderedFeatures(box(at, coarse ? 18 : 10), {
        layers: [transitStationLayer, transitLabelLayer],
      });
      let best: (typeof found)[number] | null = null;
      let nearest = Infinity;
      for (const feature of found) {
        if (feature.geometry.type !== "Point") continue;
        const [lng, lat] = feature.geometry.coordinates;
        const spot = map.project([lng, lat]);
        const away = Math.hypot(spot.x - at[0], spot.y - at[1]);
        if (away < nearest) {
          nearest = away;
          best = feature;
        }
      }
      if (!best || best.geometry.type !== "Point") return null;
      const [lng, lat] = best.geometry.coordinates;
      const properties = best.properties as { p: string; name: string; m: TransitMode };
      return { kind: "station", id: properties.p, name: properties.name, mode: properties.m, point: [lat, lng] };
    };
    // The corridor under the pointer and every line on it, strand by
    // strand: a bundle is named whole, whichever of its strands the
    // pointer is on.
    const corridorAt = (at: XY) => {
      if (!transitNetworkRef.current) return null;
      const layers = corridorLayers.filter((id) => map.getLayer(id));
      if (!layers.length) return null;
      for (const feature of map.queryRenderedFeatures(box(at, coarse ? 10 : 4), { layers })) {
        const properties = feature.properties ?? {};
        // The speed view's line: its limit, the corridor's lines unnamed;
        // or a railway being built, and the project it is.
        if (typeof properties.v === "number")
          return {
            lines: [],
            speed: properties.v,
            h: typeof properties.h === "number" ? properties.h : null,
            mode: properties.m as TransitMode,
            building:
              typeof properties.c === "number"
                ? { name: typeof properties.n === "string" ? properties.n : undefined, project: projectOf(properties.c) }
                : null,
          };
        const ids = Array.from({ length: Number(properties.n) || 0 }, (_, slot) =>
          String(properties[`l${slot}`] ?? "").split("|").filter(Boolean),
        ).flat();
        if (ids.length)
          return {
            lines: [...new Set(ids)],
            speed: null,
            building: null,
            h: typeof properties.h === "number" ? properties.h : null,
            mode: properties.m as TransitMode,
          };
      }
      return null;
    };
    // Whether the map shows the station's name near it.
    const named = (station: TransitStation) => {
      if (!map.getLayer(transitLabelLayer)) return false;
      const at = map.project([station.point[1], station.point[0]]);
      return map
        .queryRenderedFeatures(
          [
            [at.x - 160, at.y - 60],
            [at.x + 160, at.y + 60],
          ],
          { layers: [transitLabelLayer] },
        )
        .some((feature) => feature.properties?.p === station.id);
    };
    const pointAt = (at: XY): Point => {
      const lngLat = map.unproject(at);
      return [lngLat.lat, lngLat.lng];
    };
    // What a tooltip names: the lines of a corridor, or a station the map
    // leaves unnamed. None shows while the map moves.
    type Named = {
      key: string;
      at: Point;
      content: (() => HTMLElement) | null;
      lines: string[] | null;
      station?: string;
      /** Shown as a project's name is (a speed limit), rather than as lines are. */
      plain?: boolean;
    };
    const linesAt = (ids: string[], at: Point): Named => ({
      key: `lines:${ids.join()}`,
      at,
      content: () => linesTooltip(ids, transitLinesRef.current),
      lines: ids,
    });
    let hovered: Named | null = null;
    let moving = false;
    const linesTip = mapTooltip(maplibreSurface(map), { className: "transit-tip", offset: -12 });
    const plainTip = mapTooltip(maplibreSurface(map), { className: "project-tooltip", offset: -10 });
    let tip: MapTooltip = linesTip;
    const settle = () => {
      const shown = moving ? null : hovered;
      if (shown?.content) {
        const next = shown.plain ? plainTip : linesTip;
        if (next !== tip) {
          tip.hide();
          tip = next;
        }
        tip.show(shown.key, shown.content, shown.at);
      } else tip.hide();
      const station = hovered?.station ?? null;
      if (station !== transitHovered.current) {
        transitHovered.current = station;
        transitRemark.current();
      }
    };
    const hoverOn = (next: Named | null) => {
      if (next?.key === hovered?.key && next && hovered) {
        // The same lines: the tooltip follows the pointer along them.
        hovered = next;
        if (!moving) tip.move(next.at);
        return;
      }
      hovered = next;
      settle();
    };
    // Presses, counted: a stretch picked once its sections are in is
    // dropped if another press came first.
    let presses = 0;
    const press = (event: maplibregl.MapMouseEvent) => {
      const at: XY = [event.point.x, event.point.y];
      const pressed = ++presses;
      // Vehicles, drawn over the lines and stations, come first.
      if (vehicles.current?.press(at)) return;
      const station = pick(at);
      transitPicked.current = station?.point ?? null;
      if (station) {
        transitSelect.current?.(station);
        return;
      }
      const corridor = corridorAt(at);
      // A railway being built opens its project.
      const project = corridor?.building?.project;
      if (project && transitOnProject.current) {
        transitOnProject.current(project.id);
        return;
      }
      if (corridor?.h != null) {
        const { h, mode } = corridor;
        const point: Point = [event.lngLat.lat, event.lngLat.lng];
        void kit
          .loadSections()
          .then((sections) => {
            if (pressed !== presses) return;
            const section = kit.sectionAt(sections, h, mode, point);
            if (!section) return;
            transitPicked.current = section.point;
            transitSelect.current?.(section);
          })
          .catch(() => {
            /* The line just isn't picked. */
          });
        return;
      }
      if (transitSelected.current) transitSelect.current?.(null);
    };
    const hover = (point: XY | null) => {
      if (!point || moving || coarse) {
        vehicles.current?.hover(null);
        element.classList.remove("is-over-transit", "is-over-vehicle");
        return hoverOn(null);
      }
      // A vehicle under the pointer takes it: the lines beneath go quiet.
      const onVehicle = Boolean(vehicles.current?.hover(point));
      element.classList.toggle("is-over-vehicle", onVehicle);
      if (onVehicle) {
        element.classList.remove("is-over-transit");
        return hoverOn(null);
      }
      const here = pointAt(point);
      const station = pick(point);
      // In the speed view, a station's limit too: on its line under the
      // pointer, or where the station sits on it.
      const corridor = station
        ? (corridorAt(point) ??
          corridorAt((() => {
            const spot = map.project([station.point[1], station.point[0]]);
            return [spot.x, spot.y] as XY;
          })()))
        : corridorAt(point);
      element.classList.toggle(
        "is-over-transit",
        Boolean(station || corridor?.h != null || corridor?.building?.project),
      );
      const tone = styleNow.current.tone();
      if (station && corridor?.speed != null) {
        const { speed } = corridor;
        const unnamed = !named(station);
        return hoverOn({
          key: `station:${station.id}:${speed}:${unnamed}`,
          // At the pointer, as along the line, not snapped to the station.
          at: here,
          // A station the map leaves unnamed is named over its limit.
          content: () => {
            if (!unnamed) return speedTooltip(speed, tone);
            const tooltip = stationTooltip(station);
            const limit = speedTooltip(speed, tone);
            limit.classList.add("mt-1.5");
            tooltip.append(limit);
            return tooltip;
          },
          lines: null,
          station: station.id,
          plain: true,
        });
      }
      if (station) {
        return hoverOn({
          key: `station:${station.id}`,
          at: station.point,
          // A station the map leaves unnamed is named in a tooltip.
          content: named(station) ? null : () => stationTooltip(station),
          lines: null,
          station: station.id,
        });
      }
      if (corridor?.building) {
        const { speed, building } = corridor;
        return hoverOn({
          key: `building:${speed}:${building.project?.id ?? building.name ?? ""}`,
          at: here,
          content: () => constructionTooltip(speed ?? 0, building.name, building.project, tone),
          lines: null,
          plain: true,
        });
      }
      if (corridor?.speed != null) {
        const { speed } = corridor;
        return hoverOn({
          key: `speed:${speed}`,
          at: here,
          content: () => speedTooltip(speed, tone),
          lines: null,
          plain: true,
        });
      }
      hoverOn(corridor ? linesAt(corridor.lines, here) : null);
    };
    pointerRef.current = {
      hover,
      press,
      // A press on a project or candidate closes an open vehicle's card.
      pressedOther: () => vehicles.current?.close(),
    };
    // Tooltips go while the map pans or zooms.
    const moveStart = () => {
      moving = true;
      hovered = null;
      vehicles.current?.hover(null);
      settle();
    };
    const moveEnd = () => {
      moving = false;
      settle();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !vehicleOpen.current) return;
      vehicles.current?.close();
    };
    map.on("movestart", moveStart);
    map.on("moveend", moveEnd);
    window.addEventListener("keydown", escape);
    return () => {
      pointerRef.current = null;
      transitHovered.current = null;
      linesTip.remove();
      plainTip.remove();
      element.classList.remove("is-over-transit", "is-over-vehicle");
      map.off("movestart", moveStart);
      map.off("moveend", moveEnd);
      window.removeEventListener("keydown", escape);
    };
  }, [styled, transitOn, kit, mapRef, pointerRef]);
  // The picked station's halo, or the picked stretch's ends', outside React.
  const transitSelectedId = transit?.selectedId ?? null;
  const pickedKey = transit?.picked?.join() ?? "";
  useEffect(() => {
    transitStations.current = pickedKey ? pickedKey.split(",") : [];
    transitRemark.current();
  }, [pickedKey]);
  useEffect(() => {
    transitSelected.current = transitSelectedId;
    // A station or stretch picked under what shows it (a sheet, a panel
    // over the map's edge) moves out beside it, or above it where there's
    // no room beside (phones). Where it comes to rest is known at once, so it moves
    // as the panel comes in.
    const map = mapRef.current;
    const point = transitPicked.current;
    transitPicked.current = null;
    if (!map || !point || !transitSelectedId) return;
    const frame = requestAnimationFrame(() => {
      const box = transitCover.current?.();
      if (!box) return;
      const view = map.getContainer().getBoundingClientRect();
      const spot = map.project([point[1], point[0]]);
      const at = { x: spot.x + view.left, y: spot.y + view.top };
      const margin = 32;
      if (
        at.x < box.left - margin ||
        at.x > box.right + margin ||
        at.y < box.top - margin ||
        at.y > box.bottom + margin
      )
        return;
      // Out past the side of it with the more room.
      const beside = box.right - box.left < view.width * 0.6;
      const x = box.left - view.left > view.right - box.right ? box.left - margin : box.right + margin;
      const y = box.top - view.top > view.bottom - box.bottom ? box.top - margin : box.bottom + margin;
      map.panBy(beside ? [at.x - x, 0] : [0, at.y - y], {
        duration: reducedMotion() ? 0 : 350,
        easing: easeOut,
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [transitSelectedId, mapRef]);
  // A line hovered or kept in the panel stands out, outside React, and a
  // picked stretch's lines while none is.
  const keptKey = transit?.kept?.join() ?? "";
  useEffect(() => {
    transitKept.current = keptKey ? keptKey.split(",") : null;
    transitRemark.current();
  }, [keptKey]);
  const highlightKey = transit?.highlight?.join() ?? "";
  useEffect(() => {
    transitHighlight.current = highlightKey ? highlightKey.split(",") : null;
    transitRemark.current();
  }, [highlightKey]);
  // Live vehicles, once the lines that colour them are in, unless hidden.
  const transitLines = transit?.lines ?? null;
  useEffect(() => {
    const map = mapRef.current;
    if (!styled || !map || !transitOn || !transitVehicles || !transitLines || !kit) return;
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
    const shown = kit.showVehicles(host, transitLines, {
      // An open vehicle brings its line out, if the layer draws it: a
      // bus's has nothing to show.
      onPick: (vehicle) => {
        vehicleOpen.current = Boolean(vehicle);
        transitVehicle.current = vehicle && transitLines.has(vehicle.line) ? vehicle.line : null;
        transitRemark.current();
      },
      onLoading: setVehiclesLoading,
    });
    vehicles.current = shown;
    transitRemark.current();
    return () => {
      shown.stop();
      setVehiclesLoading(false);
      vehicles.current = null;
      vehicleOpen.current = false;
      transitVehicle.current = null;
      transitRemark.current();
    };
  }, [styled, transitOn, transitVehicles, transitLines, kit, mapRef]);

  return vehiclesLoading;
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
    onResize(listener) {
      map.on("resize", listener);
      return () => map.off("resize", listener);
    },
  };
}
