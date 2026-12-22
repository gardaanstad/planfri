/**
 * The transit layer on the map's own renderer, which reads and draws it all
 * (gl-map/transit/layer.ts) and is told here how it stands: the view, the
 * modes left out, the lines brought out by the panel, a picked line or
 * stretch or an open vehicle, the picked and hovered stations, and whether
 * projects share the map. What's left for the page: its live vehicles, and
 * what lies where for the pointer (transit-pointer.ts), which it reads for
 * itself once the network is drawn.
 */
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { statuses } from "../lib/data";
import type { Point } from "../lib/data";
import type { TransitTone } from "../lib/transit-look";
import { loadSections } from "../lib/transit-sections";
import type { GlMap } from "./gl-map/gl-map";
import type { TransitHeard } from "./gl-map/transit/layer";
import { constructionFeature, type Corridor, lineUnder, type NamesShown, namesShown, type StationPoint, stationUnder, type Stretch, transitConstruction, transitCorridors, transitSpeeds, transitStations } from "./gl-transit";
import type { TransitLayer } from "./map-api";
import { pointOf } from "./map-view";
import { moveClear, type TransitPointer, transitPointer } from "./transit-pointer";
import { collapseVehicleStrands } from "./transit-vehicle-glide";
import { showVehicles } from "./transit-vehicles";
import { glVehicleHost } from "./gl-transit-vehicles";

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

/** What the pointer finds things in. */
type Network = { corridors: Corridor[]; stations: StationPoint[]; names: StationPoint[]; building: Stretch[] };

const listOf = (key: string) => (key ? key.split(",") : null);

/** A project's track, for the renderer to mark. */
const trackOf = (tracks: TransitLayer["tracks"], id: string | null) => {
  const pieces = id && tracks ? tracks.pieces(id) : null;
  return id && tracks && pieces ? { id, pieces, color: statuses[tracks.statusOf(id)].color } : null;
};

