"use client";
/**
 * The map a project is drawn on (drawing-map.tsx) brought to what's edited
 * of its street: a section's cut, an intersection. Each part once, as it's
 * chosen, added or first worked on, and not where it's well in view already;
 * panned along as its place is moved; and whenever it's asked for. Never
 * under a hand on the map, nor as one only tabs through the fields.
 */
import { type PointerEvent, useEffect, useRef } from "react";
import type { Point } from "../lib/data";
import { type DrawnPart, onShowOnDrawing, showOnDrawing } from "../lib/street-view";
import type { MapEngine } from "./map-api";
import { boxOf, framing, pointOf, worldOf, type XY } from "./map-view";

/** How close a cut or a street corner is shown, and how much further out is still close enough. */
const closest = 18.5;
const near = 1;
const limits = { min: 4, max: 19, snap: 1 };

/** The view as it stands: its middle and size, in world pixels, and its scale. */
function viewOf(engine: MapEngine) {
  const { zoom } = engine.view();
  const { north, west, south, east } = engine.boundsAbove(0);
  const [[left, top], [right, bottom]] = [worldOf([north, west]), worldOf([south, east])];
  const scale = 2 ** zoom;
  return { zoom, scale, middle: [(left + right) / 2, (top + bottom) / 2] as XY, half: [(right - left) / 2, (bottom - top) / 2] as XY };
}
/** How far outside the middle `share` of the view a place lies, in world pixels: none inside it. */
function outside({ middle, half }: ReturnType<typeof viewOf>, at: XY, share: number): XY {
  return [0, 1].map((axis) => {
    const off = at[axis] - middle[axis];
    return Math.sign(off) * Math.max(0, Math.abs(off) - half[axis] * share);
  }) as XY;
}

export function useDrawnView(projectId: string, { enlarge }: { /** Shows the map large, for one that's asked for where the map is a small one further up the form. */ enlarge?: () => void }) {
  const engine = useRef<MapEngine>(null);
  // Asked for before the map was there.
  const waiting = useRef<Point[]>(null);
  const shown = useRef<string>(null);
  const hand = useRef(false);
  const larger = useRef(enlarge);
  useEffect(() => {
    larger.current = enlarge;
  });
  useEffect(() => {
    let frame = 0;
    const fit = (places: Point[]) => engine.current?.fit(places, { maxZoom: closest });
    const follow = (places: Point[]) => {
      cancelAnimationFrame(frame);
      const map = engine.current;
      if (!map || hand.current) return;
      // Still on its way there: after.
      if (map.moving()) {
        frame = requestAnimationFrame(() => follow(places));
        return;
      }
      const view = viewOf(map);
      const box = boxOf(places);
      const [dx, dy] = outside(view, [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], 0.5);
      if (dx || dy) map.jumpTo({ center: pointOf([view.middle[0] + dx, view.middle[1] + dy]), zoom: view.zoom });
    };
    const take = ({ projectId: of, id, places, how }: DrawnPart) => {
      if (of !== projectId || !places.length) return;
      if (how === "ask") {
        shown.current = id;
        if (!larger.current) return fit(places);
        engine.current = null;
        waiting.current = places;
        return larger.current();
      }
      const map = engine.current;
      if (!map || hand.current) return;
      if (shown.current === id) {
        if (how === "follow") follow(places);
        return;
      }
      shown.current = id;
      const view = viewOf(map);
      const target = framing({ width: view.half[0] * 2 * view.scale, height: view.half[1] * 2 * view.scale }, boxOf(places), { topLeft: [24, 24], bottomRight: [24, 24], maxZoom: closest }, limits);
      const seen = places.every((place) => outside(view, worldOf(place), 0.8).every((off) => !off));
      if (!seen || view.zoom < target.zoom - near) fit(places);
    };
    const stop = onShowOnDrawing(take);
    return () => {
      stop();
      cancelAnimationFrame(frame);
    };
  }, [projectId]);

  return {
    onReady(made: MapEngine) {
      engine.current = made;
      if (waiting.current) made.fit(waiting.current, { maxZoom: closest });
      // A map made anew opens on the whole drawing.
      else shown.current = null;
      waiting.current = null;
    },
    onPointerDownCapture(event: PointerEvent) {
      if (event.button !== 0) return;
      hand.current = true;
      const up = () => {
        hand.current = false;
        window.removeEventListener("pointerup", up, true);
        window.removeEventListener("pointercancel", up, true);
      };
      window.addEventListener("pointerup", up, true);
      window.addEventListener("pointercancel", up, true);
    },
  };
}

/** The part of a street an editor has open, for the map its project is drawn on. */
export function useDrawnPart(projectId: string, part: { id: string; places: Point[] } | undefined) {
  const latest = useRef(part);
  const last = useRef(part?.id);
  useEffect(() => {
    latest.current = part;
  });
  const show = (how: DrawnPart["how"], places = latest.current?.places) => {
    if (latest.current && places) showOnDrawing({ projectId, id: latest.current.id, places, how });
  };
  // Another one chosen or added, however it was; not the first, as the editor opens.
  const id = part?.id;
  useEffect(() => {
    if (last.current === id) return;
    last.current = id;
    if (latest.current) showOnDrawing({ projectId, id: latest.current.id, places: latest.current.places, how: "bring" });
  }, [projectId, id]);
  return {
    /** Worked on: a press anywhere in its editor, once what was pressed has done its work. */
    onClickCapture: () => void requestAnimationFrame(() => show("bring")),
    /** Moved to a place, by its slider. */
    follow: (place: Point) => show("follow", [place]),
    /** Pressed for: "Vis i kartet". */
    ask: () => show("ask"),
    /** Pressed on the map, where it's seen already. */
    pressed: (id: string) => {
      last.current = id;
    },
  };
}
