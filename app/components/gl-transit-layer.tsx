/**
 * The transit layer on the map's own renderer, as map-transit.ts wires it
 * on MapLibre's: its network drawn (gl-transit.ts) and its stations, names
 * and badges placed (gl-transit-marks.ts), marked as the layer stands (lines
 * brought out by the panel, a picked stretch or an open vehicle; the picked
 * and hovered stations; stepped back while projects share the map); its
 * live vehicles; and what it draws where, for the pointer
 * (transit-pointer.ts).
 */
import { type RefObject, useEffect, useRef, useState } from "react";
import type { Point } from "../lib/data";
import { retrying } from "../lib/retrying";
import { loadNetworkIndex, type TransitNetworkIndex } from "../lib/transit-index";
import { speedMinZoom, speedWidths, transitMinZoom, type TransitTone } from "../lib/transit-look";
import { loadSections } from "../lib/transit-sections";
import { transitStrandSpacing, transitStrandWidths } from "../lib/transit";
import type { GlMap } from "./gl-map/gl-map";
import { factorAt } from "./gl-map/images";
import { buildingCorridors, corridorUnder, drawnEdge, drawnSpeedEdge, type SpeedCorridor, speedCorridors, type TransitCorridor, transitCorridors, transitLook } from "./gl-transit";
import { TransitMarks, transitMarkPoints } from "./gl-transit-marks";
import type { TransitLayer } from "./map-api";
import { pointOf, type XY } from "./map-view";
import { moveClear, type TransitPointer, transitPointer } from "./transit-pointer";
import { collapseVehicleStrands } from "./transit-vehicle-glide";
import { showVehicles } from "./transit-vehicles";
import { glVehicleHost } from "./gl-transit-vehicles";
import { VehiclesLoading } from "./vehicles-loading";

type Props = {
  /** The map it's drawn on, once made. */
  map: GlMap | null;
  /** Filled with what answers the pointer over the layer, while it's up. */
  pointerRef: RefObject<TransitPointer | null>;
  transit: TransitLayer;
  tone: TransitTone;
  /** Projects share the map: the network steps back. */
  quiet: boolean;
  /** Whether the network's read and drawn (the root's `data-transit-network`), or null once the layer's gone. */
  onNetwork: (state: "loading" | "loaded" | null) => void;
};

const listOf = (key: string) => (key ? key.split(",") : null);

