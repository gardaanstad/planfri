/**
 * The transit layer on the map's own renderer, as map-transit.ts wires it
 * on MapLibre's: its network drawn (gl-transit.ts) and its stations, names
 * and badges placed (gl-transit-marks.ts), marked as the layer stands (lines
 * brought out by the panel, a picked stretch or an open vehicle; the picked
 * and hovered stations; stepped back while projects share the map); and
 * what answers the pointer under the projects and candidates: a station
 * hovered is marked, and a press picks it; hovering a line names its lines,
 * and a press picks its stretch between the stations either side. A station
 * picked under what shows it moves out beside it.
 */
import { type RefObject, useEffect, useRef, useState } from "react";
import type { Point } from "../lib/data";
import { reducedMotion } from "../lib/media";
import { retrying } from "../lib/retrying";
import { loadNetworkIndex, type TransitNetworkIndex } from "../lib/transit-index";
import { speedMinZoom, speedWidths, transitMinZoom, type TransitTone } from "../lib/transit-look";
import { matchConstruction } from "../lib/transit-construction";
import type { ListProject } from "../lib/data";
import { loadSections, sectionAt } from "../lib/transit-sections";
import { transitStrandSpacing, transitStrandWidths } from "../lib/transit";
import type { GlMap } from "./gl-map/gl-map";
import { factorAt } from "./gl-map/images";
import { buildingCorridors, drawnEdge, drawnSpeedEdge, type SpeedCorridor, speedCorridors, type TransitCorridor, transitCorridors, transitLook } from "./gl-transit";
import { TransitMarks, transitMarkPoints } from "./gl-transit-marks";
import type { TransitLayer, TransitStation } from "./map-transit";
import { mapTooltip, type MapTooltip } from "./map-tooltip";
import { distanceToPath, pointOf, type XY } from "./map-view";
import { constructionTooltip, linesTooltip, speedTooltip, stationTooltip } from "./transit-tooltips";
import { collapseVehicleStrands } from "./transit-vehicle-layer";
import { showVehicles } from "./transit-vehicles";
import { glVehicleHost } from "./gl-transit-vehicles";

/** What the transit layer answers the pointer with, under the projects and candidates. */
export type GlTransitPointer = {
  hover: (point: XY | null) => void;
  /** A press on the map where nothing over the layer took it. */
  press: (at: XY) => void;
  /** A press on a project or candidate. */
  pressedOther: () => void;
};

const easeOut = (t: number) => 1 - (1 - t) ** 4;
const noIds: string[] = [];

