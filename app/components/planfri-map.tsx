"use client";
/**
 * The map drawn by the map's own renderer (gl-map/): the baked overview
 * (scripts/bake.ts) and the street map, and over them the projects as
 * ProjectMap draws them: the same project layer (map-project-layer.ts) with
 * its groups, stand-ins, tooltips, hover and focus, its shapes and dots
 * drawn by the renderer (gl-projects.ts); OpenStreetMap's candidates under
 * them for moderators (map-osm.ts, gl-candidates.ts). A drawing map
 * (`draw`) has the drawing's editor instead (map-editor.ts). The map shell
 * (map-shell.tsx) shows the controls over it and hands over to MapLibre
 * (project-map.tsx) for what it doesn't draw.
 */
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import "./map-groups.css";
import "./project-map.css";
import { useTheme } from "./theme-toggle";
import { afterPaint } from "../lib/after-paint";
import { cx } from "../lib/cn";
import type { ListProject } from "../lib/data";
import type { MapView } from "../lib/explore-state";
import { endStill } from "../lib/map-still";
import { mapRested } from "../lib/page-data";
import { bakedBase, basemapEnabled, enturCredit, mapAttribution, osmAttribution } from "../lib/basemap";
import { forgoWorker, glWorkerChosen, maplibreChosen } from "../lib/renderer-choice";
import type { BaseTone } from "./base-style";
import { worldOf, type XY } from "./map-view";
import { GlMap, type PointEvent } from "./gl-map/gl-map";
import { likelyCamera } from "./gl-map/ahead";
import { warm } from "./gl-map/engine";
import { restPaint } from "./gl-map/transit/look";
import type { Mark } from "./gl-map/label-layer";
import { type GlProjectSink, glProjectSink } from "./gl-projects";
import { palettes } from "./map-palette";
import type { GlCandidates } from "./gl-candidates";
import { mapEngine } from "./map-engine";
import { drawLimits, mapLimits, openedOn, openingView } from "./map-opening";
import type { OsmCandidates } from "./map-osm";
import { useDrawingEditor, useLatest, useProjectLayer } from "./map-overlays";
import { candidatesPart, editorPart, streetsPart, transitPart } from "./map-parts";
import { mapPointer, watchContextMenu } from "./map-pointer";
import { useLazyPart } from "./lazy-part";
import { type Ink, rgbaOf } from "./project-paint";
import { rootState } from "./root-state";
import { ScaleBar } from "./scale-bar";
import type { StreetPointer } from "./street-view-layer";
import type { TransitPointer } from "./transit-pointer";
import { underStill } from "./under-still";
import type { EngineProps } from "./map-api";

type Props = EngineProps & {
  /**
   * The deepest zoom it draws the overview at, once it knows (past the baked
   * overview only where it has the street map's style).
   */
  onReach?: (zoom: number) => void;
};

/** The transit layer, where this map draws it (as it comes to: map-shell.tsx). */
const GlTransit = transitPart.component((part) => part.GlTransit);
/** Streets drawn to scale, over the base map's shapes and under its labels. */
const GlStreets = streetsPart.component((part) => part.GlStreets);

/** OpenStreetMap's own map's tiles (map-style.ts's `osmStyle`). */
const osmTiles = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

const noProjects: ListProject[] = [];

/** Where the baked overview is served; the specs' builds draw no base map. */
const baseOf = () => (basemapEnabled() ? bakedBase : null);

/** The map's own colours in its tone, which the projects are drawn with (project-paint.ts), and the keyboard's ring (see project-map.css). */
function inkOf(tone: BaseTone, element: Element | null): Ink {
  const accent = (element && getComputedStyle(element).getPropertyValue("--color-accent").trim()) || "#1f5a43";
  const { road, land } = palettes[tone];
  const { rail, metro, tram } = restPaint[tone];
  return {
    ground: tone === "dark" ? rgbaOf(land) : [1, 1, 1, 1],
    accent: rgbaOf(accent),
    road: rgbaOf(road),
    rail: { rail: rgbaOf(rail), metro: rgbaOf(metro), tram: rgbaOf(tram) },
  };
}

// As this code loads, while the page hydrates: the drawing starts on the
// view the map will most likely open on, its tiles fetched and decoded, so
// the map has them when it's made (gl-map/engine.ts). Not where MapLibre
// alone draws, and this map is never made.
if (typeof window !== "undefined" && !maplibreChosen()) {
  const theme = document.documentElement.getAttribute("data-theme");
  const dark = theme ? theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  try {
    warm({ base: baseOf(), tone: dark ? "dark" : "light", camera: likelyCamera(), worker: glWorkerChosen() });
  } catch {
    // The map, made later, finds out for itself and hands over (map-shell.tsx).
  }
}