/** The layer, on the map while this is rendered. */
export function GlTransit({ map, pointerRef, transit, tone, quiet, onNetwork }: Props) {
  const { view } = transit;
  // What only the pointer needs: read once the network's drawn, and the
  // speed view's stretches as that's first shown.
  const [drawn, setDrawn] = useState(false);
  const [network, setNetwork] = useState<Network | null>(null);
  const speeds = useRef<Stretch[] | null>(null);
  const names = useRef<NamesShown>(new Map());
  // The station under the pointer, and where a station or stretch was just
  // picked, to keep clear of what shows it.
  const [hovered, setHovered] = useState<string | null>(null);
  // The project whose track is under the pointer; else the one the panel tells of.
  const [made, setMade] = useState<string | null>(null);
  const marked = made ?? transit.project ?? null;
  const { tracks } = transit;
  const picked = useRef<Point | null>(null);
  // The live vehicles, and the line of the one open.
  const vehicles = useRef<ReturnType<typeof showVehicles> | null>(null);
  const [vehicleLine, setVehicleLine] = useState<string | null>(null);
  // Lines brought out: by the panel, else an open vehicle's, else a picked line's or stretch's.
  const highlight = (transit.highlight ?? (vehicleLine ? [vehicleLine] : transit.kept))?.join() ?? "";
  const codes = listOf(highlight)?.map((id) => transit.lines?.get(id)?.code ?? "").join() ?? "";
  const pickedKey = transit.picked?.join() ?? "";
  const hiddenKey = transit.hidden.join();
  const latest = useRef({ transit, tone, highlight, onNetwork });
  useEffect(() => {
    latest.current = { transit, tone, highlight, onNetwork };
  });

  // Told as anything of it changes; off as this goes.
  const show = useMemo(
    () => ({
      tone,
      view,
      hidden: transit.hidden.filter((mode) => mode !== "bus"),
      quiet,
      lines: listOf(highlight),
      codes: listOf(codes),
      picked: listOf(pickedKey) ?? [],
      hovered,
      building: statuses.construction.color,
      track: trackOf(tracks, marked),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by what's in it
    [tone, view, hiddenKey, quiet, highlight, codes, pickedKey, hovered, tracks, marked],
  );
  useEffect(() => map?.setTransit(show), [map, show]);
  useEffect(() => vehicles.current?.fade(listOf(highlight)), [highlight]);
  useEffect(() => {
    if (!map) return;
    latest.current.onNetwork("loading");
    const heard = (event?: unknown) => {
      const message = event as TransitHeard;
      if (message.type === "names") names.current = namesShown(message.names);
      else {
        latest.current.onNetwork("loaded");
        setDrawn(true);
      }
    };
    map.on("transit", heard);
    return () => {
      map.off("transit", heard);
      map.setTransit(null);
      setDrawn(false);
      latest.current.onNetwork(null);
    };
  }, [map]);
  useEffect(() => {
    if (!drawn) return;
    let gone = false;
    // Sections too, so a press on a line opens its stretch at once.
    loadSections().catch(() => {});
    void Promise.all([transitCorridors(), transitStations(), transitConstruction()]).then(([corridors, { stations, names }, building]) => {
      if (!gone) setNetwork({ corridors, stations, names, building });
    });
    return () => {
      gone = true;
    };
  }, [drawn]);
  // A corridor is one line but in the view by line: vehicles ride that
  // rather than their strands.
  useEffect(() => {
    if (view === "lines") return;
    if (view === "speeds") void transitSpeeds().then((read) => (speeds.current = read));
    collapseVehicleStrands(true);
    return () => collapseVehicleStrands(false);
  }, [view]);

  // Live vehicles, once the lines that colour them are in, unless hidden.
  const { lines, vehicles: vehiclesOn, selectedId, vehicle: openVehicle } = transit;
  const sheets = Boolean(transit.onVehicle);
  useEffect(() => {
    if (!map || !vehiclesOn || !lines) return;
    const loading = (is: boolean) => latest.current.transit.onVehiclesLoading?.(is);
    // In a task after the network's: their canvas and its programs take a while to make.
    const soon = window.setTimeout(() => {
      const made = showVehicles(glVehicleHost(map), lines, {
        // An open vehicle brings its line out, if the layer draws it: a bus's has nothing to show.
        onPick: (vehicle) => setVehicleLine(vehicle && lines.has(vehicle.line) ? vehicle.line : null),
        onSheet: sheets
          ? (vehicle) => {
              // Clear of its sheet, as a station is.
              picked.current = vehicle?.point ?? null;
              latest.current.transit.onVehicle?.(vehicle);
            }
          : undefined,
        onLoading: loading,
      });
      vehicles.current = made;
      made.hide(latest.current.transit.hidden);
      made.fade(listOf(latest.current.highlight));
    });
    return () => {
      window.clearTimeout(soon);
      vehicles.current?.stop();
      vehicles.current = null;
      setVehicleLine(null);
      loading(false);
    };
  }, [map, vehiclesOn, lines, sheets]);
  // Its sheet closed, the vehicle is let go of; stepped back to, it's found again.
  useEffect(() => {
    if (!sheets) return;
    if (openVehicle) vehicles.current?.open(openVehicle);
    else vehicles.current?.close();
  }, [sheets, openVehicle]);
  useEffect(() => vehicles.current?.hide(latest.current.transit.hidden), [hiddenKey]);

  // The pointer over the layer.
  useEffect(() => {
    if (!map || !network) return;
    const { corridors, building } = network;
    const { surface } = map;
    const showing = () => ({ view: latest.current.transit.view, hidden: latest.current.transit.hidden.filter((mode) => mode !== "bus") });
    const pointer = transitPointer(
      surface,
      {
        view: () => latest.current.transit.view,
        stationAt(at, reach) {
          const found = stationUnder(network, names.current, at, surface.view(), reach, showing());
          return found && { kind: "station", id: found.stop, name: found.name, mode: found.mode, point: pointOf([found.x, found.y]) };
        },
        lineAt(at, reach) {
          const view = surface.view();
          const now = showing();
          if (now.view === "speeds") {
            const stretch = lineUnder(speeds.current ?? [], at, view, reach, now);
            if (stretch) return { mode: stretch.mode, lines: [], trips: 0, speed: stretch.speed, section: stretch.section, building: null };
          } else {
            const corridor = lineUnder(corridors, at, view, reach, now);
            if (corridor)
              return { mode: corridor.mode, lines: [...new Set(corridor.strands.flatMap((strand) => strand.lines))], trips: corridor.trips, speed: null, section: corridor.section, building: null };
          }
          // What runs over what's being built.
          const coming = lineUnder(building, at, view, reach, { view: "speeds", hidden: [] });
          return coming && { mode: coming.mode, lines: [], trips: 0, speed: coming.speed, section: null, building: { line: coming.line, name: coming.name ?? undefined } };
        },
        named: ({ id }) => network.names.some((name) => name.stop === id && names.current.has(name.id)),
        construction: () => building.map(constructionFeature),
      },
      {
        now: () => latest.current,
        vehicles: () => vehicles.current,
        onStation: setHovered,
        onMade: setMade,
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

  return null;
}
