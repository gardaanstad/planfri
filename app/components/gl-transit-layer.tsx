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
import { type Status, statuses } from "../lib/data";
import type { ListProject, Point } from "../lib/data";
import { isLongDone, isUncertain, isYetToCome } from "../lib/time-travel";
import { metresPerWorld } from "../lib/street-line";
import type { TransitTone } from "../lib/transit-look";
import { loadSections } from "../lib/transit-sections";
import type { GlMap } from "./gl-map/gl-map";
import { restFrom } from "./gl-map/transit/look";
import type { ProjectTitle, TransitHeard } from "./gl-map/transit/layer";
import { constructionFeature, lineUnder, type NamesShown, namesShown, stationUnder, transitNetwork, transitSpeeds } from "./gl-transit";
import type { TransitLayer } from "./map-api";
import { drawnOf } from "./map-projects";
import { lineOf, statusInk } from "./native-shapes";
import { pointOf } from "./map-view";
import { moveClear, type TransitPointer, transitPointer } from "./transit-pointer";
import type { showVehicles } from "./transit-vehicles";
import type { PageNetwork, PageStretch } from "./transit-worker";
import { useLazyPart } from "./lazy-part";
import { vehiclesPart } from "./map-parts";

type Props = {
  /** The map it's drawn on, once made. */
  map: GlMap | null;
  /** Filled with what answers the pointer over the layer, while it's up. */
  pointerRef: RefObject<TransitPointer | null>;
  transit: TransitLayer;
  tone: TransitTone;
  /** Projects share the map: the network steps back. */
  quiet: boolean;
  /** The projects the map shows, as they stand in the year it shows. */
  shown: readonly ListProject[];
  /** Whether the network's read and drawn (the root's `data-transit-network`), or null once the layer's gone. */
  onNetwork: (state: "loading" | "loaded" | null) => void;
  /** The finished projects whose track it draws, outlined while they're new, which so need no line of their own. */
  onAbsorb: (ids: ReadonlySet<string>) => void;
  /** The project whose name is under the pointer, to bring out on the map, or none. */
  onTitle: (id: string | null) => void;
  /** The open project, whose name alone is on the map. */
  openId: string | null;
};

/** At rest the network is read as the map comes this near, just before it shows (look.ts's `restFrom`). */
const nearFrom = restFrom - 0.5;

const noLines: string[] = [];
const listOf = (key: string) => (key ? key.split(",") : null);

/** A project's track, for the renderer to mark. */
const trackOf = (tracks: TransitLayer["tracks"], id: string | null) => {
  const pieces = id && tracks ? tracks.pieces(id) : null;
  return id && tracks && pieces ? { id, pieces, color: statuses[tracks.statusOf(id)].color } : null;
};

/** Whether a project is still to come in the year shown. */
const isAhead = (shown: readonly ListProject[], id: string) => shown.some((project) => project.id === id && isYetToCome(project));

/** The track the finished projects on the map made, for the renderer to outline; not of one that's drawn out over it, long done by the year shown, nor still to come. */
const madeOf = (tracks: TransitLayer["tracks"], shown: readonly ListProject[], year: number | null) => {
  const own = tracks ? shown.filter((project) => project.status === "completed" && !isYetToCome(project) && !isLongDone(project, year) && tracks.pieces(project.id)) : [];
  return own.length ? { of: own.map(({ id }) => id).join(), pieces: own.flatMap(({ id }) => tracks!.pieces(id)!), color: statuses.completed.color } : null;
};

