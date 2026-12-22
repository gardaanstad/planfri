"use client";
/**
 * The map drawn by MapLibre, where the map's own renderer can't draw
 * (map-shell.tsx, which shows the controls over it): its style, composed
 * from what's on (the base map, the transit layer, OpenStreetMap's
 * candidates, the projects), and what's MapLibre's own of what the two
 * engines have alike (map-engine.ts, map-overlays.ts, map-pointer.ts).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "./map-groups.css";
import "./project-map.css";
import { useTheme } from "./theme-toggle";
import { Building2, X } from "lucide-react";
import { cx } from "../lib/cn";
import { reducedMotion } from "../lib/media";
import { endStill } from "../lib/map-still";
import { iconButton } from "../lib/ui";
import { rootState } from "./root-state";
import { palettes } from "./map-palette";
import { addRoadSign, placeRoadSigns, roadSignSource } from "./road-style";
import { warmMapPrograms } from "./map-warmup";
import { reportError } from "../lib/page-errors";
import {
  addBaseImage,
  type BaseTone,
  basemapEnabled,
  baseStyleNow,
  cityLabelFilters,
  enturCredit,
  localize,
  mapAttribution,
  type MapLayer,
  osmAttribution,
  projectMarks,
  type ProjectMarks,
  readBaseStyle,
  transformBasemapRequest,
  withoutCities,
} from "./map-style";
import { emptyCollection, emptyProjectData, maplibreProjectSink, projectLayers, projectSources, selectingState } from "./maplibre-projects";
import { maplibreSurface } from "./maplibre-surface";
import type { EngineProps } from "./map-api";
import * as mapEditor from "./map-editor";
import { mapEngine } from "./map-engine";
import { drawLimits, mapLimits, openedOn, openingView } from "./map-opening";
import { type OsmCandidates, osmCandidates, osmFeatures, osmLayers, osmSelectingState, osmSource } from "./map-osm";
import { useDrawingEditor, useLatest, useProjectLayer } from "./map-overlays";
import { mapPointer, watchContextMenu } from "./map-pointer";
import { type TransitKit, useTransitKit, useTransitLayer } from "./map-transit";
import { glZoom, watchRemoval, type XY, zoomOf } from "./map-view";
import { ScaleBar } from "./scale-bar";
import { lazyPart } from "./lazy-part";
import type { StreetPointer } from "./street-view-layer";
import type { TransitPointer } from "./transit-pointer";
import { underStill } from "./under-still";

/** Streets drawn to scale, over the base map's shapes and under its labels: loaded with the first to show. */
const MapStreets = lazyPart(() => import("./map-streets")).component((part) => part.MapStreets);

/** The cities named on groups, in order, whose own labels the overview leaves out. */
const namedCities = (marks: ProjectMarks) => [...(marks.cities ?? [])].sort();

/** The halo round shapes and dots, in the base map's tone (see project-map.css). */
const haloOf = (tone: BaseTone) => (tone === "dark" ? palettes.dark.land : "#ffffff");

// MapLibre's workers start as its code comes in, while the page renders,
// rather than once the map is made, which holds up the projects' first draw.
if (typeof window !== "undefined") maplibregl.prewarm();

/**
 * The map, or null where WebGL won't start (MapLibre throws): a phone short
 * of GPU memory, or one whose GPU process just restarted. Thrown from the
 * effect that makes it, it took the whole page with it; without the map,
 * the list and the rest still work.
 */
function startMap(options: maplibregl.MapOptions) {
  try {
    return new maplibregl.Map(options);
  } catch (error) {
    console.error(error);
    reportError("map", error);
    return null;
  }
}

/** No base map (Playwright runs, see basemapEnabled): the page shows through. */
const blankStyle: maplibregl.StyleSpecification = { version: 8, sources: {}, layers: [] };

/** Leaves at full speed and settles gently, sharper than MapLibre's own curve. */
const easeOut = (t: number) => 1 - (1 - t) ** 4;
/** Resolves once the next frame has been painted. */
const afterPaint = () => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve)));