/** The layer, on the map while this is rendered; over the map, whether its vehicles are on their way. */
export function GlTransit({ map, pointerRef, transit, tone, quiet, onNetwork }: Props) {
  const [network, setNetwork] = useState<{ corridors: TransitCorridor[]; marks: TransitMarks; index: TransitNetworkIndex | null } | null>(null);
  // The speed view's corridors while it's on, and the railways being built,
  // in either view.
  const speedView = Boolean(transit.speeds);
  const [speeds, setSpeeds] = useState<SpeedCorridor[] | null>(null);
  const [building, setBuilding] = useState<SpeedCorridor[] | null>(null);
  // The station under the pointer, and where a station or stretch was just
  // picked, to keep clear of what shows it.
  const [hovered, setHovered] = useState<string | null>(null);
  const picked = useRef<Point | null>(null);
  // The live vehicles, and the line of the one open.
  const vehicles = useRef<ReturnType<typeof showVehicles> | null>(null);
  const [vehicleLine, setVehicleLine] = useState<string | null>(null);
  const [vehiclesLoading, setVehiclesLoading] = useState(false);
  // Lines brought out: by the panel, else an open vehicle's, else a picked stretch's.
  const highlight = (transit.highlight ?? (vehicleLine ? [vehicleLine] : transit.kept))?.join() ?? "";
  // All of it as it stands, for what's asked later.
  const latest = useRef({ transit, tone, speeds, building, highlight, onNetwork });
  useEffect(() => {
    latest.current = { transit, tone, speeds, building, highlight, onNetwork };
  });

  // In the speed view, the railways being built are in their limits'
  // colours, else in their modes'.
  useEffect(() => {
    if (!map) return;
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
  }, [map, tone, speedView]);
  useEffect(() => {
    if (!map) return;
    return () => {
      map.setTransit(null, "building");
      setBuilding(null);
    };
  }, [map]);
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

  // The network, read (once a visit) and drawn.
  useEffect(() => {
    if (!map) return;
    let gone = false;
    const ended = new AbortController();
    let made: TransitMarks | null = null;
    latest.current.onNetwork("loading");
    void retrying(() => Promise.all([transitCorridors(), transitMarkPoints()]), ended.signal).then(
      ([corridors, points]) => {
        if (gone) return;
        map.setTransit(corridors.map(drawnEdge));
        latest.current.onNetwork("loaded");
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
      latest.current.onNetwork(null);
    };
  }, [map]);

  // Marks as the layer stands: the lines brought out, the picked and hovered stations.
  const pickedKey = transit.picked?.join() ?? "";
  useEffect(() => {
    if (!map || !network) return;
    const lines = listOf(highlight);
    const look = transitLook({ tone, quiet, speeds: Boolean(speeds), highlight: lines, lines: network.index?.lines });
    map.setTransitLook(look);
    const stations = (stops: string[] | null) => new Set(stops?.flatMap((stop) => network.index?.stations.get(stop) ?? []));
    network.marks.setState({
      tone,
      quiet,
      lit: look.dimmed ? new Set(look.lit.map(([id]) => id)) : null,
      picked: stations(listOf(pickedKey)),
      hovered: stations(hovered ? [hovered] : null),
      speeds,
    });
    vehicles.current?.fade(lines);
  }, [map, network, tone, quiet, highlight, pickedKey, hovered, speeds]);

  // Live vehicles, once the lines that colour them are in, unless hidden.
  const { lines, vehicles: vehiclesOn, selectedId } = transit;
  useEffect(() => {
    if (!map || !vehiclesOn || !lines) return;
    // In a task after the network's: their canvas and its programs take a while to make.
    const soon = window.setTimeout(() => {
      const made = showVehicles(glVehicleHost(map), lines, {
        // An open vehicle brings its line out, if the layer draws it: a bus's has nothing to show.
        onPick: (vehicle) => setVehicleLine(vehicle && lines.has(vehicle.line) ? vehicle.line : null),
        onLoading: setVehiclesLoading,
      });
      vehicles.current = made;
      made.fade(listOf(latest.current.highlight));
    });
    return () => {
      window.clearTimeout(soon);
      vehicles.current?.stop();
      vehicles.current = null;
      setVehicleLine(null);
      setVehiclesLoading(false);
    };
  }, [map, vehiclesOn, lines]);

  // The pointer over the layer.
  useEffect(() => {
    if (!map || !network) return;
    const { corridors, marks } = network;
    const { surface } = map;
    const speedAt = (at: XY, reach: number) => {
      const view = surface.view();
      const under = (from: SpeedCorridor[] | null) => corridorUnder(from ?? [], at, view, reach, speedMinZoom, ({ mode }) => factorAt(speedWidths[mode], view.zoom));
      // The running line over one being built.
      return under(latest.current.speeds) ?? under(latest.current.building);
    };
    const pointer = transitPointer(
      surface,
      {
        speeds: () => Boolean(latest.current.speeds),
        stationAt(at, reach) {
          const found = marks.stationAt(at, reach);
          return found && { kind: "station", id: found.stop, name: found.name, mode: found.mode, point: pointOf(found.world) };
        },
        lineAt(at, reach) {
          const view = surface.view();
          const running =
            !latest.current.speeds &&
            corridorUnder(corridors, at, view, reach, transitMinZoom, ({ mode, strands }) =>
              (strands.length - 1) * factorAt(transitStrandSpacing(mode), view.zoom) + factorAt(transitStrandWidths[mode], view.zoom),
            );
          if (running) return { mode: running.mode, lines: running.lines, speed: null, section: running.section, building: null };
          const stretch = speedAt(at, reach);
          return stretch && { mode: stretch.mode, lines: [], speed: stretch.speed, section: stretch.section, building: stretch.building ? stretch : null };
        },
        named: ({ id }) => marks.named.has(id),
        construction: () => latest.current.building?.flatMap((corridor) => corridor.feature ?? []) ?? null,
      },
      {
        now: () => latest.current,
        vehicles: () => vehicles.current,
        onStation: setHovered,
        onPicked: (point) => {
          picked.current = point;
        },
      },
    );
    pointerRef.current = pointer;
    return () => {
      pointerRef.current = null;
      pointer.remove();
    };
  }, [map, network, pointerRef]);

  // What's picked moves clear of what shows it, as the panel comes in.
  useEffect(() => {
    const point = picked.current;
    picked.current = null;
    if (!map || !point || !selectedId) return;
    const frame = requestAnimationFrame(() => {
      const cover = latest.current.transit.cover?.();
      if (cover) moveClear(map.surface, point, cover);
    });
    return () => cancelAnimationFrame(frame);
  }, [map, selectedId]);

  return vehiclesLoading && <VehiclesLoading />;
}