export default function PlanfriMap(props: Props) {
  const { projects, selectedId, selectedGroup, layer = "standard", osm, streets, pickedPoints, docked = false, standby = false, frame = false } = props;
  // OpenStreetMap's own map has the railways: the network lies over it only brought forward.
  const transit = layer === "osm" && props.transit?.view === "rest" ? undefined : props.transit;
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<GlMap | null>(null);
  const theme = useTheme();
  // OpenStreetMap's map is light in both tones, as its shapes' halos are.
  const baseTone: BaseTone = theme === "dark" && layer === "standard" ? "dark" : "light";
  const [opened] = useState(() => openedOn(props));
  const drawing = opened.drawing !== null;
  const year = transit?.year ?? null;
  // Whether a project is open, or a station or a line of the network: the others step back.
  const selecting = Boolean(selectedId || selectedGroup?.length || transit?.selectedId);
  // Its own first view is in: the network at rest, no part of what the map
  // comes up with, waits for that with its code and its files.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!map || settled) return;
    const rest = () => setSettled(true);
    map.on("idle", rest);
    return () => void map.off("idle", rest);
  }, [map, settled]);
  const latest = useLatest({ ...props, baseTone, standby });
  // What the root says of the map, only while it's the map in use.
  const states = useRef(rootState());
  useLayoutEffect(() => {
    states.current.standby(standby);
  }, [standby]);
  const still = useRef<ReturnType<typeof underStill> | null>(null);
  // What draws the projects; under them, OpenStreetMap's candidates while
  // there are any, and the transit layer while it's on.
  const sink = useRef<GlProjectSink | null>(null);
  const candidates = useRef<{ layer: OsmCandidates; drawn: GlCandidates } | null>(null);
  const transitPointer = useRef<TransitPointer | null>(null);
  const streetsPointer = useRef<StreetPointer | null>(null);

  // The projects; none on a drawing map. Going (`standby`), they stay drawn
  // as they were while the map fades, but their groups and stand-ins go at
  // once, MapLibre's taking over.
  const { layer: projectLayer, highlight, layOut, absorb } = useProjectLayer(map && !standby && !drawing ? map.surface : null, props, () => {
    const made = glProjectSink(map!, inkOf(baseTone, container.current));
    made.setSelecting(selecting);
    made.setYear(year);
    sink.current = made;
    return {
      sink: made,
      // The base map's labels keep clear of the dots and groups, and the
      // cities named on groups leave their own labels out.
      onMarks(marks) {
        map!.setHidden(
          new Set(marks.cities ?? []),
          marks.features.map((feature): Mark => {
            const [lng, lat] = feature.geometry.coordinates;
            const half = feature.properties.size / 2;
            return [...worldOf([lat, lng]), -half, -half, half, half];
          }),
        );
        still.current?.groupsUp();
      },
      gone() {
        sink.current = null;
        if (latest.current.standby) made.freeze();
      },
    };
  });
  const editorCode = useLazyPart(editorPart, drawing);
  const editor = useDrawingEditor(map && !standby && drawing ? map.surface : null, editorCode, props, (at) => candidates.current?.layer.pointer.at(at) ?? null);

  // Made again, at the view it had, where it can't go on: its worker can't
  // draw here, or the browser took its graphics context (a phone short of
  // memory, a driver reset). Twice at most for the latter: then MapLibre.
  const [making, setMaking] = useState(0);
  const remade = useRef<{ view: MapView | null; lost: number }>({ view: null, lost: 0 });
  // The map, made once, where it opens.
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const covered = () => ({ left: latest.current.leftInset?.() ?? 0, bottom: latest.current.bottomInset?.() ?? 0 });
    const opening = () =>
      remade.current.view ?? openingView({ width: element.clientWidth, height: element.clientHeight }, opened, latest.current.openAt?.() ?? null, covered());
    const { min: minZoom, max: maxZoom, snap: zoomSnap } = drawing ? drawLimits : mapLimits;
    const worker = glWorkerChosen();
    const map = new GlMap({
      container: element,
      ...opening(),
      minZoom,
      maxZoom,
      zoomSnap,
      tone: latest.current.baseTone,
      base: baseOf(),
      worker,
      // The container is followed by the engine (map-engine.ts).
      trackResize: false,
      // A drawing map's clicks are its points, however quick.
      doubleClickZoom: !drawing,
      cooperative: opened.frame !== null && window.parent !== window,
      covered,
    });
    // What each frame drew, for scripts/perf.ts; only in a browser run by automation.
    if (navigator.webdriver) Object.assign(element, { glMapForTests: map });
    if (drawing) endStill(false, true);
    const under = (still.current = underStill(map.surface));
    // Whether the base map has drawn everything for the view; for tests.
    states.current.attach(element.parentElement);
    const busy = () => states.current.set("data-basemap", "loading");
    busy();
    map.on("movestart", busy);
    map.on("idle", () => {
      states.current.set("data-basemap", "idle");
      mapRested();
      under.drawn();
      latest.current.onIdle?.();
    });
    let up = false;
    let again = false;
    const makeAgain = () => {
      again = true;
      remade.current.view = { center: map.getCenter(), zoom: map.getZoom() };
      setMaking((times) => times + 1);
    };
    map.on("error", (error?: unknown) => {
      if (again) return;
      if (worker && !up) {
        forgoWorker(!remade.current.lost && String(error).includes("No WebGL2"));
        return makeAgain();
      }
      if (up && remade.current.lost < 2) {
        remade.current.lost++;
        // Out of sight, a context may not be had, nor needed.
        if (!document.hidden) return makeAgain();
        return document.addEventListener("visibilitychange", makeAgain, { once: true });
      }
      endStill(false, true);
      latest.current.onFail?.();
    });
    map.on("load", () => {
      up = true;
      // The baked overview's deepest tiles drawn up to twice their size; the
      // street map, made as it's needed, beyond. With no base map (the specs'
      // builds), there's only the projects to draw, at any zoom.
      latest.current.onReach?.(map.streets || !baseOf() ? maxZoom : 9);
    });
    map.on("gesturestart", () => latest.current.onGestureStart?.());
    map.on("usermove", () => latest.current.onUserMove?.());
    const engine = mapEngine(map.surface, {
      covered,
      opening,
      kept: !opened.frame && !drawing,
      onView: (view) => latest.current.onViewChange?.(view),
      highlight,
    });
    setMap(map);
    latest.current.onReady?.(engine);
    return () => {
      document.removeEventListener("visibilitychange", makeAgain);
      engine.remove();
      under.remove();
      if (!again) endStill(false, true);
      setMap(null);
      map.remove();
    };
  }, [opened, drawing, making, latest, highlight]);

  // The pointer over the map.
  useEffect(() => {
    if (!map) return;
    const { surface, canvas } = map;
    const answering = () => ({
      projects: projectLayer.current,
      candidates: candidates.current?.layer ?? null,
      transit: transitPointer.current,
      streets: streetsPointer.current,
      ...(drawing && { editor: editor.current }),
    });
    const pointer = mapPointer(surface, answering, () => {
      latest.current.onSelect?.(null);
      latest.current.osm?.onSelect(null);
    });
    canvas.addEventListener("pointerdown", pointer.down);
    const click = ({ x, y, original }: PointEvent) => pointer.click([x, y], original as MouseEvent);
    map.on("dragstart", pointer.dragStart);
    map.on("dragend", pointer.dragEnd);
    map.on("click", click as never);
    // Specs read what the map draws off the map itself (tests/support.ts),
    // only in a browser run by automation.
    const toView = (points: XY[] = []) => {
      const view = surface.view();
      return points.map(([x, y]) => [x * view.scale - view.left, y * view.scale - view.top]);
    };
    const projectAt = (x: number, y: number) => projectLayer.current?.pointer.at([x, y])?.drawn.project.id ?? null;
    if (navigator.webdriver)
      Object.assign(surface.container, {
        ownMapForTests: {
          drawnLayers: (id: string) => sink.current?.drawnLayers(id) ?? {},
          // Points on a project (or a candidate's line) in the container,
          // and what the map takes a press at one for.
          pointsOf: (id: string) => toView(sink.current?.pointsOf(id)),
          projectAt,
          candidatePointsOf: (id: string) => toView(candidates.current?.drawn.pointsOf(id)),
          candidateAt: (x: number, y: number) => (projectAt(x, y) ? null : (candidates.current?.layer.pointer.at([x, y]) ?? null)),
          moving: () => map.isMoving() || Boolean(projectLayer.current?.settling()),
          canvas,
        },
      });
    return () => {
      pointer.remove();
      canvas.removeEventListener("pointerdown", pointer.down);
      map.off("dragstart", pointer.dragStart);
      map.off("dragend", pointer.dragEnd);
      map.off("click", click as never);
    };
  }, [map, drawing, projectLayer, editor, latest]);
  // Right clicks, only while someone asks for them.
  const contextMenu = props.onContextMenu !== undefined;
  useEffect(() => {
    if (!map || !contextMenu) return;
    return watchContextMenu(map.canvas, ({ clientX: x, clientY: y }) => {
      const { left, top } = map.canvas.getBoundingClientRect();
      latest.current.onContextMenu?.({ point: map.unproject(x - left, y - top), zoom: map.getZoom(), x, y });
    });
  }, [map, contextMenu, latest]);

  // OpenStreetMap's candidates, while there are any (their mode), under the
  // projects; drawn by the renderer, answering as on MapLibre's map. One
  // picked: the others step back.
  const lines = osm?.lines.length ? osm.lines : null;
  const candidatesCode = useLazyPart(candidatesPart, lines !== null);
  const picked = osm?.selectedId ?? null;
  const pickedBefore = useRef(picked);
  useEffect(() => {
    if (!map || standby || !lines || !candidatesCode) return;
    const { glCandidates, osmCandidates } = candidatesCode;
    const drawn = glCandidates(map, lines, inkOf(latest.current.baseTone, container.current).ground);
    const layer = osmCandidates(map.surface, lines, {
      state: drawn.state,
      // Drawing, a press makes the line the drawing.
      draw: drawing,
      picked: () => latest.current.pickedPoints ?? [],
      selected: () => pickedBefore.current,
      onSelect: (id) => latest.current.osm?.onSelect(id),
    });
    drawn.setSelecting(!drawing && Boolean(pickedBefore.current));
    candidates.current = { layer, drawn };
    return () => {
      candidates.current = null;
      layer.destroy();
      drawn.remove();
    };
  }, [map, standby, lines, drawing, candidatesCode, latest]);
  useEffect(() => {
    const before = pickedBefore.current;
    pickedBefore.current = picked;
    candidates.current?.drawn.setSelecting(!drawing && Boolean(picked));
    if (before !== picked) candidates.current?.layer.select(before, picked);
  }, [picked, drawing]);

  // With the project itself (map-overlays.ts).
  useEffect(() => afterPaint(() => sink.current?.setSelecting(selecting)), [selecting]);
  useEffect(() => {
    sink.current?.setYear(year);
  }, [year]);
  useEffect(() => {
    map?.setTone(baseTone);
    const ink = inkOf(baseTone, container.current);
    sink.current?.setInk(ink);
    candidates.current?.drawn.setHalo(ink.ground);
  }, [map, baseTone]);
  useEffect(() => {
    map?.setRaster(layer === "osm" && basemapEnabled() ? osmTiles : null);
  }, [map, layer]);

  return (
    <div
      className="relative isolate h-full w-full overflow-clip bg-surface-muted"
      data-project-map={standby ? undefined : ""}
      data-map-renderer="gl"
      data-map-style={layer}
      data-base-tone={baseTone}
      data-selection={selecting ? "" : undefined}
      data-transit={transit && transit.view !== "rest" ? "" : undefined}
      data-draw-picked-points={drawing && pickedPoints?.length ? "" : undefined}
      data-drawing={drawing ? "true" : undefined}
      data-credits={docked ? "docked" : undefined}
    >
      <div
        ref={container}
        className={cx("absolute inset-0 h-full w-full font-sans", drawing && "is-drawing")}
        role="region"
        aria-label={drawing ? "Tegn prosjektområdet på kartet" : "Prosjektkart"}
        // Once the map is up and takes input; for tests.
        data-map-view={map && !standby && (!drawing || editorCode) ? "" : undefined}
        style={{ contain: "strict" } as CSSProperties}
      />
      {!docked && (
        <p className="map-attribution" data-map-attribution={standby ? undefined : ""} dangerouslySetInnerHTML={{ __html: (layer === "osm" ? osmAttribution : mapAttribution) + (transit ? ` · ${enturCredit}` : "") }} />
      )}
      {transit && !drawing && !frame && (settled || transit.view !== "rest" || transit.year != null) && (
        <GlTransit
          map={map}
          pointerRef={transitPointer}
          transit={transit}
          tone={baseTone}
          // While projects share the map, the network steps back.
          quiet={Boolean(projects?.length)}
          shown={projects ?? noProjects}
          onNetwork={(state) => states.current.set("data-transit-network", state)}
          onAbsorb={absorb}
          onTitle={highlight}
          openId={selectedId ?? null}
        />
      )}
      {map && streets && <GlStreets map={map} pointerRef={streetsPointer} streets={streets} active={!standby} layOut={layOut} />}
      {map && !frame && <ScaleBar surface={map.surface} standby={standby} />}
    </div>
  );
}
