/**
 * What's taken hold of on the map as a map drawing's edited
 * (element-tools.ts): the points of the one element picked, the fainter ones
 * between that make new ones, a handle to turn a thing or several by, and
 * what's picked itself, dragged by its inside. A press that doesn't move is a
 * press.
 */
import type { Point } from "../lib/data";
import { type FlatRoad, type RoadPlane, apart, easedAt, met, movedPoint, pulled } from "../lib/map-drawing/edit";
import type { DrawingEdited } from "../lib/map-drawing/editing";
import { type Found, areaOf, closes, elementsIn, found, middleOf, movedBy, patched, pointRange, pointsOf, repointed, shifted, turnedBy, withoutPoint } from "../lib/map-drawing/elements";
import { type MapDrawing, isRing, mostPoints, placeOf, thingInfo } from "../lib/map-drawing/model";
import { footprintOf } from "../lib/map-drawing/pick";
import type { Place } from "../lib/map-drawing/plane";
import { areaText, lengthText } from "../lib/draw-geometry";
import { worldOf } from "../lib/street-line";
import { elementBetween, elementPoint, elementTurn } from "../lib/ui";
import type { Between, ElementSnap, Held, Settled } from "./element-snap";
import type { MapSurface, SurfaceMarker } from "./map-surface";
import { letGoOf } from "./use-let-go";
import type { XY } from "./map-view";

/** How long a side is for a fainter point between its ends, how far the pointer goes before a press is a drag, and how far out the handle that turns is, in pixels. */
const [between, slop, turnsAt] = [44, 3, 30];

export type HandleKit = {
  surface: MapSurface;
  now: () => DrawingEdited;
  plane: RoadPlane;
  /** The roads on the plane, as the drawing is now. */
  flat: () => FlatRoad[];
  snap: ElementSnap;
  keys: () => Held;
  /** How far apart a line's points are to be taken hold of, in pixels. */
  spaced: number;
  pixelsPerMetre: () => number;
  /** A press on what's under a handle. */
  press: (at: XY) => void;
  /** The drawing as it's held, with what of it to show by the pointer; none once it's let go. */
  hold: (drawing?: MapDrawing, shown?: { at: XY; settled?: Settled; text?: string }) => void;
};

/** A point of an element as it's pulled. */
type Grip = { at: Place; between: Between; settle: (at: Place) => Settled; pulled: (to: Place) => MapDrawing; dropped: (to: Place) => { drawing: MapDrawing; point: number }; text?: (to: Place) => string };