/** The names' ids start past the network's own features. */
const firstTitle = 100_000;
/** From when a project is named, unless it's long enough on screen before; and which goes first where there's room for one. */
const titled: Record<Status, { from: number; first: number }> = {
  construction: { from: 13, first: 3 },
  planned: { from: 14, first: 2 },
  completed: { from: 15.5, first: 1 },
  proposed: { from: 16, first: 0 },
};
/** A name for the map: a title without what comes after its first comma or in brackets, and as many of its words as a place's name is long, none left hanging. */
function nameOf(title: string) {
  const short = title.replace(/\s*[(,:].*$/, "").trim() || title;
  if (short.length <= 34) return short;
  return short.slice(0, 34).replace(/\s+\S*$/, "").replace(/(\s+(i|og|for|til|av|på|fra|med|ved|den|det|–|-|\d+\.))+$/i, "");
}
/** The projects' names on the map, by their statuses' ink. */
function titlesOf(shown: readonly ListProject[], tone: TransitTone) {
  const names = shown
    .filter((project) => !project.programme && !isUncertain(project))
    .map((project, index): ProjectTitle => {
      const { from, name, at, across } = titleOf(project);
      return {
        id: firstTitle + index,
        stop: "",
        name,
        mode: "rail",
        rank: 2,
        from,
        strands: 1,
        shift: 0,
        bearing: 0,
        x: at[0],
        y: at[1],
        title: { ink: statusInk[tone][project.status], room: 13, first: titled[project.status].first, ...(across && { across }) },
        project: project.id,
      };
    });
  return names.length ? { of: `${names.length} ${tone} ${hashOf(names.map(({ project, title }) => `${project}${title!.ink}`).join())}`, names } : null;
}
/** What of a name is the project's own: from when it shows, how it's written, and where. */
const own = new WeakMap<ListProject, { from: number; name: string; at: readonly [number, number]; across?: number }>();
/** How broad a road and a street are about where they're drawn to scale, sidewalks and outline with them, for the name to stand clear of it, in metres. */
const [roadAcross, streetAcross] = [26, 20];
function titleOf(project: ListProject) {
  let title = own.get(project);
  if (!title) {
    const { anchor, box, kind } = drawnOf(project);
    const { from } = titled[project.status];
    const line = lineOf(project);
    const length = box && kind === "line" ? Math.max(box[2] - box[0], box[3] - box[1]) : 0;
    own.set(project, (title = { from: length ? Math.max(8, Math.min(from, Math.ceil(Math.log2(120 / length) * 2) / 2)) : from, name: nameOf(project.title), at: anchor, ...(kind === "line" && line.is === "road" && { across: (line.of === "main" ? roadAcross : streetAcross) / metresPerWorld(project.geometry[0][0]) }) }));
  }
  return title;
}
const hashOf = (text: string) => {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
  return hash;
};

const isNear = (map: GlMap | null) => Boolean(map && map.surface.zoom() >= nearFrom);

/** The network, at rest from once the map has its own first view in (planfri-map.tsx): the railways as they're drawn far out, and all of it as the map comes near or it's brought forward. */
export function GlTransit(props: Props) {
  const { map, transit } = props;
  const [near, setNear] = useState(() => isNear(map));
  const { onNear } = transit;
  useEffect(() => {
    if (near) onNear?.();
  }, [near, onNear]);
  useEffect(() => {
    if (!map || near) return;
    // Once the map has all of its own in: it comes to rest anew as each move ends.
    const look = () => setNear(isNear(map));
    map.on("idle", look);
    return () => void map.off("idle", look);
  }, [map, near]);
  return <Network {...props} near={near || transit.view !== "rest"} />;
}

function Network({ map, pointerRef, transit, tone, quiet, shown, onNetwork, onAbsorb, onTitle, openId, near }: Props & { near: boolean }) {
  const { view, year = null } = transit;
  // What only the pointer needs: read once the network's drawn, and the
  // speed view's stretches as that's first shown.
  const [drawn, setDrawn] = useState(false);
  const [network, setNetwork] = useState<PageNetwork | null>(null);
  const speeds = useRef<PageStretch[] | null>(null);
  const names = useRef<NamesShown>(new Map());
  // The station under the pointer, and where a station or stretch was just
  // picked, to keep clear of what shows it.
  const [hovered, setHovered] = useState<string | null>(null);
  // The project whose track is under the pointer; else the one pointed at in the panel.
  const [made, setMade] = useState<string | null>(null);
  const { tracks } = transit;
  // The project that's open, in the panel of its stretch or on its own page, where the network has all of it.
  const opened = transit.opened?.id ?? (openId && tracks?.statusOf(openId) === "completed" && tracks.isWhole(openId) && !isAhead(shown, openId) ? openId : null);
  const alone = opened !== null && (transit.opened?.alone ?? true);
  const marked = made ?? transit.project ?? null;
  const { projects } = transit;
  useEffect(() => {
    onAbsorb(new Set(drawn && tracks ? projects?.filter((project) => project.status === "completed" && tracks.pieces(project.id) && (project.id !== openId || tracks.isWhole(openId))).map(({ id }) => id) : []));
  }, [drawn, tracks, projects, openId, onAbsorb]);
  useEffect(() => () => onAbsorb(new Set()), [onAbsorb]);
  const outlined = useMemo(() => madeOf(tracks, shown, year), [tracks, shown, year]);
  const nameOnly = opened ?? openId;
  const titles = useMemo(() => (near ? titlesOf(shown, tone) : null), [near, shown, tone]);
  const picked = useRef<Point | null>(null);
  // The live vehicles, and the line of the one open.
  const vehicles = useRef<ReturnType<typeof showVehicles> | null>(null);
  const [vehicleLine, setVehicleLine] = useState<string | null>(null);
  // Lines brought out: by the panel, else an open vehicle's, else a picked line's or stretch's, unless it's a project that's picked.
  const highlight = (transit.highlight ?? (vehicleLine ? [vehicleLine] : alone ? null : transit.kept))?.join() ?? "";
  // Those that keep their strength: with a project picked, none.
  const fading = highlight ? listOf(highlight) : alone ? noLines : null;
  const codes = listOf(highlight)?.map((id) => transit.lines?.get(id)?.code ?? "").join() ?? "";
  const pickedKey = (!alone && transit.picked?.join()) || "";
  const hiddenKey = transit.hidden.join();
  const latest = useRef({ transit, tone, fading, opened, onNetwork, onTitle, titles });
  useEffect(() => {
    latest.current = { transit, tone, fading, opened, onNetwork, onTitle, titles };
  });

  // Told as anything of it changes; off as this goes.
  const show = useMemo(
    () => ({
      tone,
      view,
      hidden: transit.hidden.filter((mode) => mode !== "bus"),
      // At rest it's quiet as it is.
      quiet: quiet && view !== "rest",
      near,
      year,
      lines: listOf(highlight),
      codes: listOf(codes),
      picked: listOf(pickedKey) ?? [],
      hovered,
      building: statuses.construction.color,
      track: marked === opened ? null : trackOf(tracks, marked),
      opened: trackOf(tracks, opened),
      made: outlined,
      titles,
      open: nameOnly,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by what's in it
    [tone, view, near, year, hiddenKey, quiet, highlight, codes, pickedKey, hovered, tracks, marked, opened, outlined, titles, nameOnly],
  );
  useEffect(() => map?.setTransit(show), [map, show]);
  useEffect(() => vehicles.current?.fade(latest.current.fading), [highlight, alone]);
  useEffect(() => {
    if (!map || !near) return;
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
      setDrawn(false);
      latest.current.onNetwork(null);
    };
  }, [map, near]);
  // Gone with this.
  useEffect(() => () => map?.setTransit(null), [map]);
  useEffect(() => {
    if (!drawn) return;
    let gone = false;
    transitNetwork().then(
      (read) => {
        if (!gone) setNetwork(read);
      },
      // Its worker's code didn't come (a deploy since the page was read): it's drawn, and doesn't answer.
      (error) => console.error("The transit network", error),
    );
    return () => {
      gone = true;
    };
  }, [drawn]);
  // Its sections too, for a press on a line to open its stretch at once: at
  // rest only as it's first pointed at (transit-pointer.ts).
  const forward = view !== "rest";
  useEffect(() => {
    if (drawn && forward) loadSections().catch(() => {});
  }, [drawn, forward]);
  // A corridor is one line but in the view by line: vehicles ride that
  // rather than their strands.
  const { lines, vehicles: vehiclesOn, selectedId, vehicle: openVehicle } = transit;
  const vehiclesCode = useLazyPart(vehiclesPart, vehiclesOn);
  useEffect(() => {
    if (view === "speeds") transitSpeeds().then((read) => (speeds.current = read), () => {});
  }, [view]);
  useEffect(() => {
    if (!vehiclesCode || view === "lines" || view === "rest") return;
    vehiclesCode.collapseVehicleStrands(true);
    return () => vehiclesCode.collapseVehicleStrands(false);
  }, [vehiclesCode, view]);

  // Live vehicles, once the lines that colour them are in, unless hidden.
  const sheets = Boolean(transit.onVehicle);
  useEffect(() => {
    if (!map || !vehiclesOn || !lines || !vehiclesCode) return;
    const loading = (is: boolean) => latest.current.transit.onVehiclesLoading?.(is);
    // In a task after the network's: their canvas and its programs take a while to make.
    const soon = window.setTimeout(() => {
      const made = vehiclesCode.showVehicles(vehiclesCode.glVehicleHost(map), lines, {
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
      made.fade(latest.current.fading);
    });
    return () => {
      window.clearTimeout(soon);
      vehicles.current?.stop();
      vehicles.current = null;
      setVehicleLine(null);
      loading(false);
    };
  }, [map, vehiclesOn, lines, sheets, vehiclesCode]);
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
    const showing = () => ({ view: latest.current.transit.view, hidden: latest.current.transit.hidden.filter((mode) => mode !== "bus"), year: latest.current.transit.year });
    /** The projects named on the map now: the middle of each name in the view, and half its size. */
    const titlesNow = () => {
      const view = surface.view();
      return (latest.current.titles?.names ?? []).flatMap(({ id, x, y, project }) => {
        const box = names.current.get(id);
        return box ? [{ project, at: [x * view.scale - view.left + box[0], y * view.scale - view.top + box[1]], half: [box[2], box[3]] }] : [];
      });
    };
    // For the specs, as `ownMapForTests` (planfri-map.tsx).
    if (navigator.webdriver) Object.assign(surface.container, { titlesForTests: titlesNow });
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
          // What runs over what's being built, which at rest is a project as any other.
          if (now.view === "rest") return null;
          const coming = lineUnder(building, at, view, reach, { view: "speeds", hidden: [] });
          return coming && { mode: coming.mode, lines: [], trips: 0, speed: coming.speed, section: null, building: { line: coming.line, name: coming.name ?? undefined } };
        },
        titleAt([x, y]) {
          return titlesNow().find(({ at, half }) => Math.abs(x - at[0]) <= half[0] + 2 && Math.abs(y - at[1]) <= half[1] + 2)?.project ?? null;
        },
        historyAt(at, reach) {
          const year = latest.current.transit.year ?? new Date().getFullYear();
          return lineUnder(network.then.filter(({ opened, closed }) => opened <= year && (closed ?? Infinity) > year), at, surface.view(), reach, { view: "rest", hidden: [], year });
        },
        named: ({ id }) => network.names.some((name) => name.stop === id && names.current.has(name.id)),
        construction: () => building.map(constructionFeature),
      },
      {
        now: () => latest.current,
        vehicles: () => vehicles.current,
        onStation: setHovered,
        onMade: setMade,
        // The open one's track is out already.
        onTitle: (id) => latest.current.onTitle(id === latest.current.opened ? null : id),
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
