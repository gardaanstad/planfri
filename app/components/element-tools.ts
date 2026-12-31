/**
 * A project's map drawing drawn on the map itself (map-drawing/model.ts). With
 * no tool in hand a press picks, what's on top first and what's under it as
 * it's pressed again. The rest is told by a table, a row for each kind of
 * tool (`toolOf`): what it lays point by point, a line that ends or an area
 * that closes, or whole by one press, shown under the pointer before. The
 * streets as they lie are the map's own, drawn anew as the drawing changes;
 * here is only what the hand does, over them. What's picked and each change
 * are the field's (map-drawing/editing.ts).
 */
import { useEffect, useRef } from "react";
import "./element-tools.css";
import type { Point } from "../lib/data";
import { apart, areaText, circle, lengthText, rectangle, ringArea } from "../lib/draw-geometry";
import { type FlatRoad, RoadPlane, laidRamp, laidRoad, met } from "../lib/map-drawing/edit";
import { type DrawingEdited, type DrawingTool, type ToolKinds, showsDrawnMap } from "../lib/map-drawing/editing";
import { elementSummary, elementsIn, found } from "../lib/map-drawing/elements";
import { type MapDrawing, areaId, lineId, mostCorners, mostPoints, placesIn } from "../lib/map-drawing/model";
import { type Hit, elementsAt, tiers } from "../lib/map-drawing/pick";
import { acrossStreet, laidDown, stamped, thingAt } from "../lib/map-drawing/placing";
import type { Place } from "../lib/map-drawing/plane";
import { kindLabel, laneOffsets } from "../lib/street";
import type { StreetLine } from "../lib/street-geometry";
import { distinct, groundLine, metresPerWorld, nearest, worldOf } from "../lib/street-line";
import { streetZoom } from "../lib/street-look";
import { elementHandles } from "./element-handles";
import { elementOverlay } from "./element-overlay";
import { type Held, type Settled, elementSnap } from "./element-snap";
import { measureLabel } from "./map-draw-tools";
import { traceLayer } from "./trace-layer";
import { recallTrace } from "./trace-store";
import type { MapSurface, SurfaceMarker } from "./map-surface";
import { mapTooltip } from "./map-tooltip";
import type { XY } from "./map-view";
import type { StreetPointer, StreetsOn } from "./street-view-layer";
import { streetWays } from "./street-ways";

/** How far off something a press still picks it, how near something a point is let go to fall on it, and how far apart a road's points are to be taken hold of, in pixels: a mouse's, and a finger's. */
const reaches = { fine: { pick: 5, meet: 10, spaced: 32 }, coarse: { pick: 14, meet: 18, spaced: 40 } };
/** How near a point laid a press is on it, in pixels. */
const again = { fine: 8, coarse: 16 };
/** How long the pointer rests on something before it's named, and how often the map draws the drawing anew in a hand, in milliseconds. */
const [restFor, redrawn] = [350, 140];

/** What a press would lay: the drawing with it, and its ids. */
type Offer = { drawing: MapDrawing; ids: string[] };

export function ElementTools({ surfaceOf, pointerRef, streets }: StreetsOn) {
  const edited = streets.edited!;
  const latest = useRef(edited);
  const tools = useRef<ReturnType<typeof elementTools>>(null);
  const getSurface = useRef(surfaceOf);
  useEffect(() => {
    const surface = getSurface.current();
    if (!surface) return;
    const made = elementTools(surface, () => latest.current);
    tools.current = made;
    pointerRef.current = made.pointer;
    return () => {
      tools.current = null;
      pointerRef.current = null;
      made.remove();
    };
  }, [pointerRef]);
  useEffect(() => {
    const before = latest.current;
    latest.current = edited;
    tools.current?.update(before);
  }, [edited]);
  return null;
}

