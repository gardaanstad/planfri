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
import type { View, XY } from "./map-view";
import { nearFrom, streetSource, type StreetView } from "./street-source";

/** What draws the streets: a group's meshes, and what the map is to know of them besides (`StreetLook`). */
export type StreetSink = {
  set: (group: StreetGroup, meshes: StreetMesh[]) => void;
  look?: (look: StreetLook) => void;
  /** Where the base map's own tiles are to be had, by whoever makes the streets at the port's other end. */
  serveTiles?: (port: MessagePort) => void;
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
   * fading away over it): only then does it mark cuts and answer the
   * pointer, while it draws either way.
   */
  active: boolean;
  /** Projects whose lines step aside for a street laid out on the map. */
  layOut: (ids: LaidOut) => void;
};
/**
 * A project whose street it is, with how far to each side of its line that
 * reaches (world pixels), all of it the project's to press, or whether a
 * place lies on its roads where they're drawn; or one whose
 * line runs along the open one's (`beside`), which still shows while it's
 * hovered or open.
 */
export type LaidOut = ReadonlyMap<string, number | ((at: XY) => boolean) | "beside">;

/** The streets on a map: what they're drawn with (none till it's there: nothing happens until then), and what the page says of them. */
export type StreetsOn = StreetLayerOptions & {
  sink: StreetSink | null;
  surfaceOf: () => MapSurface | null;
  /** Filled with what answers the pointer over the streets, while the lanes show. */
  pointerRef: RefObject<StreetPointer | null>;
  streets: StreetLayer;
};

export const onWorld = (view: View): StreetView => ({
  zoom: view.zoom,
  box: [view.left / view.scale, view.top / view.scale, (view.left + view.width) / view.scale, (view.top + view.height) / view.scale],
});
/** The view a surface shows, on the world. */
export const viewOn = (surface: MapSurface): StreetView => onWorld(surface.view());

/** How long the map has been still, in milliseconds, for it to be worth making streets it's not yet close enough to show. */
const still = 400;

const partsCode = lazyPart(() => import("./street-layer"));
const Parts = partsCode.component((code) => code.StreetParts);

/** Shows the streets on a map, and renders what else there is of them. */
export function useStreetsOn(on: StreetsOn): ReactElement | null {
  const { sink, surfaceOf, streets } = on;
  const { lanes, onNear } = streets;
  const near = useRef(onNear);
  useEffect(() => {
    near.current = onNear;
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
    streetSource.tilesFrom(sink.serveTiles ?? null);
    let frame = 0;
    let version = -1;
    let status: StreetStatus | null = null;
    let gone: StreetLook["gone"];
    let whole = false;
    let rested: ReturnType<typeof setTimeout> | undefined;
    const sync = () => {
      if (streetSource.version !== version) {
        version = streetSource.version;
        sink.set("osm", streetSource.meshes());
      }
      const view = viewOn(surface);
      const now = streetSource.statusFor(view);
      const nowGone = streetSource.goneIn(view);
      const nowWhole = now === "ready" && streetSource.drawsIn(view);
      if (nowGone !== gone || nowWhole !== whole) sink.look?.({ gone: (gone = nowGone), whole: (whole = nowWhole) });
      if (now === status) return;
      if (now === "ready") setThere(true);
      // How they stand; for tests.
      surface.container.dataset.streets = status = now;
    };
    // Where the map's on its way to, once it knows: the tiles it passes
    // would be made when it's gone.
    let before = Infinity;
    let neared = false;
    const follow = () => {
      frame = 0;
      const view = viewOn(surface);
      const heading = surface.heading();
      const goal = heading ? onWorld(heading) : view;
      // Whoever has more to lay over the streets hears a step before they show, for it to be there with them.
      if (!neared && goal.zoom >= nearFrom.middle) {
        neared = true;
        near.current?.();
      }
      streetSource.follow(id, view, goal, goal.zoom > Math.min(before, view.zoom));
      before = view.zoom;
      sync();
    };
    const moved = () => {
      clearTimeout(rested);
      frame ||= requestAnimationFrame(follow);
    };
    const rest = () => {
      follow();
      clearTimeout(rested);
      rested = setTimeout(() => {
        const view = viewOn(surface);
        streetSource.follow(id, view, view, true);
      }, still);
    };
    surface.on("move", moved);
    surface.on("moveend", rest);
    const stop = streetSource.subscribe(sync);
    rest();
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(rested);
      surface.off("move", moved);
      surface.off("moveend", rest);
      stop();
      streetSource.leave(id);
      delete surface.container.dataset.streets;
      sink.set("osm", []);
      sink.look?.({});
    };
  }, [sink, lanes]);

  const wanted = Boolean(streets.open || streets.edited || streets.plans.length || streets.picked || (there && (streets.onPress || streets.traced?.length)));
  const [asked, setAsked] = useState(false);
  if (wanted && !asked) setAsked(true);
  return asked ? createElement(Parts, on) : null;
}
