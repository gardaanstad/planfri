"use client";
/**
 * The map, whichever engine draws it: the map's own renderer (planfri-map.tsx)
 * wherever it can draw what's asked for, and MapLibre (project-map.tsx),
 * loaded only once a view needs what the own one doesn't draw (the overview
 * past its baked zooms where the street map's style isn't served), or where
 * the own one can't start (no WebGL2, no baked overview served). The explorer's
 * map, the previews' (embeds, suggestions) and the drawing maps'.
 *
 * One engine is in use at a time. Taking over, the other comes up under
 * it, hidden, at its view; once it has drawn a view whole, at rest, that's
 * the one in use's, and the one in use is still (put on that one's view
 * again if it moved meanwhile), it shows and the other fades away over it.
 * Where neither can draw (no WebGL at all), that's said over the own one,
 * which still answers for where the map is.
 * Back to what the own renderer draws, it takes over again the same way.
 * The controls, the docked credits and the legend are the shell's, over
 * either, so they stay put through it; the MapApi goes to the one in use.
 */
import { type CSSProperties, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import type { Point } from "../lib/data";
import { type MapView, storedMapView } from "../lib/explore-state";
import { enturCredit, mapAttribution, osmAttribution } from "../lib/basemap";
import { cx } from "../lib/cn";
import { type LocateControl, MapControls, MapCredits } from "./map-controls";
import MapBlocked from "./map-blocked";
import MapLegend from "./map-legend";
import type { EngineProps, MapEngine, MapOverlay, MapViewChange } from "./map-api";
import { worldOf } from "./map-view";
import { takeWarmed } from "./gl-map/engine";
import { hasWebGL, maplibreChosen } from "../lib/renderer-choice";
import { streetZoom } from "../lib/street-look";
import type { MapLayer } from "./base-style";
import { useTheme } from "./theme-toggle";
import PlanfriMap from "./planfri-map";

type Props = Omit<EngineProps, "layer" | "docked" | "openAt" | "onIdle" | "onFail" | "standby"> & {
  /**
   * Where the zoom and layer controls go instead of over the map, such as a
   * slot on the mobile drawer so they move with it. `null` holds them back
   * until that slot exists.
   */
  controlsContainer?: HTMLElement | null;
  /** Something else sits above the drawer for now: the credits fold away. */
  foldCredits?: boolean;
  /** Small inline map: no layer menu. */
  compact?: boolean;
  /** Switchable layers in the layer menu; the button shows when one is on. */
  overlays?: MapOverlay[];
  /**
   * The map's modes (Tidsreise, Kollektivtransport …), each a button over
   * Kartlag, pressed while it's on.
   */
  modes?: MapOverlay[];
  /** A button over those, close in: the planned streets or today's. */
  view?: MapOverlay;
  /** "Nær meg", among the controls. */
  locate?: LocateControl;
  /** What the statuses' colours and lines mean, in the top-left corner. */
  legend?: boolean;
  /** How far the legend steps in, past what lies over the map's corner. */
  legendOffset?: { top?: number | string; left?: number | string };
  /** Tidsreise is on: the legend explains faint, uncertain projects. */
  legendUncertain?: boolean;
};

/** MapLibre's map, its code loaded only once it's needed. */
const MapLibreMap = dynamic(() => import("./project-map"), { ssr: false });

type Engine = "own" | "maplibre";
/** The engine in use, the one coming up under it to take over, and the one fading away over it once it has. */
type Engines = { active: Engine; incoming: Engine | null; fading: Engine | null };

/** The zoom the map settles at from which streets are near enough for their code to load: three steps out, so it's there as they come. */
const streetsNear = streetZoom.from - 3;

/** How long a map coming up to take over is waited for: one that can't come up says so itself then. */
const takeoverDeadline = 8000;

/** Two views alike to half a pixel. */
function sameView(a: MapView, b: MapView) {
  if (Math.abs(a.zoom - b.zoom) > 1e-6) return false;
  const [ax, ay] = worldOf(a.center);
  const [bx, by] = worldOf(b.center);
  return Math.hypot(ax - bx, ay - by) * 2 ** a.zoom < 0.5;
}

const noOverlays: MapOverlay[] = [];

export default function MapShell({
  controlsContainer,
  foldCredits = false,
  overlays = noOverlays,
  modes = noOverlays,
  view,
  locate,
  legend = false,
  legendOffset,
  legendUncertain = false,
  compact = false,
  ...props
}: Props) {
  const { initialView = null, onViewChange, onReady, onUserMove, onGestureStart } = props;
  const theme = useTheme();
  // A drawing map draws on OpenStreetMap's own map, which shows what's being
  // built; a project's map drawing on the overview, whose streets it joins.
  const [chosen, setLayer] = useState<MapLayer>();
  const layer: MapLayer = chosen ?? (props.draw && !props.streets?.edited ? "osm" : "standard");
  // The zoom the map last settled at, for whether the own renderer draws it.
  const [zoom, setZoom] = useState(() => (initialView ?? storedMapView())?.zoom ?? 0);
  // What the own renderer draws: the deepest zoom of the overview, the baked
  // overview's deepest tiles drawn up to twice their size, and where it has
  // the street map's style, all the way in (planfri-map.tsx says once it knows).
  const [ownReach, setOwnReach] = useState(19);
  // The own renderer couldn't start here, or isn't used (lib/renderer-choice.ts): MapLibre from then on.
  const [ownFailed, setOwnFailed] = useState(maplibreChosen);
  // Nor can MapLibre: there's no WebGL.
  const [blocked, setBlocked] = useState(false);
  const ownCan = blocked || (!ownFailed && (layer === "osm" || zoom <= ownReach));
  const wanted: Engine = ownCan ? "own" : "maplibre";
  const [engines, setEngines] = useState<Engines>(() => ({ active: wanted, incoming: null, fading: null }));
  const enginesRef = useRef(engines);
  useLayoutEffect(() => {
    enginesRef.current = engines;
  });
  // MapLibre from the start: the own map's drawing, started as its code
  // loaded (planfri-map.tsx), isn't needed.
  useEffect(() => {
    if (enginesRef.current.active === "maplibre") takeWarmed()?.remove();
  }, []);
  const handlers = useRef({ onViewChange, onReady, onUserMove, onGestureStart });
  useLayoutEffect(() => {
    handlers.current = { onViewChange, onReady, onUserMove, onGestureStart };
  });

  // Each engine's API, and what the explorer holds: one that goes to the
  // one in use, with the highlight and the reader's position carried over.
  const apis = useRef<Record<Engine, MapEngine | null>>({ own: null, maplibre: null });
  const active = useCallback(() => apis.current[enginesRef.current.active], []);
  const carried = useRef<{ highlight: string | null; position: Point | null }>({ highlight: null, position: null });
  const api = useMemo<MapEngine>(
    () => ({
      fit: (points, options) => active()?.fit(points, options),
      center: (points, options) => active()?.center(points, options),
      show: (view, area, bottom) => active()?.show(view, area, bottom),
      showNorway: () => active()?.showNorway(),
      boundsAbove: (inset, left) => active()!.boundsAbove(inset, left),
      beginResize: () => active()?.beginResize(),
      syncSize: () => active()?.syncSize(),
      endResize: () => active()?.endResize(),
      highlight(id) {
        carried.current.highlight = id;
        active()?.highlight(id);
      },
      markPosition(point) {
        carried.current.position = point;
        active()?.markPosition(point);
      },
      zoomIn: () => active()?.zoomIn(),
      zoomOut: () => active()?.zoomOut(),
      view: () => active()!.view(),
      moving: () => active()?.moving() ?? false,
      jumpTo: (view) => active()?.jumpTo(view),
    }),
    [active],
  );
  const announced = useRef(false);
  const ready = (engine: Engine, made: MapEngine) => {
    apis.current[engine] = made;
    if (announced.current) return;
    announced.current = true;
    handlers.current.onReady?.(api);
  };

  // The engine wanted takes over: it comes up under the one in use, at its
  // view (`openAt`). One coming up and no longer wanted goes.
  if (engines.incoming && engines.incoming !== wanted) setEngines({ ...engines, incoming: null });
  else if (!engines.incoming && engines.active !== wanted) setEngines({ ...engines, incoming: wanted });
  /** Where an engine opens as it's made: the view of the one in use, if that's the other. */
  const openAt = useCallback((engine: Engine) => {
    const { active: now } = enginesRef.current;
    return now === engine ? null : (apis.current[now]?.view() ?? null);
  }, []);

  // The one coming up shows once it has drawn a view whole, at rest, that's
  // the one in use's, the one in use still; else it's put on that view and
  // waited for again. Where it settles a little apart from a view it was
  // put on (its own limits), it shows there.
  const drawnAt = useRef<Record<Engine, MapView | null>>({ own: null, maplibre: null });
  const askedFor = useRef<MapView | null>(null);
  const swap = useCallback(() => {
    const { active: from, incoming: to } = enginesRef.current;
    if (!to) return;
    const next = apis.current[to];
    next?.highlight(carried.current.highlight);
    next?.markPosition(carried.current.position);
    askedFor.current = null;
    setEngines({ active: to, incoming: null, fading: from });
  }, []);
  const trySwap = useCallback(() => {
    const { active: from, incoming: to } = enginesRef.current;
    if (!to) return;
    const next = apis.current[to];
    const drawn = drawnAt.current[to];
    const current = apis.current[from];
    if (!next || !drawn) return;
    if (current) {
      if (current.moving()) return;
      const view = current.view();
      if (!sameView(view, drawn) && !(askedFor.current && sameView(view, askedFor.current))) {
        askedFor.current = view;
        drawnAt.current[to] = null;
        next.jumpTo(view);
        return;
      }
    }
    swap();
  }, [swap]);
  const idle = (engine: Engine) => {
    drawnAt.current[engine] = apis.current[engine]?.view() ?? null;
    trySwap();
  };
  useEffect(() => {
    if (!engines.incoming) return;
    const late = window.setTimeout(swap, takeoverDeadline);
    return () => window.clearTimeout(late);
  }, [engines.incoming, swap]);
  // The one taken over from goes once it has faded out.
  useEffect(() => {
    if (!engines.fading) return;
    const done = window.setTimeout(() => setEngines((now) => ({ ...now, fading: null })), 200);
    return () => window.clearTimeout(done);
  }, [engines.fading]);

  // Views reach the explorer from the engine in use only.
  const reported = useCallback(
    (engine: Engine, view: MapViewChange) => {
      if (enginesRef.current.active !== engine) return;
      setZoom(view.zoom);
      handlers.current.onViewChange?.(view);
      // At rest again: the one coming up may take over now.
      trySwap();
    },
    [trySwap],
  );

  // The credits, folded behind a button on a drawer: a tap opens them, and
  // moving the map folds them again.
  const docked = controlsContainer !== undefined;
  const [creditsOpen, setCreditsOpen] = useState(false);
  const [creditsFolded, setCreditsFolded] = useState(foldCredits);
  if (creditsFolded !== foldCredits) {
    setCreditsFolded(foldCredits);
    if (foldCredits) setCreditsOpen(false);
  }
  const userMove = useCallback(() => {
    setCreditsOpen(false);
    handlers.current.onUserMove?.();
  }, []);
  const gesture = useCallback(() => {
    setCreditsOpen(false);
    handlers.current.onGestureStart?.();
  }, []);

  /** Where an engine stands: in use, coming up under it, or fading away over it; null when not there. */
  const roleOf = (engine: Engine) =>
    engines.active === engine ? "active" : engines.incoming === engine ? "incoming" : engines.fading === engine ? "fading" : null;
  /** An engine's place: one coming up hidden under the one in use, one going fading out over it. */
  const holder = (engine: Engine, children: ReactNode) => {
    const role = roleOf(engine);
    if (!role) return null;
    return (
      <div
        key={engine}
        className={cx(
          "absolute inset-0",
          role === "fading" ? "z-2 pointer-events-none opacity-0 transition-opacity duration-200 motion-reduce:transition-none" : role === "active" ? "z-1" : "z-0",
        )}
        style={role === "incoming" ? ({ visibility: "hidden" } as CSSProperties) : undefined}
        inert={role !== "active" || undefined}
        data-engine={engine}
        data-engine-role={role}
      >
        {children}
      </div>
    );
  };
  // The overview alone is streets close in: on OpenStreetMap's own map only
  // a project's planned one shows. What draws them loads as the map nears
  // them.
  const [near, setNear] = useState(false);
  if (!near && zoom >= streetsNear) setNear(true);
  const given = props.streets;
  const streets = useMemo(() => {
    if (!given || !(near || given.open)) return undefined;
    if (layer === "standard") return given;
    return given.open || given.plans.length ? { ...given, lanes: false, onPress: undefined } : undefined;
  }, [given, near, layer]);
  /** What either engine is given alike. */
  const alike = { ...props, streets, layer, docked, onGestureStart: gesture, onUserMove: userMove };
  const attribution = (layer === "osm" ? osmAttribution : mapAttribution) + (props.transit ? ` · ${enturCredit}` : "");
  const controls = (
    <MapControls
      layer={layer}
      onLayer={setLayer}
      overlays={overlays}
      modes={modes}
      view={view}
      locate={locate}
      compact={compact}
      draw={props.draw}
      onZoomIn={() => {
        handlers.current.onUserMove?.();
        api.zoomIn();
      }}
      onZoomOut={() => {
        handlers.current.onUserMove?.();
        api.zoomOut();
      }}
    />
  );
  return (
    <div className="relative isolate h-full w-full" data-map-shell="">
      {holder(
        "own",
        <PlanfriMap
          {...alike}
          openAt={() => openAt("own")}
          onViewChange={(view) => reported("own", view)}
          onReady={(made) => ready("own", made)}
          onIdle={() => idle("own")}
          onReach={setOwnReach}
          onFail={() => (hasWebGL() ? setOwnFailed(true) : setBlocked(true))}
          standby={roleOf("own") !== "active"}
        />,
      )}
      {holder(
        "maplibre",
        <MapLibreMap
          {...alike}
          // It has the network only as it's brought forward.
          transit={props.transit?.view === "rest" ? undefined : props.transit}
          openAt={() => openAt("maplibre")}
          onViewChange={(view) => reported("maplibre", view)}
          onReady={(made) => ready("maplibre", made)}
          onIdle={() => idle("maplibre")}
          onFail={() => setBlocked(true)}
          standby={roleOf("maplibre") !== "active"}
        />,
      )}
      {blocked && <MapBlocked docked={docked} />}
      {legend && !compact && !blocked && (
        <MapLegend offset={legendOffset} uncertain={legendUncertain} streets={Boolean(streets?.lanes) && zoom >= streetZoom.from} tone={theme === "dark" && layer === "standard" ? "dark" : "light"} />
      )}
      {controlsContainer === undefined
        ? controls
        : controlsContainer &&
          createPortal(
            <>
              {controls}
              <MapCredits attribution={attribution} open={creditsOpen} onOpen={setCreditsOpen} />
            </>,
            controlsContainer,
          )}
    </div>
  );
}