export default function ProjectMap(props: EngineProps) {
  const { projects, selectedId, selectedGroup, layer = "standard", osm, streets, pickedPoints, docked = false, standby = false, frame = false } = props;
  const container = useRef<HTMLDivElement>(null);
  // The map is made, and takes moves and input.
  const [map, setMap] = useState<maplibregl.Map | null>(null);
  // Its style is in: what's added to it can be.
  const [styled, setStyled] = useState(false);
  // Counts styles set afresh, so what's added to the map follows each.
  const [styleCount, setStyleCount] = useState(0);
  // WebGL won't start here at all, which the shell says.
  const [blocked, setBlocked] = useState(false);
  const [mapMessage, setMapMessage] = useState("");
  const [opened] = useState(() => openedOn(props));
  const drawing = opened.drawing !== null;
  // Drawing maps and previews have no transit layer.
  const transit = drawing || frame ? null : (props.transit ?? null);
  const speeds = transit?.speeds ?? false;
  const latest = useLatest(props);
  const theme = useTheme();
  const baseTone: BaseTone = theme === "dark" && layer === "standard" ? "dark" : "light";
  // What the root says of the map, only while it's the map in use.
  const states = useRef(rootState());
  useLayoutEffect(() => {
    states.current.standby(standby);
  }, [standby]);
  const still = useRef<ReturnType<typeof underStill> | null>(null);
  // What draws the projects, holding their sources' data for a style set
  // afresh; the candidates, and their data as last given to the map, which
  // the style carries likewise; and the transit layer.
  const sink = useRef<ReturnType<typeof maplibreProjectSink> | null>(null);
  const candidates = useRef<OsmCandidates | null>(null);
  const osmData = useRef(emptyCollection());
  const transitPointer = useRef<TransitPointer | null>(null);
  const streetsPointer = useRef<StreetPointer | null>(null);
  // The projects' dots and groups as last placed, for the base map's labels
  // to keep clear of (see projectMarks), and what sets them on the map.
  const marksRef = useRef<ProjectMarks>({ type: "FeatureCollection", features: [], cities: [] });
  const labelMarks = useRef<(() => void) | null>(null);
  // Sets the style afresh from what's on now; set once the map is made.
  const restyle = useRef(() => {});
  // The base style as last read, before it's made ours, and its layer;
  // null without one.
  const baseJson = useRef<maplibregl.StyleSpecification | null>(null);
  const baseLayer = useRef<MapLayer | null>(null);
  // The transit layer's code, once it's first turned on.
  const kitRef = useRef<TransitKit | null>(null);
  const kit = useTransitKit(transit !== null, kitRef);

  // What the style is made from, read as it's made.
  const quietTransit = Boolean(projects?.length);
  const transitQuiet = useRef(quietTransit);
  const styleInputs = useRef({ layer, tone: baseTone, transit: false, speeds, selecting: false, osmSelecting: false });
  /** The whole style, for the map once there is one (`live`): the base map, the transit layer, the candidates, the projects. */
  const compose = (live: maplibregl.Map | null): maplibregl.StyleSpecification => {
    const { layer, tone, transit, speeds, selecting, osmSelecting } = styleInputs.current;
    const base = baseJson.current;
    let style = !base ? blankStyle : layer === "standard" ? localize(base, tone, namedCities(marksRef.current)) : base;
    const kit = kitRef.current;
    if (transit && kit) {
      style = kit.withTransit(style, tone, transitQuiet.current, speeds);
      style = kit.withBusRoute(style, live);
    }
    // What the map placed itself (the road signs, the marks keeping labels
    // clear of the projects) carries over as it is.
    const sources = { ...style.sources };
    for (const id of [roadSignSource, projectMarks]) {
      const source = live?.style ? live.getSource<maplibregl.GeoJSONSource>(id) : undefined;
      if (source && sources[id]) sources[id] = source.serialize();
    }
    const halo = haloOf(tone);
    // The candidates' source and layers only while there are any (their mode).
    const withCandidates = osmData.current.features.length > 0;
    const accent = (container.current && getComputedStyle(container.current).getPropertyValue("--color-accent").trim()) || "#1f5a43";
    const { shapes, dots } = sink.current?.data ?? emptyProjectData();
    return {
      ...style,
      state: {
        ...style.state,
        [selectingState]: { default: selecting },
        [osmSelectingState]: { default: osmSelecting },
      },
      sources: {
        ...sources,
        ...(withCandidates && { [osmSource]: { type: "geojson", data: osmData.current, promoteId: "id" } }),
        ...projectSources(shapes, dots),
      },
      layers: [...style.layers, ...(withCandidates ? osmLayers(halo) : []), ...projectLayers({ halo, accent })],
    };
  };

  // The projects, drawn once the style is in; under the map's own renderer,
  // once this map takes over from it, so their groups and stand-ins are
  // never on the page twice.
  const { layer: projectLayer, highlight, layOut } = useProjectLayer(map && styled && !standby ? maplibreSurface(map) : null, props, () => {
    const made = maplibreProjectSink(map!);
    sink.current = made;
    return {
      sink: made,
      onMarks(marks) {
        marksRef.current = marks;
        labelMarks.current?.();
        still.current?.groupsUp();
      },
    };
  });
  const streetTone = useCallback(() => styleInputs.current.tone, []);
  const editor = useDrawingEditor(map && !standby && drawing ? maplibreSurface(map) : null, mapEditor, props, (at) => candidates.current?.pointer.at(at) ?? null);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const covered = () => ({ left: latest.current.leftInset?.() ?? 0, bottom: latest.current.bottomInset?.() ?? 0 });
    const opening = () => openingView({ width: element.clientWidth, height: element.clientHeight }, opened, latest.current.openAt?.() ?? null, covered());
    // Made with its base map when its style is at hand, as the overview's
    // always is: its tiles are asked for at once, and the style isn't set a
    // second time as the map comes up.
    const startLayer = styleInputs.current.layer;
    const startBase = basemapEnabled() ? baseStyleNow(startLayer) : null;
    baseJson.current = startBase;
    baseLayer.current = startBase && startLayer;
    const { min, max, snap } = drawing ? drawLimits : mapLimits;
    const { center, zoom } = opening();
    const map = startMap({
      container: element,
      style: compose(null),
      // The style is ours, made by code: checked while developing, not on
      // every visit, where checking all of it held up the map's first frame.
      validateStyle: import.meta.env.DEV,
      // The tiles of Norway's whole views come from this site (map-style.ts).
      transformRequest: transformBasemapRequest,
      center: [center[1], center[0]],
      zoom: glZoom(zoom),
      minZoom: glZoom(min),
      maxZoom: glZoom(max),
      zoomSnap: snap,
      doubleClickZoom: !drawing,
      // A map of places: north stays up, and it lies flat.
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      maxPitch: 0,
      // The container is followed by the engine (map-engine.ts).
      trackResize: false,
      attributionControl: false,
      // Labels fade in, MapLibre's way, rather than showing at once: with no
      // fade, MapLibre places every label afresh on every frame of a pan
      // or zoom, most of a frame's work. Faded, it places them every 300 ms.
      fadeDuration: 300,
      // A 3x phone's canvas at full density is 5 MP to fill each frame; at
      // 2x the map looks the same and costs less than half.
      pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
    });
    if (!map) {
      endStill(false, true);
      setBlocked(true);
      latest.current.onFail?.();
      return;
    }
    const surface = maplibreSurface(map, covered);
    // Finn's wheel: a notch zooms half a level, and the map rests on its
    // zoom steps (zoomSnap). A trackpad zooms freely, as a pinch does, and
    // settles on the nearest step after (below).
    map.scrollZoom.setWheelZoomRate(1 / 100);
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();
    const canvas = map.getCanvas();
    // What the map's still waits on (map-still.css).
    canvas.setAttribute("data-map-canvas", "");
    watchRemoval(map);
    // The programs the map will draw with, compiled while the page is idle
    // rather than in the frame a zoom or a project first needs them.
    const stopWarming = opened.frame ? undefined : warmMapPrograms(map);
    // Specs read what the map draws off the map itself (tests/support.ts),
    // only in a browser run by automation.
    if (navigator.webdriver) Object.assign(element, { mapForTests: map });
    // Before the style is in, MapLibre throws: set once it loads.
    restyle.current = () => {
      if (map.style) map.setStyle(compose(map), { diff: true, validate: import.meta.env.DEV });
    };
    // Its sources are there once the style is read, before anything has
    // drawn: the projects go in then, so the first frame draws them.
    map.once("style.load", () => setStyled(true));
    if (drawing || opened.frame) endStill(false, true);
    const under = (still.current = underStill(surface));
    map.on("styleimagemissing", ({ id }: { id: string }) => {
      if (!addBaseImage(map, id) && !kitRef.current?.addTransitImage(map, id)) addRoadSign(map, id);
    });
    // A style built afresh (rather than changed in place) starts with
    // nothing added and no feature state. MapLibre says "style.load" after
    // every change in place too; only a new style object is a new build.
    let built: unknown = null;
    map.on("style.load", () => {
      if (map.style === built) return;
      built = map.style;
      setStyleCount((count) => count + 1);
      projectLayer.current?.restate();
      candidates.current?.restate();
    });

    const pointer = mapPointer(
      surface,
      () => ({
        projects: projectLayer.current,
        candidates: candidates.current,
        transit: transitPointer.current,
        streets: streetsPointer.current,
        ...(drawing && { editor: editor.current }),
      }),
      () => {
        latest.current.onSelect?.(null);
        latest.current.osm?.onSelect(null);
      },
    );
    // Moves by hand; the map's own framing moves it too, so its events
    // can't tell them apart.
    const userMove = () => latest.current.onUserMove?.();
    const gesture = () => {
      userMove();
      latest.current.onGestureStart?.();
    };
    map.on("dragstart", () => {
      gesture();
      pointer.dragStart();
    });
    map.on("dragend", pointer.dragEnd);
    map.on("mousedown", (event) => pointer.down(event.originalEvent));
    map.on("click", ({ point, originalEvent }) => pointer.click([point.x, point.y], originalEvent));
    // Where the last pinch or trackpad zoom was, for it to settle around.
    let around: XY | null = null;
    const at = (x: number, y: number) => {
      const box = element.getBoundingClientRect();
      around = [x - box.left, y - box.top];
    };
    element.addEventListener("dblclick", gesture);
    const listen = { passive: true };
    const pinch = (event: TouchEvent) => {
      if (event.touches.length > 1) gesture();
    };
    const pinchMove = ({ touches: [a, b] }: TouchEvent) => {
      if (b) at((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
    };
    const wheel = (event: WheelEvent) => {
      userMove();
      at(event.clientX, event.clientY);
    };
    const key = (event: KeyboardEvent) => {
      if (/^(Arrow\w+|\+|-|=)$/.test(event.key)) userMove();
    };
    element.addEventListener("touchstart", pinch, listen);
    element.addEventListener("touchmove", pinchMove, listen);
    element.addEventListener("wheel", wheel, listen);
    element.addEventListener("keydown", key);
    // A pinch or a trackpad's zoom ends wherever it lets go; the map then
    // settles on the nearest zoom step, around where it was, as views at
    // rest always lie on them.
    map.on("moveend", (event: { originalEvent?: Event; settling?: boolean }) => {
      if (!event.originalEvent) return;
      const zoom = map.getZoom();
      const snapped = Math.round(zoom / snap) * snap;
      if (Math.abs(zoom - snapped) < 1e-6) return;
      // Not where the map comes to rest: the view is reported once it has.
      event.settling = true;
      map.easeTo({
        zoom: snapped,
        around: map.unproject(around ?? [element.clientWidth / 2, element.clientHeight / 2]),
        duration: reducedMotion() ? 0 : 200,
        easing: easeOut,
      });
    });
    const engine = mapEngine(surface, {
      covered,
      opening,
      kept: !opened.frame && !drawing,
      onView: (view) => latest.current.onViewChange?.(view),
      highlight,
    });
    setMap(map);
    latest.current.onReady?.(engine);
    return () => {
      pointer.remove();
      engine.remove();
      under.remove();
      element.removeEventListener("dblclick", gesture);
      element.removeEventListener("touchstart", pinch);
      element.removeEventListener("touchmove", pinchMove);
      element.removeEventListener("wheel", wheel);
      element.removeEventListener("keydown", key);
      restyle.current = () => {};
      endStill(false, true);
      setMap(null);
      setStyled(false);
      stopWarming?.();
      map.remove();
    };
  }, [opened, drawing, latest, highlight, projectLayer, editor]);

  // The base map: read and set as the map comes up, without holding up the
  // projects, which draw first; set afresh for another layer.
  useEffect(() => {
    if (!styled || !map) return;
    // Whether the base map has drawn everything for the view; for tests.
    states.current.attach(map.getContainer().parentElement);
    const idle = (value: boolean) => states.current.set("data-basemap", value ? "idle" : "loading");
    styleInputs.current.layer = layer;
    if (!basemapEnabled()) {
      idle(true);
      endStill(false, true);
      // Drawn whenever the map is still: there's nothing else to wait for.
      const rest = () => latest.current.onIdle?.();
      map.on("idle", rest);
      if (map.loaded() && !map.isMoving()) queueMicrotask(rest);
      return () => {
        map.off("idle", rest);
      };
    }
    idle(false);
    let removed = false;
    let failures = 0;
    const failed = () => {
      setMapMessage("Kartet kunne ikke lastes. Prøv et annet kartlag.");
    };
    // Idle only counts once this base map's style is in: at once if the
    // map was made with it.
    let received = baseLayer.current === layer && Boolean(baseJson.current);
    if (!received)
      void Promise.all([readBaseStyle(layer), afterPaint()]).then(
        ([style]) => {
          if (removed) return;
          baseJson.current = style;
          baseLayer.current = layer;
          received = true;
          restyle.current();
        },
        () => {
          if (!removed) failed();
        },
      );
    const busy = () => idle(false);
    const rest = () => {
      if (!received) return;
      idle(true);
      still.current?.drawn();
      latest.current.onIdle?.();
    };
    const error = () => {
      if (++failures <= 4) return;
      failed();
      endStill(false, true);
    };
    // Only after failures, so loading tiles doesn't touch React state.
    const data = () => {
      if (!failures) return;
      failures = 0;
      setMapMessage("");
    };
    map.on("dataloading", busy);
    map.on("movestart", busy);
    map.on("idle", rest);
    map.on("error", error);
    map.on("data", data);
    return () => {
      removed = true;
      map.off("dataloading", busy);
      map.off("movestart", busy);
      map.off("idle", rest);
      map.off("error", error);
      map.off("data", data);
    };
  }, [map, styled, layer, latest]);
  // The overview's road signs, and the marks keeping its labels clear of
  // the projects, follow each style.
  useEffect(() => {
    if (!styled || !map) return;
    const stopSigns = placeRoadSigns(map);
    // The marks as last given to their source, and that source: one set
    // afresh (a style built anew, the overview chosen again) starts with
    // the marks the style carried, or none.
    let marksPushed: ProjectMarks | null = null;
    let pushedTo: maplibregl.Source | undefined;
    const push = () => {
      const source = map.getSource<maplibregl.GeoJSONSource>(projectMarks);
      if (!source) return;
      if (source !== pushedTo) {
        pushedTo = source;
        marksPushed = null;
      }
      const next = marksRef.current;
      if (marksPushed !== next) {
        // A source as it starts, with nothing to mark yet, is left so.
        if (marksPushed || next.features.length)
          source.setData({ type: "FeatureCollection", features: next.features });
        marksPushed = next;
      }
      // Refiltering lays the labels' tiles out again: only when it changes.
      // The overview's labels only: it's the map the groups are named on.
      // The style is made with them as they stand (compose), so this is
      // only for groups placed since.
      const names = namedCities(next);
      const overview = styleInputs.current.layer === "standard" ? baseJson.current : null;
      for (const [id, filter] of overview ? cityLabelFilters() : []) {
        if (!map.getLayer(id)) continue;
        const wanted = withoutCities(filter, names);
        if (JSON.stringify(map.getFilter(id)) !== JSON.stringify(wanted))
          map.setFilter(id, wanted, { validate: import.meta.env.DEV });
      }
    };
    labelMarks.current = push;
    // Whether the transit layer's network is in; for tests.
    const sourced = (event: maplibregl.MapSourceDataEvent) => {
      if (event.sourceId === "transit" && event.isSourceLoaded) states.current.set("data-transit-network", "loaded");
    };
    map.on("styledata", push);
    map.on("sourcedata", sourced);
    push();
    return () => {
      stopSigns();
      labelMarks.current = null;
      map.off("styledata", push);
      map.off("sourcedata", sourced);
    };
  }, [map, styled]);
  // The tone, the transit layer and what it shows set the style afresh in
  // place: the overview's two tones share their tiles, so switching between
  // them only repaints. The layer's style comes with its code.
  const withTransit = transit !== null && kit !== null;
  const composed = useRef("");
  useEffect(() => {
    Object.assign(styleInputs.current, { tone: baseTone, transit: withTransit, speeds });
    if (!styled) return;
    if (!withTransit) states.current.set("data-transit-network", null);
    // The theme sets the focus ring's colour.
    const signature = [baseTone, theme, withTransit, speeds].join();
    const first = !composed.current;
    if (signature === composed.current) return;
    composed.current = signature;
    if (!first) restyle.current();
  }, [styled, baseTone, theme, withTransit, speeds]);
  useEffect(() => {
    transitQuiet.current = quietTransit;
    if (map && styled && withTransit) kit?.setTransitQuiet(map, quietTransit);
  }, [map, styled, withTransit, styleCount, kit, quietTransit]);
  const vehiclesLoading = useTransitLayer(styled ? map : null, transitPointer, {
    styleCount,
    kit,
    transit,
    tone: () => styleInputs.current.tone,
    quiet: () => transitQuiet.current,
  });
  // Right clicks, only while someone asks for them.
  const contextMenu = props.onContextMenu !== undefined;
  useEffect(() => {
    if (!map || !contextMenu) return;
    return watchContextMenu(map.getCanvasContainer(), ({ clientX: x, clientY: y }) => {
      const { left, top } = map.getCanvas().getBoundingClientRect();
      const { lat, lng } = map.unproject([x - left, y - top]);
      latest.current.onContextMenu?.({ point: [lat, lng], zoom: zoomOf(map), x, y });
    });
  }, [map, contextMenu, latest]);

  // One open or picked: the others step back. Global state, so nothing is
  // read again.
  const selecting = !drawing && Boolean(selectedId || selectedGroup?.length);
  const picked = osm?.selectedId ?? null;
  const osmSelecting = !drawing && Boolean(picked);
  useEffect(() => {
    Object.assign(styleInputs.current, { selecting, osmSelecting });
    if (!styled || !map) return;
    try {
      for (const [name, value] of [[selectingState, selecting], [osmSelectingState, osmSelecting]] as const)
        if (map.getGlobalState()[name] !== value) map.setGlobalStateProperty(name, value);
    } catch {
      /* A style still being read (built afresh) throws; it takes the inputs' value as it's made. */
    }
  }, [map, styled, selecting, osmSelecting, styleCount]);
  // OpenStreetMap's candidates, while there are any (their mode).
  const lines = osm?.lines;
  const pickedBefore = useRef(picked);
  useEffect(() => {
    if (!styled || !map) return;
    osmData.current = osmFeatures(lines ?? []);
    const source = map.getSource<maplibregl.GeoJSONSource>(osmSource);
    // The style has the candidates' layers only while there are any.
    if (Boolean(source) !== osmData.current.features.length > 0) restyle.current();
    else source?.setData(osmData.current);
    // Their stand-ins and pointer only on the map in use (map-shell.tsx).
    if (!lines?.length || standby) return;
    const made = osmCandidates(maplibreSurface(map), lines, {
      state: (id, state) => map.setFeatureState({ source: osmSource, id }, state),
      // Drawing, a press makes the line the drawing.
      draw: drawing,
      picked: () => latest.current.pickedPoints ?? [],
      selected: () => pickedBefore.current,
      onSelect: (id) => latest.current.osm?.onSelect(id),
    });
    candidates.current = made;
    return () => {
      candidates.current = null;
      made.destroy();
    };
  }, [map, styled, drawing, lines, standby, latest]);
  useEffect(() => {
    const before = pickedBefore.current;
    pickedBefore.current = picked;
    if (before !== picked) candidates.current?.select(before, picked);
  }, [picked]);

  return (
    <div
      // The map's own layers stay inside, below the page's own layers.
      className="relative isolate h-full w-full overflow-clip bg-surface-muted"
      data-project-map={standby ? undefined : ""}
      data-selection={selecting ? "" : undefined}
      data-transit={transit ? "" : undefined}
      data-draw-picked-points={drawing && pickedPoints?.length ? "" : undefined}
      data-drawing={drawing ? "true" : undefined}
      data-map-style={layer}
      data-credits={docked ? "docked" : undefined}
      data-base-tone={baseTone}
    >
      <div
        ref={container}
        className={cx("absolute inset-0 h-full w-full font-sans", drawing && "is-drawing")}
        role="region"
        aria-label={drawing ? "Tegn prosjektområdet på kartet" : "Prosjektkart"}
        // Once the map is up and takes input; for tests.
        data-map-view={styled && !standby ? "" : undefined}
      />
      {!docked && (
        <p className="map-attribution" data-map-attribution={standby ? undefined : ""} dangerouslySetInnerHTML={{ __html: (layer === "osm" ? osmAttribution : mapAttribution) + (transit ? ` · ${enturCredit}` : "") }} />
      )}
      {streets && <MapStreets map={map} styled={styled} pointerRef={streetsPointer} streets={streets} active={!standby} tone={streetTone} layOut={layOut} />}
      {map && !frame && <ScaleBar surface={maplibreSurface(map)} standby={standby} />}
      {mapMessage && (
        <div
          className="absolute top-18.75 left-1/2 z-650 flex w-max max-w-[85%] -translate-x-1/2 items-center gap-2.5 rounded-md border border-border bg-surface px-3.5 py-3 text-xs shadow-popover max-sm:top-16 max-sm:max-w-[calc(100%-28px)]"
          role="status"
        >
          {mapMessage}
          <button
            type="button"
            className={cx(iconButton, "-my-2 -mr-2")}
            aria-label="Lukk kartmelding"
            data-tooltip="Lukk kartmelding"
            onClick={() => setMapMessage("")}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      {vehiclesLoading && !mapMessage && kit && <kit.VehiclesLoading />}
      {!styled && !blocked && (
        <div
          // The map moves under it already: a drag isn't lost on it.
          className="pointer-events-none absolute inset-0 z-700 flex flex-col items-center justify-center gap-3.75 bg-surface-muted text-xs text-ink"
          role="status"
          aria-live="polite"
          // Not over the map's still (map-still.css).
          data-map-loading=""
        >
          <Building2
            className="animate-pulse motion-reduce:animate-none"
            size={24}
            aria-hidden="true"
          />
          <span>Laster kartet …</span>
        </div>
      )}
    </div>
  );
}
