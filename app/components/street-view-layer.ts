/**
 * OpenStreetMap's streets on either map, as far as it's the same on both:
 * followed for the view (street-source.ts) and handed to what draws them,
 * and how the view's are coming along. What draws is the map's own renderer
 * (gl-streets.ts) or MapLibre's custom layer (map-streets.ts), both through
 * `StreetPainter` (gl-map/streets.ts).
 *
 * Plans, marks and what answers the pointer are street-layer.ts's, with all
 * that lays out a street: seven times this code, and none that it takes to
 * show today's. It's asked for as there are any, or once the streets are
 * there to be pressed.
 */
import { type ReactElement, type RefObject, createElement, useEffect, useRef, useState } from "react";
import type { StreetMesh } from "../lib/street-mesh";
import type { StreetGroup, StreetLook } from "./gl-map/streets";
import { lazyPart } from "./lazy-part";
import type { StreetLayer, StreetStatus } from "./map-api";
import type { MapSurface } from "./map-surface";
import type { XY } from "./map-view";
import { streetSource, type StreetView } from "./street-source";

/** What draws the streets: a group's meshes, and how the base map's roads show under them. */
export type StreetSink = {
  set: (group: StreetGroup, meshes: StreetMesh[]) => void;
  look?: (look: StreetLook) => void;
};

/** What the streets answer the pointer with, after projects, candidates and transit. */
export type StreetPointer = {
  /** Over a street: named, and the hand shown. */
  hover: (point: XY | null) => boolean;
  /** A press on a street, handed on; false where there's none (or no one asked). */
  press: (point: XY) => boolean;
};

export type StreetLayerOptions = {
  /**
   * Whether this map is the one in use (not coming up under the other or
   * fading away over it): only then does it report, mark cuts and answer
   * the pointer, while it draws either way.
   */
  active: boolean;
  /** Projects whose lines step aside for a street laid out on the map. */
  layOut: (ids: LaidOut) => void;
};
/** Whose street it is (`own`), or that its line runs along another's (`beside`): that one still shows while it's hovered or open. */
export type LaidOut = ReadonlyMap<string, "own" | "beside">;

/** The streets on a map: what they're drawn with (none till it's there: nothing happens until then), and what the page says of them. */
export type StreetsOn = StreetLayerOptions & {
  sink: StreetSink | null;
  surfaceOf: () => MapSurface | null;
  /** Filled with what answers the pointer over the streets, while the lanes show. */
  pointerRef: RefObject<StreetPointer | null>;
  streets: StreetLayer;
};

/** The view a surface shows, on the world. */
export function viewOn(surface: MapSurface): StreetView {
  const view = surface.view();
  return {
    zoom: view.zoom,
    box: [view.left / view.scale, view.top / view.scale, (view.left + view.width) / view.scale, (view.top + view.height) / view.scale],
  };
}

const partsCode = lazyPart(() => import("./street-layer"));
const Parts = partsCode.component((code) => code.StreetParts);

/** Shows the streets on a map, and renders what else there is of them. */
export function useStreetsOn(on: StreetsOn): ReactElement | null {
  const { sink, surfaceOf, streets, active } = on;
  const { lanes, onStatus } = streets;
  const said = { onStatus, active };
  const handlers = useRef(said);
  useEffect(() => {
    handlers.current = said;
  });
  const getSurface = useRef(surfaceOf);
  useEffect(() => {
    getSurface.current = surfaceOf;
  });
  const [there, setThere] = useState(false);

  // OpenStreetMap's streets, for the view as it moves; once a frame at most.
  useEffect(() => {
    const surface = sink ? getSurface.current() : null;
    if (!sink || !surface || !lanes) return;
    const id = Symbol("streets");
    let frame = 0;
    let version = -1;
    let status: StreetStatus | null = null;
    let back: boolean | null = null;
    let gone: StreetLook["gone"];
    let ground = false;
    const sync = () => {
      if (streetSource.version !== version) {
        version = streetSource.version;
        sink.set("ground", streetSource.surroundings());
        sink.set("osm", streetSource.meshes());
      }
      const view = viewOn(surface);
      const now = streetSource.statusFor(view);
      // The base map's roads step back while lanes are drawn in view, not
      // where OpenStreetMap didn't answer.
      const roadsBack = now !== "error" && streetSource.drawsIn(view);
      const nowGone = streetSource.goneIn(view);
      // The ground round them comes with the first of them, and stays as the
      // map moves on to where there are none, unless none could be had.
      const nowGround = now === "ready" || (now !== "far" && streetSource.drawsIn(view)) || (ground && now !== "error");
      if (roadsBack !== back || nowGone !== gone || nowGround !== ground) sink.look?.({ roadsBack: (back = roadsBack), gone: (gone = nowGone), ground: (ground = nowGround) });
      if (now !== status && handlers.current.active) handlers.current.onStatus?.(now);
      if (now === "ready") setThere(true);
      status = now;
    };
    const follow = () => {
      frame = 0;
      streetSource.follow(id, viewOn(surface));
      sync();
    };
    const moved = () => {
      frame ||= requestAnimationFrame(follow);
    };
    surface.on("move", moved);
    surface.on("moveend", follow);
    const stop = streetSource.subscribe(sync);
    follow();
    return () => {
      cancelAnimationFrame(frame);
      surface.off("move", moved);
      surface.off("moveend", follow);
      stop();
      streetSource.leave(id);
      sink.set("osm", []);
      sink.set("ground", []);
      sink.look?.({ roadsBack: false });
    };
  }, [sink, lanes]);
  // The map in use again (taking over from the other): it says how the streets stand.
  useEffect(() => {
    const surface = sink ? getSurface.current() : null;
    if (surface && lanes && active) handlers.current.onStatus?.(streetSource.statusFor(viewOn(surface)));
  }, [sink, lanes, active]);

  const wanted = Boolean(streets.open || streets.plans.length || streets.picked || (there && streets.onPress));
  const [asked, setAsked] = useState(false);
  if (wanted && !asked) setAsked(true);
  return asked ? createElement(Parts, on) : null;
}