function elementTools(surface: MapSurface, now: () => DrawingEdited) {
  const { container, canvas } = surface;
  const gone = new AbortController();
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const reach = coarse ? reaches.coarse : reaches.fine;
  const start = placesIn(now().drawing)[0] ?? surface.center();
  const plane = new RoadPlane(start);
  const overlay = elementOverlay(surface, start);
  const { projectId } = now();
  const trace = traceLayer(surface, projectId, { lines: overlay.element, misses: (pairs) => now().tool === "trace" && overlay.set("guide", pairs.map((ends) => overlay.through(ends)).join("")) });
  void recallTrace(projectId);
  container.classList.add("is-drawing-elements");
  const label = measureLabel(surface);
  const tip = mapTooltip(surface, { className: "project-tooltip", offset: -10 });
  let flat: FlatRoad[] = [];
  const keys: Held = { shift: false, alt: false };
  const snap = elementSnap(surface, { now, plane, reach: reach.meet, coarse });
  /** Where a point falls on something. */
  const ring = (() => {
    const element = document.createElement("div");
    element.className = "draw-snap";
    element.setAttribute("aria-hidden", "true");
    let marker: SurfaceMarker | undefined;
    return (at?: Point) => {
      if (at) (marker ??= surface.marker(element)).setAt(at);
      else marker?.remove();
    };
  })();
  const told = (settled?: Settled) => {
    ring(settled?.met ? plane.from(settled.at) : undefined);
    overlay.set("guide", (settled?.guides ?? []).map((ends) => overlay.through(ends.map((end) => plane.from(end)))).join(""));
  };

  // ------------------------------------------------------------- what's seen
  /** Under the pointer: an element, or a street of today's, by its way. */
  let over: { id: string } | { street: StreetLine } | undefined;
  let held: MapDrawing | undefined;
  /** Today's streets met so far: one taken away is drawn no more, nor found again. */
  const seenStreets = new Map<number, StreetLine>();
  const streetGround = (way: number | undefined) => {
    const line = way === undefined ? undefined : seenStreets.get(way);
    if (!line) return "";
    const strips = laneOffsets(line.lanes, line.centre);
    return overlay.band(line, [strips[0].from, strips[strips.length - 1].to]);
  };
  const paint = () => {
    const { drawing, picked, tool, street } = now();
    const shown = held ?? drawing;
    const own = tool ? [] : elementsIn(shown).filter(({ one }) => picked.ids.includes(one.id));
    const hovered = over && "id" in over && (tool || !picked.ids.includes(over.id)) ? found(drawing, over.id) : undefined;
    const leaves = from && found(drawing, from.road);
    overlay.set("lines", elementsIn(drawing).map(overlay.middle).join(""));
    overlay.set("over", [hovered, leaves].map((of) => (of ? overlay.ground(of) : "")).join("") + (over && "street" in over && over.street.id !== street?.way ? streetGround(over.street.id) : ""));
    overlay.mark("over", "is-joining", tool === "ramp");
    const lone = own.length === 1 ? own[0] : undefined;
    overlay.set("picked", held ? "" : own.length ? own.map(overlay.ground).join("") : streetGround(street?.way));
    overlay.mark("picked", "is-road", !lone || lone.list === "roads");
    overlay.set("middle", lone && (held || lone.list === "roads") ? overlay.middle(lone) : "");
    // Those a hand has moved, till they're let go.
    const were = held && new Set<object>(elementsIn(drawing).map(({ one }) => one));
    overlay.mark("held", "is-offered", false);
    overlay.set("held", were ? elementsIn(shown).filter(({ one }) => !were.has(one)).map(overlay.ground).join("") : "");
  };

  let drawnAt = 0;
  const handles = elementHandles({
    surface,
    now,
    plane,
    flat: () => flat,
    snap,
    keys: () => keys,
    spaced: reach.spaced,
    pixelsPerMetre: overlay.pixelsPerMetre,
    press: (at) => press(at),
    hold(drawing, shown) {
      held = drawing;
      if (drawing) name();
      told(shown?.settled);
      label.show(shown?.text, shown?.at);
      paint();
      if (!drawing) now().hold(undefined);
      else if (performance.now() - drawnAt > redrawn) {
        drawnAt = performance.now();
        now().hold(drawing);
      }
    },
  });

  // --------------------------------------------------------------- the tools
  /** The points of what's being laid, and the road a ramp being laid leaves. */
  let laid: Place[] = [];
  let from: { road: string; at: Place } | undefined;
  /** How many have been put down since the tool was taken up: Backspace takes them back. */
  let put = 0;
  const pointOf = (at: XY) => surface.unproject(at);
  const placeAt = (at: XY) => plane.to(pointOf(at));

  type Tool = {
    /** Laid point by point, from `least` of them; round, it closes on its first. */
    lays?: { least: number; most: number; round?: true; on: (at: Place) => Settled; made: (places: readonly Place[]) => Offer; /** What its points so far draw, where that isn't a line through them; and how large, in words. */ shape?: (places: readonly Place[]) => { ring: Place[]; text: string } };
    /** Laid whole by one press there; none where that lays nothing. */
    whole?: (at: XY) => Offer | undefined;
    /** Another is laid by the next press. */
    goesOn?: true;
  };
  /** The way the nearest street runs by a place, for what's built there to be set square to it; east with Alt held, and where there's none. */
  const streetWay = (at: Place): Place => {
    const here = plane.from(at);
    const [way] = keys.alt ? [] : snap.waysAt(here).map(({ line }) => nearest(groundLine(distinct(line)), worldOf(here))).sort((a, b) => a.distance - b.distance);
    return way ? [way.dir[0], -way.dir[1]] : [1, 0];
  };
  const roadsMet = (roads: readonly FlatRoad[], id: string, ends: readonly Place[]) => plane.mapped(ends.reduce<FlatRoad[]>((all, at) => met(all, id, at), [...roads]));
  const table: { [T in DrawingTool]: (kind: T extends keyof ToolKinds ? ToolKinds[T] : undefined) => Tool } = {
    road: (kind) => ({
      lays: {
        least: 2,
        most: mostPoints,
        on: (at) => snap.onRoad(at, flat),
        made(places) {
          const road = laidRoad(flat, places, kind);
          return { drawing: { ...now().drawing, roads: roadsMet([...flat, road], road.id, [places[0], places[places.length - 1]]) }, ids: [road.id] };
        },
      },
    }),
    ramp: () => ({
      whole(at) {
        const to = roadAt(at);
        if (!from || !to || to === from.road) return undefined;
        const ramp = laidRamp(flat, from, { road: to, at: placeAt(at) });
        return ramp && { drawing: { ...now().drawing, roads: roadsMet([...flat, ramp], ramp.id, [ramp.line[0], ramp.line[ramp.line.length - 1]]) }, ids: [ramp.id] };
      },
    }),
    area(surface) {
      const made = (ring: readonly Place[]) => laidDown(now().drawing, { areas: [{ id: areaId(), surface, ring: ring.map((at) => plane.from(at)) }] });
      const on = (at: Place) => snap.onEdge(at);
      if (now().areaShape === "points") return { lays: { least: 3, most: mostCorners, round: true, on, made } };
      const shape = ([from, to]: readonly Place[]) => {
        if (now().areaShape === "circle") return { ring: circle(from, to) as Place[], text: `radius ${lengthText(apart(from, to))}` };
        const ring = rectangle(from, to, streetWay(from)) as Place[];
        return { ring, text: `${lengthText(apart(ring[0], ring[1]))} × ${lengthText(apart(ring[1], ring[2]))}` };
      };
      return { lays: { least: 2, most: 2, round: true, on, shape, made: (places) => made(shape(places).ring) } };
    },
    line: (kind) => ({
      lays: { least: 2, most: mostCorners, on: (at) => snap.onEdge(at), made: (places) => laidDown(now().drawing, { lines: [{ id: lineId(), kind, line: places.map((at) => plane.from(at)) }] }) },
      whole(at) {
        const line = laid.length || keys.alt ? undefined : acrossStreet(kind, pointOf(at), snap.waysAt(pointOf(at)));
        return line && laidDown(now().drawing, { lines: [line] });
      },
      goesOn: true,
    }),
    thing: (kind) => ({ whole: (at) => laidDown(now().drawing, { things: [thingAt(kind, pointOf(at), keys.alt ? [] : snap.waysAt(pointOf(at)))] }), goesOn: true }),
    trace: () => ({}),
    stamp: (kind) => ({ whole: (at) => stamped(now().drawing, kind, pointOf(at), keys.alt ? [] : snap.waysAt(pointOf(at))) }),
  };
  const toolOf = ({ tool, kinds }: DrawingEdited): Tool | undefined => tool && (table[tool] as (kind: unknown) => Tool)(tool === "ramp" || tool === "trace" ? undefined : kinds[tool]);
  const settled = (at: XY, { on }: NonNullable<Tool["lays"]>) => {
    const before = laid.slice(-2).reverse();
    return snap.settle(placeAt(at), { before, after: [] }, keys, on, now().tool !== "road");
  };

  let last: XY | null = null;
  /** What a press there would lay, faint, and what's been laid so far with the way on to the pointer. */
  const preview = (at: XY | null) => {
    last = at;
    const tool = toolOf(now());
    if (!tool) return clear();
    const offer = at && !coarse ? tool.whole?.(at) : undefined;
    const offered = offer?.ids.flatMap((id) => found(offer.drawing, id) ?? []);
    overlay.mark("held", "is-offered", true);
    overlay.set("held", (offered ?? []).map(overlay.ground).join(""));
    const { lays } = tool;
    const spot = lays && at && !offer ? settled(at, lays) : undefined;
    told(spot);
    const spots = [...laid, ...(spot && laid.length ? [spot.at] : [])];
    const shaped = lays?.shape && spots.length > 1 ? lays.shape(spots) : undefined;
    const line = shaped?.ring ?? spots;
    const points = line.map((place) => plane.from(place));
    overlay.mark("laid", "is-area", Boolean(lays?.round) && line.length > 2);
    overlay.set("laid", overlay.through(points) + (lays?.round && line.length > 2 ? "Z" : ""));
    overlay.set("dots", overlay.dots(laid.map((place) => plane.from(place))));
    if (!at || !spot || !laid.length) return label.show(undefined);
    label.show(shaped ? shaped.text : lays?.round && line.length > 2 ? areaText(Math.abs(ringArea(line))) : lengthText(apart(laid[laid.length - 1], spot.at)), at);
  };
  const clear = () => {
    told();
    label.show(undefined);
    for (const layer of ["laid", "dots", ...(held ? [] : (["held"] as const))] as const) overlay.set(layer, "");
  };
  /** What's been laid is done; false where it's not enough of one. */
  const finish = (by: DrawingEdited) => {
    const places = laid;
    laid = [];
    const { lays } = toolOf(by) ?? {};
    if (!lays || places.length < lays.least) return false;
    const { drawing, ids } = lays.made(places);
    // Picked where the hand's free; another tool in it goes on.
    return now().change(drawing, { ids: now().tool ? [] : ids });
  };

  // ------------------------------------------------------------- the pointer
  const hitsAt = (at: XY): Hit[] => elementsAt(now().drawing, worldOf(pointOf(at)), reach.pick / overlay.pixelsPerMetre());
  const roadAt = (at: XY) => hitsAt(at).find(({ of }) => of.list === "roads" && of.one.id !== from?.road)?.of.one.id;
  const todayAt = (at: XY): StreetLine | undefined => {
    if (surface.zoom() < streetZoom.whole) return undefined;
    const line = streetWays.streetAt(worldOf(pointOf(at)), surface.zoom(), reach.pick);
    if (line) seenStreets.set(line.id, line);
    return line;
  };
  const nameOf = ({ tags, lanes, road }: StreetLine) => tags.name ?? (road || !lanes[0] ? "Vei uten navn" : kindLabel(lanes[0]));
  /** All there is at a place to pick, from the top: the drawing's, and today's street among them by the level it's on. */
  const under = (at: XY): ({ id: string } | { street: StreetLine })[] => {
    const hits = hitsAt(at);
    const ids = hits.map(({ of }) => ({ id: of.one.id }));
    const street = todayAt(at);
    if (!street) return ids;
    const place = hits.findIndex(({ level, tier }) => level < street.layer || (level === street.layer && tier > tiers.road));
    return place < 0 ? [...ids, { street }] : [...ids.slice(0, place), { street }, ...ids.slice(place)];
  };
  const keyOf = (one: { id: string } | { street: StreetLine } | undefined) => (!one ? undefined : "id" in one ? one.id : String(one.street.id));
  let resting = 0;
  function name(what?: string, at?: Point) {
    window.clearTimeout(resting);
    tip.hide();
    if (!what || !at || coarse) return;
    resting = window.setTimeout(() => tip.show(what, () => document.createTextNode(what), at), restFor);
  }

  const pressTool = (at: XY, tool: Tool) => {
    const { tool: which, take, change } = now();
    if (which === "trace") return trace.press(at);
    const offer = tool.whole?.(at);
    if (offer) {
      const done = change(offer.drawing, { ids: tool.goesOn ? [] : offer.ids });
      if (done && tool.goesOn) put++;
      from = undefined;
      if (done && !tool.goesOn) take();
      return;
    }
    if (which === "ramp") {
      const road = roadAt(at);
      if (road && !from) from = { road, at: placeAt(at) };
      return paint();
    }
    const { lays } = tool;
    if (!lays) return;
    const near = coarse ? again.coarse : again.fine;
    const on = (place: Place | undefined) => Boolean(place && apart(place, placeAt(at)) * overlay.pixelsPerMetre() < near);
    // On its last point, or round to its first, it's done.
    if (on(laid.at(-1)) || (lays.round && laid.length >= lays.least && on(laid[0]))) return laid.length >= lays.least ? take() : undefined;
    const spot = settled(at, lays).at;
    if (!lays.round && laid.length > 2 && on(laid[0])) {
      laid.push(laid[0]);
      return take();
    }
    laid.push(spot);
    if (laid.length >= lays.most) take();
    else preview(coarse ? null : at);
  };
  const press = (at: XY) => {
    const { picked, pick, pickStreet, street } = now();
    name();
    const tool = toolOf(now());
    if (tool) return pressTool(at, tool);
    const there = under(at);
    over = undefined;
    const top = there[0];
    // With Shift, one more of them, or one less.
    if (keys.shift && top && "id" in top) return pick({ ids: picked.ids.includes(top.id) ? picked.ids.filter((id) => id !== top.id) : [...picked.ids, top.id] }, true);
    // Pressed again, the one under it; none under that, it's let go.
    const own = picked.ids.length === 1 ? picked.ids[0] : street && String(street.way);
    const next = picked.ids.length > 1 ? undefined : there[there.findIndex((one) => keyOf(one) === own) + 1];
    if (next && "street" in next) pickStreet({ way: next.street.id, name: nameOf(next.street) });
    else pick(next && { ids: [next.id] }, true);
  };
  const pointer: StreetPointer = {
    hover(at) {
      if (handles.dragging()) return true;
      const { tool } = now();
      const first = !at ? undefined : !tool ? under(at)[0] : tool === "ramp" ? [roadAt(at)].flatMap((id) => (id ? [{ id }] : []))[0] : undefined;
      if (tool) preview(at);
      container.classList.toggle("is-over-street", Boolean(first));
      container.classList.toggle("is-over-picked", Boolean(at && handles.holds(at)));
      if (keyOf(first) !== keyOf(over)) {
        over = first;
        paint();
        if (tool) preview(at);
        // Picked, its fields name it.
        const of = first && "id" in first && !now().picked.ids.includes(first.id) ? found(now().drawing, first.id) : undefined;
        name(of ? elementSummary(of) : first && "street" in first ? `${nameOf(first.street)} · i dag` : undefined, at ? pointOf(at) : undefined);
      }
      return true;
    },
    press(at) {
      press(at);
      return true;
    },
  };

  // --------------------------------------------------- the hand on the map
  const on = { capture: true, signal: gone.signal };
  /** The pointer that has hold of what's picked: the map hears none of it. */
  let grabbed = false;
  container.addEventListener(
    "pointerdown",
    (event) => {
      Object.assign(keys, { shift: event.shiftKey, alt: event.altKey });
      grabbed = false;
      if (event.target !== canvas && !canvas.contains(event.target as Node)) return;
      const box = canvas.getBoundingClientRect();
      const at: XY = [event.clientX - box.left, event.clientY - box.top];
      if (event.button || !event.isPrimary || !handles.holds(at)) return;
      grabbed = true;
      event.stopPropagation();
      handles.grab(event, () => press(at));
    },
    on,
  );
  // MapLibre's map listens for these beside the pointer's.
  for (const type of ["mousedown", "touchstart", "click"] as const)
    container.addEventListener(
      type,
      (event) => {
        if (!grabbed || !canvas.contains(event.target as Node)) return;
        event.stopPropagation();
        if (type === "touchstart" && event.cancelable) event.preventDefault();
      },
      { ...on, passive: false },
    );

  const typing = ({ target }: KeyboardEvent) => target instanceof Element && target.closest("input, textarea, select, [contenteditable], [data-strips], [role=radiogroup], dialog:not([data-drawing-map-maximized])");
  // While something's laid: Enter ends it, Backspace takes its last point back, or the last one put down, Escape the point too, and then the tool.
  const key = (event: KeyboardEvent) => {
    const { tool, take, undo, picked } = now();
    if (event.defaultPrevented || typing(event)) return;
    const step = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
    if (step && event.altKey && !tool && picked.ids.length) handles.nudge(step.map((by) => by * (event.shiftKey ? 10 : 1)) as Place);
    else if (!tool || event.metaKey || event.ctrlKey) return;
    else if (tool === "trace" && (event.key === "Backspace" || event.key === "Delete")) {
      if (!trace.takeOut()) return;
    }
    else if (event.key === "Enter" && laid.length) take();
    else if ((event.key === "Backspace" || event.key === "Escape") && laid.length) laid.pop();
    else if (event.key === "Escape" && from) from = undefined;
    else if (event.key === "Backspace" && put) {
      put--;
      undo.undo();
    } else if (event.key === "Escape") take();
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
    paint();
    preview(last);
  };
  window.addEventListener("keydown", key, on);
  const modifier = (event: KeyboardEvent) => {
    if (event.key !== "Shift" && event.key !== "Alt") return;
    keys[event.key === "Shift" ? "shift" : "alt"] = event.type === "keydown";
    if (now().tool && last) preview(last);
  };
  window.addEventListener("keydown", modifier, on);
  window.addEventListener("keyup", modifier, on);
  window.addEventListener("blur", () => Object.assign(keys, { shift: false, alt: false }), on);

  const rest = () => handles.dragging() || handles.lay();
  const begin = () => name();
  surface.on("movestart", begin);
  surface.on("moveend", rest);
  surface.on("resize", rest);
  const stopShowing = showsDrawnMap(() => {
    const { width, height } = surface.view();
    const at = surface.center();
    return { at, reach: (Math.min(width, height) / 2 / surface.view().scale) * metresPerWorld(at[0]) };
  });
  const update = (before?: DrawingEdited) => {
    const { drawing, tool } = now();
    if (!before || before.drawing.roads !== drawing.roads) flat = plane.flat(drawing.roads);
    if (before && before.tool !== tool) {
      from = undefined;
      put = 0;
      over = undefined;
      // Put down, it leaves what's been laid.
      if (finish(before)) return;
    }
    // Two corners of an outline aren't two of a rectangle.
    if (before && before.areaShape !== now().areaShape) laid = [];
    container.classList.toggle("is-laying-elements", Boolean(tool));
    trace.placing(tool === "trace");
    paint();
    if (tool) preview(last);
    else clear();
    if (!handles.dragging()) handles.lay();
  };
  update();
  return {
    pointer,
    update,
    remove() {
      window.clearTimeout(resting);
      gone.abort();
      stopShowing();
      surface.off("movestart", begin);
      surface.off("moveend", rest);
      surface.off("resize", rest);
      handles.remove();
      told();
      label.remove();
      tip.remove();
      trace.remove();
      overlay.remove();
      container.classList.remove("is-drawing-elements", "is-laying-elements", "is-over-street", "is-over-picked", "is-mark-dragging");
    },
  };
}