export function useGlTransit(
  map: GlMap | null,
  /** Filled with what answers the pointer over the layer, while it's on. */
  pointerRef: RefObject<GlTransitPointer | null>,
  options: {
    transit: TransitLayer | undefined;
    on: boolean;
    tone: TransitTone;
    quiet: boolean;
    /** Whether the network's read and drawn (the root's `data-transit-network`), or null while the layer's off. */
    onNetwork?: (state: "loading" | "loaded" | null) => void;
  },
) {
  const { transit, on, tone, quiet } = options;
  const onNetwork = useRef(options.onNetwork);
  useEffect(() => {
    onNetwork.current = options.onNetwork;
  });
  const [network, setNetwork] = useState<{ corridors: TransitCorridor[]; marks: TransitMarks; index: TransitNetworkIndex | null } | null>(null);
  const handlers = useRef({
    onSelect: transit?.onSelect,
    cover: transit?.cover,
    lines: transit?.lines ?? null,
    selected: transit?.selectedId ?? null,
    projects: transit?.projects ?? null,
    onProject: transit?.onProject,
    tone,
  });
  useEffect(() => {
    handlers.current = {
      onSelect: transit?.onSelect,
      cover: transit?.cover,
      lines: transit?.lines ?? null,
      selected: transit?.selectedId ?? null,
      projects: transit?.projects ?? null,
      onProject: transit?.onProject,
      tone,
    };
  });
  // The railways being built, in either view: in the speed view in their
  // limits' colours, else in their modes'.
  const speedView = on && Boolean(transit?.speeds);
  const [building, setBuilding] = useState<SpeedCorridor[] | null>(null);
  const buildingRef = useRef(building);
  useEffect(() => {
    buildingRef.current = building;
  });
  useEffect(() => {
    if (!map || !on) return;
    let gone = false;
    buildingCorridors(tone, speedView).then(
      (corridors) => {
        if (gone) return;
        map.setTransit(corridors.map(drawnSpeedEdge), "building");
        setBuilding(corridors);
      },
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [map, on, tone, speedView]);
  useEffect(() => {
    if (!map || !on) return;
    return () => {
      map.setTransit(null, "building");
      setBuilding(null);
    };
  }, [map, on]);
  // The speed view's corridors while it's on, in the tone's colours.
  const [speeds, setSpeeds] = useState<SpeedCorridor[] | null>(null);
  const speedsRef = useRef(speeds);
  useEffect(() => {
    speedsRef.current = speeds;
  });
  useEffect(() => {
    if (!map || !speedView) return;
    let gone = false;
    speedCorridors(tone).then(
      (corridors) => {
        if (gone) return;
        map.setTransit(corridors.map(drawnSpeedEdge), "speeds");
        setSpeeds(corridors);
      },
      () => {},
    );
    // Vehicles ride its one line a corridor rather than their strands.
    collapseVehicleStrands(true);
    return () => {
      gone = true;
      collapseVehicleStrands(false);
      map.setTransit(null, "speeds");
      setSpeeds(null);
    };
  }, [map, speedView, tone]);
  // The station under the pointer, and a station or stretch just picked (to keep clear of what shows it).
  const [hovered, setHovered] = useState<string | null>(null);
  const picked = useRef<Point | null>(null);
  // The live vehicles, and the line of the one open (brought out while nothing else brings any out).
  const vehicles = useRef<ReturnType<typeof showVehicles> | null>(null);
  const [vehicleLine, setVehicleLine] = useState<string | null>(null);
  const vehicleOpen = useRef(false);
  const [vehiclesLoading, setVehiclesLoading] = useState(false);

  // The network, read once it's first on, and kept drawn (hidden) while its lines are off.
  useEffect(() => {
    if (!map || !on) return;
    let gone = false;
    const ended = new AbortController();
    let made: TransitMarks | null = null;
    onNetwork.current?.("loading");
    void retrying(() => Promise.all([transitCorridors(), transitMarkPoints()]), ended.signal).then(
      ([corridors, points]) => {
        if (gone) return;
        map.setTransit(corridors.map(drawnEdge));
        onNetwork.current?.("loaded");
        made = new TransitMarks(map, corridors, points);
        setNetwork({ corridors, marks: made, index: null });
        void retrying(loadNetworkIndex, ended.signal).then((index) => {
          if (!gone) setNetwork((now) => now && { ...now, index });
        });
        // Read ahead, so a press on a line opens its stretch at once.
        loadSections().catch(() => {});
      },
    );
    return () => {
      gone = true;
      ended.abort();
      made?.destroy();
      setNetwork(null);
      map.setTransit(null);
      onNetwork.current?.(null);
    };
  }, [map, on]);

  // Marks as the layer stands: lines brought out by the panel, else a picked stretch's; the picked and hovered stations.
  const highlight = transit?.highlight ?? (vehicleLine ? [vehicleLine] : null) ?? transit?.kept ?? null;
  const highlightKey = highlight?.join() ?? "";
  const pickedStops = transit?.picked ?? noIds;
  const pickedKey = pickedStops.join();
  useEffect(() => {
    if (!map || !network) return;
    const lines = highlightKey ? highlightKey.split(",") : null;
    const look = { ...transitLook({ tone, shown: true, quiet, highlight: lines, lines: network.index?.lines ?? null }), speeds: Boolean(speeds) };
    map.setTransitLook(look);
    const stations = (stops: string[]) => new Set(stops.flatMap((stop) => network.index?.stations.get(stop) ?? []));
    network.marks.setState({
      tone,
      shown: true,
      quiet,
      lit: look.dimmed ? new Set(look.lit.map(([id]) => id)) : null,
      picked: stations(pickedKey ? pickedKey.split(",") : []),
      hovered: stations(hovered ? [hovered] : []),
      speeds,
    });
    vehicles.current?.fade(lines);
  }, [map, network, tone, quiet, highlightKey, pickedKey, hovered, speeds]);

  // Live vehicles, once the lines that colour them are in, unless hidden.
  const highlightKeyRef = useRef(highlightKey);
  useEffect(() => {
    highlightKeyRef.current = highlightKey;
  });
  const lines = transit?.lines ?? null;
  const vehiclesOn = on && (transit?.vehicles ?? true);
  useEffect(() => {
    if (!map || !vehiclesOn || !lines) return;
    const made = showVehicles(glVehicleHost(map), lines, {
      // An open vehicle brings its line out, if the layer draws it: a bus's has nothing to show.
      onPick: (vehicle) => {
        vehicleOpen.current = Boolean(vehicle);
        setVehicleLine(vehicle && lines.has(vehicle.line) ? vehicle.line : null);
      },
      onLoading: setVehiclesLoading,
    });
    vehicles.current = made;
    made.fade(highlightKeyRef.current ? highlightKeyRef.current.split(",") : null);
    return () => {
      made.stop();
      vehicles.current = null;
      vehicleOpen.current = false;
      setVehicleLine(null);
      setVehiclesLoading(false);
    };
  }, [map, vehiclesOn, lines]);


  // The pointer over the layer.
  useEffect(() => {
    if (!map || !network) return;
    const { corridors, marks } = network;
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    const element = map.container;
    const stationOf = (at: XY): TransitStation | null => {
      const found = marks.stationAt(at, coarse ? 18 : 10);
      return found && { kind: "station", id: found.stop, name: found.name, mode: found.mode, point: pointOf(found.world) };
    };
    // The project each railway being built is, matched once per list of projects.
    let matched: { projects: ListProject[]; lines: Map<number, string> } | null = null;
    const projectOf = (corridor: SpeedCorridor) => {
      const projects = handlers.current.projects;
      const all = buildingRef.current;
      if (corridor.line == null || !projects || !all) return null;
      if (matched?.projects !== projects)
        matched = { projects, lines: matchConstruction(all.flatMap((each) => each.feature ?? []), projects) };
      const id = matched.lines.get(corridor.line);
      return (id && projects.find((project) => project.id === id)) || null;
    };
    // The stretch under a point of one line a corridor: in the speed view
    // its limit, or a railway being built (in the line view, only those).
    const speedAt = (at: XY) => {
      const all = [...(buildingRef.current ?? []), ...(speedsRef.current ?? [])];
      if (!all.length) return null;
      const view = map.surface.view();
      const world: XY = [(at[0] + view.left) / view.scale, (at[1] + view.top) / view.scale];
      const reach = coarse ? 10 : 4;
      let best: { corridor: SpeedCorridor; distance: number } | null = null;
      for (const corridor of all) {
        if (view.zoom < speedMinZoom[corridor.mode]) continue;
        const half = factorAt(speedWidths[corridor.mode], view.zoom) / 2 + reach;
        const line: XY[] = [];
        for (let i = 0; i < corridor.points.length; i += 2) line.push([corridor.points[i], corridor.points[i + 1]]);
        const distance = distanceToPath(world, line, false) * view.scale;
        // The running line over one being built.
        if (distance <= half && (!best || (best.corridor.building && !corridor.building) || (Boolean(best.corridor.building) === Boolean(corridor.building) && distance < best.distance)))
          best = { corridor, distance };
      }
      return best?.corridor ?? null;
    };
    // The corridor under a point: the nearest whose strands it's within reach of.
    const corridorAt = (at: XY) => {
      const view = map.surface.view();
      const world: XY = [(at[0] + view.left) / view.scale, (at[1] + view.top) / view.scale];
      const reach = coarse ? 10 : 4;
      let best: { corridor: TransitCorridor; distance: number } | null = null;
      for (const corridor of corridors) {
        if (view.zoom < transitMinZoom[corridor.mode]) continue;
        const spacing = factorAt(transitStrandSpacing(corridor.mode), view.zoom);
        const width = factorAt(transitStrandWidths[corridor.mode], view.zoom);
        const half = ((corridor.strands.length - 1) * spacing + width) / 2 + reach;
        const line: XY[] = [];
        for (let i = 0; i < corridor.points.length; i += 2) line.push([corridor.points[i], corridor.points[i + 1]]);
        const distance = distanceToPath(world, line, false) * view.scale;
        if (distance <= half && (!best || distance < best.distance)) best = { corridor, distance };
      }
      return best?.corridor ?? null;
    };
    type Named = { key: string; at: Point; content: (() => HTMLElement) | null; station?: string; plain?: boolean };
    let current: Named | null = null;
    let moving = false;
    // Lines named in the transit tip; a limit or a railway being built as a project's name is.
    const linesTip: MapTooltip = mapTooltip(map.surface, { className: "transit-tip", offset: -12 });
    const plainTip: MapTooltip = mapTooltip(map.surface, { className: "project-tooltip", offset: -10 });
    let tip = linesTip;
    const settle = () => {
      const show = moving ? null : current;
      if (show?.content) {
        const next = show.plain ? plainTip : linesTip;
        if (next !== tip) {
          tip.hide();
          tip = next;
        }
        tip.show(show.key, show.content, show.at);
      } else tip.hide();
      setHovered(current?.station ?? null);
    };
    const hoverOn = (next: Named | null) => {
      if (next && current && next.key === current.key) {
        current = next;
        if (!moving) tip.move(next.at);
        return;
      }
      current = next;
      settle();
    };
    let presses = 0;
    pointerRef.current = {
      hover(point) {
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
        const station = stationOf(point);
        const here = map.surface.unproject(point);
        const tone = handlers.current.tone;
        if (speedsRef.current) {
          // In the speed view, a station's limit too: on its line under the pointer, or where the station sits on it.
          const stretch = speedAt(point) ?? (station ? speedAt(map.surface.project(station.point)) : null);
          const project = stretch?.building ? projectOf(stretch) : null;
          element.classList.toggle("is-over-transit", Boolean(station || stretch?.section != null || project));
          if (station && stretch && !stretch.building) {
            const unnamed = !marks.named.has(station.id);
            return hoverOn({
              key: `station:${station.id}:${stretch.speed}:${unnamed}`,
              at: here,
              // A station the map leaves unnamed is named over its limit.
              content: () => {
                if (!unnamed) return speedTooltip(stretch.speed, tone);
                const tooltip = stationTooltip(station);
                const limit = speedTooltip(stretch.speed, tone);
                limit.classList.add("mt-1.5");
                tooltip.append(limit);
                return tooltip;
              },
              station: station.id,
              plain: true,
            });
          }
          if (station)
            return hoverOn({ key: `station:${station.id}`, at: station.point, content: marks.named.has(station.id) ? null : () => stationTooltip(station), station: station.id });
          if (stretch?.building)
            return hoverOn({
              key: `building:${stretch.speed}:${project?.id ?? stretch.name ?? ""}`,
              at: here,
              content: () => constructionTooltip(stretch.speed, stretch.mode, stretch.name, project, tone),
              plain: true,
            });
          return hoverOn(stretch ? { key: `speed:${stretch.speed}`, at: here, content: () => speedTooltip(stretch.speed, tone), plain: true } : null);
        }
        const corridor = station ? null : corridorAt(point);
        // Under what runs, a railway being built, and the project it is.
        const coming = station || corridor ? null : speedAt(point);
        if (coming) {
          const project = projectOf(coming);
          element.classList.toggle("is-over-transit", Boolean(project));
          return hoverOn({
            key: `coming:${project?.id ?? coming.name ?? ""}`,
            at: here,
            content: () => constructionTooltip(null, coming.mode, coming.name, project, tone),
            plain: true,
          });
        }
        element.classList.toggle("is-over-transit", Boolean(station || corridor?.section != null));
        if (station)
          return hoverOn({
            key: `station:${station.id}`,
            at: station.point,
            // A station the map leaves unnamed is named in a tooltip.
            content: marks.named.has(station.id) ? null : () => stationTooltip(station),
            station: station.id,
          });
        hoverOn(corridor?.lines.length ? { key: `lines:${corridor.lines.join()}`, at: here, content: () => linesTooltip(corridor.lines, handlers.current.lines) } : null);
      },
      press(at) {
        const pressed = ++presses;
        // Vehicles, drawn over the lines and stations, come first.
        if (vehicles.current?.press(at)) return;
        const station = stationOf(at);
        picked.current = station?.point ?? null;
        if (station) return handlers.current.onSelect?.(station);
        // In the line view, what runs over what's being built.
        const running = speedsRef.current ? null : corridorAt(at);
        const stretch = running ? null : speedAt(at);
        // A railway being built opens its project.
        const project = stretch?.building ? projectOf(stretch) : null;
        if (project && handlers.current.onProject) return handlers.current.onProject(project.id);
        const corridor = running ?? stretch;
        if (corridor?.section != null) {
          const { section, mode } = corridor;
          const point = map.surface.unproject(at);
          void loadSections()
            .then((sections) => {
              if (pressed !== presses) return;
              const stretch = sectionAt(sections, section, mode, point);
              if (!stretch) return;
              picked.current = stretch.point;
              handlers.current.onSelect?.(stretch);
            })
            .catch(() => {});
          return;
        }
        if (handlers.current.selected) handlers.current.onSelect?.(null);
      },
      // A press on a project or candidate closes an open vehicle's card.
      pressedOther: () => vehicles.current?.close(),
    };
    // Tooltips go while the map pans or zooms.
    const moveStart = () => {
      moving = true;
      current = null;
      vehicles.current?.hover(null);
      settle();
    };
    // A vehicle's card first, and it alone, before the panel under it hears.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !vehicleOpen.current || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      vehicles.current?.close();
    };
    window.addEventListener("keydown", escape, true);
    const moveEnd = () => {
      moving = false;
      settle();
    };
    map.on("movestart", moveStart);
    map.on("moveend", moveEnd);
    return () => {
      pointerRef.current = null;
      linesTip.remove();
      plainTip.remove();
      window.removeEventListener("keydown", escape, true);
      element.classList.remove("is-over-transit", "is-over-vehicle");
      map.off("movestart", moveStart);
      map.off("moveend", moveEnd);
      setHovered(null);
    };
  }, [map, network, pointerRef]);

  // A station or stretch picked under what shows it (a sheet, a panel over
  // the map's edge) moves out beside it, or above it where there's no room
  // beside (phones), as the panel comes in.
  const selectedId = transit?.selectedId ?? null;
  useEffect(() => {
    const point = picked.current;
    picked.current = null;
    if (!map || !point || !selectedId) return;
    const frame = requestAnimationFrame(() => {
      const box = handlers.current.cover?.();
      if (!box) return;
      const view = map.container.getBoundingClientRect();
      const [sx, sy] = map.surface.project(point);
      const at = { x: sx + view.left, y: sy + view.top };
      const margin = 32;
      if (at.x < box.left - margin || at.x > box.right + margin || at.y < box.top - margin || at.y > box.bottom + margin) return;
      const beside = box.right - box.left < view.width * 0.6;
      const x = box.left - view.left > view.right - box.right ? box.left - margin : box.right + margin;
      const y = box.top - view.top > view.bottom - box.bottom ? box.top - margin : box.bottom + margin;
      const [dx, dy] = beside ? [at.x - x, 0] : [0, at.y - y];
      const scale = 2 ** map.getZoom();
      const camera = map.getCamera();
      map.easeTo({ center: pointOf([camera.x + dx / scale, camera.y + dy / scale]), duration: reducedMotion() ? 0 : 350, easing: easeOut });
    });
    return () => cancelAnimationFrame(frame);
  }, [map, selectedId]);

  return vehiclesLoading;
}