export function elementHandles(kit: HandleKit) {
  const { surface, now, plane, flat, snap, keys, hold, pixelsPerMetre } = kit;
  const { container, canvas } = surface;
  let points: { element: HTMLButtonElement; marker: SurfaceMarker; index?: number; between?: boolean }[] = [];
  let dragging = false;
  let wantsFocus = false;
  /** Lets go of what a pointer has hold of, with nothing done. */
  let release: (() => void) | undefined;

  const local = ({ clientX, clientY }: PointerEvent): XY => {
    const box = canvas.getBoundingClientRect();
    return [clientX - box.left, clientY - box.top];
  };
  /** A pointer down followed till it's up, wherever it goes: shown once a frame, kept as it's let go, given up by Escape or another finger. */
  function follow(start: PointerEvent, { show, drop, press }: { show: (at: XY) => void; drop: () => void; press: () => void }) {
    if (start.button !== 0 || dragging) return;
    const gone = new AbortController();
    const from = local(start);
    let frame = 0;
    release = () => {
      cancelAnimationFrame(frame);
      gone.abort();
    };
    let at = from;
    let moved = false;
    const end = (keep: boolean) => {
      cancelAnimationFrame(frame);
      gone.abort();
      container.classList.remove("is-mark-dragging");
      if (!moved) return keep ? press() : undefined;
      if (keep) show(at);
      dragging = false;
      if (keep) drop();
      hold();
      if (!keep) lay();
    };
    const mine = (event: PointerEvent) => {
      if (event.pointerId !== start.pointerId) return false;
      event.stopPropagation();
      return true;
    };
    const on = { capture: true, signal: gone.signal };
    window.addEventListener(
      "pointermove",
      (event) => {
        if (!mine(event)) return;
        at = local(event);
        if (!moved && Math.hypot(at[0] - from[0], at[1] - from[1]) < slop) return;
        if (!moved) {
          moved = dragging = true;
          container.classList.add("is-mark-dragging");
        }
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => show(at));
      },
      on,
    );
    window.addEventListener("pointerup", (event) => mine(event) && end(true), on);
    window.addEventListener("pointercancel", (event) => mine(event) && end(false), on);
    window.addEventListener("pointerdown", () => end(false), on);
    gone.signal.addEventListener("abort", letGoOf(() => end(false)));
  }

  // -------------------------------------------------------- a point's grip
  /** The points beside one, the nearest first. */
  function beside(line: readonly Place[], index: number, closed: boolean): Between {
    const at = (step: number) => (closed ? [line[(((index + step) % line.length) + line.length) % line.length]] : line[index + step] ? [line[index + step]] : []);
    const few = closed && line.length < 5;
    return { before: [...at(-1), ...(few ? [] : at(-2))], after: [...at(1), ...(few ? [] : at(2))] };
  }
  /** A road's: those that meet there come along, a bend stays one, and only its ends meet others. */
  function roadGrip(roads: FlatRoad[], own: string, index: number, around: [number, number]): Grip {
    const { drawing } = now();
    const line = roads.find(({ id }) => id === own)!.line;
    const start = line[index];
    const end = index === 0 || index === line.length - 1;
    const put = (roads: readonly FlatRoad[]) => ({ ...drawing, roads: plane.mapped(roads) });
    return {
      at: start,
      between: beside(line, index, false),
      settle: (at) => (end ? snap.onRoad(at, flat(), own, start) : { at, met: false }),
      pulled: (to) => put(pulled(roads, own, index, around, to)),
      dropped(to) {
        const made = pulled(roads, own, index, around, to);
        // An end meets what it's let go on; between them the road goes round, not by a corner.
        if (end) return { drawing: put(met(made, own, to)), point: index };
        const eased = easedAt(made.find(({ id }) => id === own)!.line, index);
        const round = eased.line.length <= mostPoints;
        return { drawing: put(round ? made.map((road) => (road.id === own ? { ...road, line: eased.line } : road)) : made), point: round ? eased.index : index };
      },
    };
  }
  /** Any other's: that point alone, on what's there. */
  function cornerGrip(of: Found, list: Point[], index: number): Grip {
    const { drawing } = now();
    const flatList = list.map((point) => plane.to(point));
    const put = (to: Place) => repointed(drawing, of.one.id, list.with(index, plane.from(to)));
    const alone = of.list === "things";
    return {
      at: flatList[index],
      between: beside(flatList, index, closes(of)),
      settle: (at) => (alone ? { at, met: false } : snap.onEdge(at, of.one.id)),
      pulled: put,
      dropped: (to) => ({ drawing: put(to), point: index }),
      ...(of.list === "areas" && { text: (to: Place) => areaText(areaOf({ ring: list.with(index, plane.from(to)) })) }),
      ...(of.list === "lines" && { text: (to: Place) => lengthText(flatList.with(index, to).reduce((sum, point, i, all) => sum + (i ? apart(all[i - 1], point) : 0), 0)) }),
    };
  }

  const button = (className: string, at: Point, label?: string) => {
    const root = document.createElement("div");
    root.className = "street-cut";
    const element = document.createElement("button");
    element.type = "button";
    element.className = `${className} pointer-events-auto`;
    if (label) element.setAttribute("aria-label", label);
    else {
      element.setAttribute("aria-hidden", "true");
      element.tabIndex = -1;
    }
    root.append(element);
    const marker = surface.marker(root);
    marker.setAt(at);
    // Neither map takes the press for a pan or a point drawn.
    for (const type of ["pointerdown", "mousedown", "touchstart", "dblclick", "click"] as const) element.addEventListener(type, (event) => event.stopPropagation());
    return { element, marker };
  };
  /** Pulled by its button, or pressed: `press`, from the keyboard too. */
  function pulls(id: string, { element, marker }: { element: HTMLButtonElement; marker: SurfaceMarker }, index: number, grip: () => Grip, press: () => void, makes = false) {
    element.addEventListener("pointerdown", (event) => {
      const held = grip();
      const [x, y] = local(event);
      const [px, py] = surface.project(plane.from(held.at));
      let to = held.at;
      follow(event, {
        show(at) {
          const spot = plane.to(surface.unproject([at[0] - x + px, at[1] - y + py]));
          const alone = held.between.before.length + held.between.after.length === 0;
          const settled = alone ? { at: spot, met: false } : snap.settle(spot, held.between, keys(), held.settle, now().drawing.roads.every((road) => road.id !== id));
          to = settled.at;
          const drawing = held.pulled(to);
          const line = pointsOf(found(drawing, id)!);
          // Its other points go along; one between two that isn't there yet is where the pointer is.
          for (const one of points) {
            if (one.index === undefined) one.element.hidden = true;
            else if (!one.between) one.marker.setAt(line[makes && one.index >= index ? one.index + 1 : one.index] ?? line[0]);
          }
          marker.setAt(line[index]);
          hold(drawing, { at, settled, text: held.text?.(to) });
        },
        drop() {
          const { drawing, point } = held.dropped(to);
          now().change(drawing, { ids: [id], point: pointsOf(found(drawing, id)!).length > 1 ? point : undefined });
        },
        press,
      });
    });
    // From the keyboard; a pointer's own came with it.
    element.addEventListener("click", (event) => event.detail === 0 && press());
  }

  // ------------------------------------------------------------- laid out
  const lay = () => {
    const focused = points.find(({ element }) => element === document.activeElement);
    for (const { marker } of points) marker.remove();
    points = [];
    const { drawing, picked, tool } = now();
    if (tool || !picked.ids.length) return;
    const of = picked.ids.length === 1 ? found(drawing, picked.ids[0]) : undefined;
    if (!of) return layTurn();
    if (of.list === "things") {
      const handle = { ...button(elementPoint, of.one.at, "Flytt"), index: 0 };
      handle.element.dataset.elementPoint = "";
      points.push(handle);
      pulls(of.one.id, handle, 0, () => cornerGrip(of, [of.one.at], 0), () => kit.press(surface.project(of.one.at)));
      if (thingInfo[of.one.kind].turns) layTurn(of);
      return;
    }
    const line = pointsOf(of);
    const places = line.map((point) => plane.to(point));
    const { id } = of.one;
    const scale = pixelsPerMetre();
    const sight = surface.view();
    const inSight = (point: Point, past: number) => {
      const [x, y] = surface.project(point);
      return x > -past && y > -past && x < sight.width + past && y < sight.height + past;
    };
    const closed = of.list === "areas";
    const last = line.length - 1;
    // Of a curve's many points, those far enough apart to take hold of; the rest of a road follow them.
    const reached = of.list === "roads" ? kit.spaced : 12;
    const spaced = places.reduce<number[]>((all, at, i) => {
      const before = all[all.length - 1];
      if (i === last) return before > 0 && apart(places[before], at) * scale < reached * 0.6 ? [...all.slice(0, -1), i] : [...all, i];
      return i === 0 || i === picked.point || apart(places[before], at) * scale >= reached ? [...all, i] : all;
    }, []);
    // A roundabout's first and last are one.
    const list = of.list === "roads" && isRing(of.one) ? spaced.slice(0, -1) : spaced;
    for (const [place, index] of list.entries()) {
      if (!inSight(line[index], 60)) continue;
      const next = (step: number) => (closed ? list[(place + step + list.length) % list.length] : list[place + step]);
      const handle = { ...button(elementPoint, line[index], `Punkt ${index + 1}`), index };
      const { element } = handle;
      element.dataset.elementPoint = "";
      element.setAttribute("aria-pressed", String(index === picked.point));
      element.tabIndex = index === (picked.point ?? list[0]) ? 0 : -1;
      points.push(handle);
      const press = () => now().pick({ ids: [id], point: now().picked.point === index ? undefined : index }, true);
      pulls(id, handle, index, () => (of.list === "roads" ? roadGrip(flat(), id, index, [next(-1) ?? 0, next(1) ?? last]) : cornerGrip(of, line, index)), press);
      element.addEventListener("keydown", (event) => {
        if (event.altKey || event.metaKey || event.ctrlKey) return;
        const step = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: 1, ArrowDown: -1 }[event.key];
        if (event.key === "Delete" || event.key === "Backspace") {
          if (line.length > pointRange(of).least) now().change(withoutPoint(now().drawing, id, index), { ids: [id], point: Math.max(0, index - 1) });
          wantsFocus = true;
        } else if (!step) return;
        else {
          // Alone the arrows go along it; with Alt they move it (`nudge`).
          const to = next(step);
          if (to !== undefined) {
            wantsFocus = true;
            now().pick({ ids: [id], point: to }, true);
          }
        }
        event.preventDefault();
        event.stopPropagation();
      });
    }
    if (line.length < pointRange(of).most)
      for (let i = 0; i < (closed ? line.length : last); i++) {
        const [a, b] = [places[i], places[(i + 1) % line.length]];
        if (apart(a, b) * scale < between) continue;
        const at = plane.from([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
        if (!inSight(at, 20)) continue;
        const exact = plane.to(at);
        const handle = { ...button(elementBetween, at), index: i, between: true };
        handle.element.dataset.elementBetween = "";
        points.push(handle);
        const longer = [...line.slice(0, i + 1), at, ...line.slice(i + 1)];
        const wider = () => flat().map((road) => (road.id === id ? { ...road, line: [...road.line.slice(0, i + 1), exact, ...road.line.slice(i + 1)] } : road));
        pulls(id, handle, i + 1, () => (of.list === "roads" ? roadGrip(wider(), id, i + 1, [i, i + 2]) : cornerGrip(of, longer, i + 1)), () => now().change(repointed(now().drawing, id, longer), { ids: [id], point: i + 1 }), true);
      }
    // One that lies as a road lies is turned by its ends.
    if (of.list !== "roads" && picked.point === undefined) layTurn();
    if (focused || wantsFocus) points.find(({ index, between }) => !between && index === (picked.point ?? focused?.index))?.element.focus({ preventScroll: true });
    wantsFocus = false;
  };

  /** The points of the one picked, where a drawing it's moved or turned in has them; the rest out of the way, but for the one held. */
  function alongWith(made: MapDrawing, held?: HTMLButtonElement) {
    const { picked } = now();
    const one = picked.ids.length === 1 ? found(made, picked.ids[0]) : undefined;
    const line = one ? pointsOf(one) : [];
    for (const { index, between, marker, element } of points) {
      if (index !== undefined && !between && line[index]) marker.setAt(line[index]);
      else if (element !== held) element.hidden = true;
    }
  }
  /** The handle that turns what's picked about its middle: over it, or the way it faces. */
  function layTurn(thing?: Extract<Found, { list: "things" }>) {
    const { drawing, picked } = now();
    const middle = thing ? thing.one.at : middleOf(drawing, picked.ids);
    if (!middle) return;
    const facing = thing?.one.bearing ?? 0;
    const reach = () => {
      if (thing) return (((thing.one.size ?? thingInfo[thing.one.kind].size) / 2) * pixelsPerMetre()) + turnsAt;
      const top = Math.min(...elementsIn(drawing).flatMap((of) => (picked.ids.includes(of.one.id) ? pointsOf(of).map((point) => surface.project(point)[1]) : [])));
      return Math.max(turnsAt, surface.project(middle)[1] - top + turnsAt);
    };
    const { height, width } = surface.view();
    const by = Math.min(reach(), Math.max(80, Math.min(height, width) / 2 - 70));
    const spot = (bearing: number): Point => {
      const [x, y] = surface.project(middle);
      const angle = (bearing * Math.PI) / 180;
      return surface.unproject([x + Math.sin(angle) * by, y - Math.cos(angle) * by]);
    };
    const handle = button(elementTurn, spot(facing), "Snu");
    handle.element.dataset.elementTurn = "";
    handle.element.dataset.tooltip = "Snu";
    points.push(handle);
    let turned = 0;
    const make = () => (thing ? patched(drawing, thing.one.id, { bearing: Math.round(((facing + turned) % 360) + 360) % 360 }) : shifted(drawing, picked.ids, turnedBy(middle, turned)));
    handle.element.addEventListener("pointerdown", (event) => {
      follow(event, {
        show(at) {
          const [x, y] = surface.project(middle);
          const angle = (Math.atan2(at[0] - x, y - at[1]) * 180) / Math.PI;
          const to = keys().shift ? Math.round(angle / 15) * 15 : angle;
          turned = to - facing;
          handle.marker.setAt(spot(to));
          const made = make();
          alongWith(made, handle.element);
          hold(made, { at, text: `${Math.round(((thing ? to : turned) % 360) + 360) % 360}°` });
        },
        drop: () => now().change(make(), picked),
        press: () => {},
      });
    });
    // A key press is 15° on.
    handle.element.addEventListener("click", (event) => {
      if (event.detail) return;
      turned = 15;
      now().change(make(), picked, "turn");
    });
  }

  /** What's picked, taken hold of by its inside where it's an area, a line, a thing or several; not where it fills the view, which would keep the map from being moved. */
  function holds(at: XY): boolean {
    const { drawing, picked, tool } = now();
    if (tool || !picked.ids.length) return false;
    const place = worldOf(surface.unproject(at));
    const { width, height, scale } = surface.view();
    const slack = 6 / pixelsPerMetre();
    return elementsIn(drawing).some((of) => {
      if (!picked.ids.includes(of.one.id) || (of.list === "roads" && picked.ids.length === 1)) return false;
      const print = footprintOf(of);
      if (!print?.at(place, slack)) return false;
      const [west, north, east, south] = print.box;
      return !(of.list === "areas" && (east - west) * scale > width * 0.8 && (south - north) * scale > height * 0.8);
    });
  }
  function grab(event: PointerEvent, press: () => void) {
    const { drawing, picked } = now();
    const start = surface.unproject(local(event));
    const from = plane.to(start);
    let made = drawing;
    follow(event, {
      show(at) {
        const to = plane.to(surface.unproject(at));
        let by: Place = [to[0] - from[0], to[1] - from[1]];
        // Straight east or north, or half way between.
        if (keys().shift) {
          const angle = (Math.round(Math.atan2(by[1], by[0]) / (Math.PI / 4)) * Math.PI) / 4;
          const far = by[0] * Math.cos(angle) + by[1] * Math.sin(angle);
          by = [Math.cos(angle) * far, Math.sin(angle) * far];
        }
        made = shifted(drawing, picked.ids, movedBy(start, by));
        alongWith(made);
        hold(made, { at });
      },
      drop: () => now().change(made, picked),
      press,
    });
  }

  return {
    lay,
    holds,
    grab,
    dragging: () => dragging,
    /** What's picked moved some metres east and north: the point picked, or all of it. */
    nudge([east, north]: Place) {
      const { drawing, picked, change } = now();
      const of = picked.ids.length === 1 ? found(drawing, picked.ids[0]) : undefined;
      const at = of && picked.point !== undefined ? pointsOf(of)[picked.point] : undefined;
      if (of && at) {
        const [x, y] = plane.to(at);
        const to: Place = [x + east, y + north];
        const next = of.list === "roads" ? { ...drawing, roads: plane.mapped(movedPoint(flat(), [x, y], to)) } : repointed(drawing, of.one.id, pointsOf(of).with(picked.point!, placeOf(plane.from(to))));
        return change(next, picked, `${of.one.id} ${picked.point}`);
      }
      const middle = middleOf(drawing, picked.ids);
      if (middle) change(shifted(drawing, picked.ids, movedBy(middle, [east, north])), picked, `move ${picked.ids.join()}`);
    },
    remove() {
      release?.();
      for (const { marker } of points) marker.remove();
      points = [];
    },
  };
}
