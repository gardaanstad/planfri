/**
 * What the streets layer has besides the streets (street-view-layer.ts),
 * the same on either map: a project's planned layouts made into meshes, the
 * picked way outlined, the marks where sections are cut, and what answers
 * the pointer: a street under it named in a tooltip, a press on one handed
 * on. With all that lays out a street: loaded once there's any of it, or
 * once the streets are there to be pressed (gl-streets.ts, map-streets.ts).
 */
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./street-marks.css";
import type { Point } from "../lib/data";
import { kindLabel, lanesText, layoutOf, sectionLetter } from "../lib/street";
import { holds, outlineMesh, type StreetLine } from "../lib/street-geometry";
import { layoutReach } from "../lib/street-joint";
import { planStretches } from "../lib/street-plan";
import { groundOf, meetsBox, runsAlong } from "../lib/street-along";
import { type GroundLine, type W, bearingOf, distinct, groundLine, metresPerWorld, nearest, placeAt, pointOf, sectionStretches, worldOf } from "../lib/street-line";
import { streetZoom } from "../lib/street-look";
import { type DrawnRoad } from "../lib/map-drawing/model";
import { edgesOf } from "../lib/map-drawing/lines";
import { sharedGround } from "../lib/map-drawing/over-sections";
import { layings, tracing } from "../lib/street-replaced";
import { type MarkMove, type OpenStreet, type StreetMark, moveMark, pressMark } from "../lib/street-view";
import { lazyPart } from "./lazy-part";
import type { StreetPicked, StreetPlan } from "./map-api";
import type { MapSurface } from "./map-surface";
import { drawnCorners, extentOfPlan, usePlanDrawings, usePlansNear } from "./plan-drawings";
import { mapTooltip } from "./map-tooltip";
import type { XY } from "./map-view";
import { StreetOverlay } from "./street-overlay";
import { type StreetView, streetSource } from "./street-source";
import { type LaidOut, type StreetsOn, viewOn } from "./street-view-layer";
import { streetWays } from "./street-ways";

const noPlans: StreetPlan[] = [];
const noneTraced: NonNullable<StreetsOn["streets"]["traced"]> = [];
/** How far to each side of its line a street that's outlined is its project's to press, in metres. */
const tracedReach = 9;
/** The zoom the outline of a street takes over from the project's line: half way in as the streets fade in. */
const tracedFrom = (streetZoom.from + streetZoom.whole) / 2;

/** The zoom streets answer the pointer from: where their lanes can be told apart. Further out a press is the map's. */
const answersFrom = 16.5;
/** How long the pointer rests on a street before it's named, in milliseconds. */
const restFor = 350;

/** A street's name in a tooltip: its own, or what its first strip is, and its lanes. How wide it is, its section says, sidewalks drawn beside it and all. */
function streetTooltip(line: StreetLine) {
  const tooltip = document.createElement("div");
  const name = document.createElement("strong");
  name.className = "block font-medium";
  name.textContent = line.tags.name ?? (line.lanes[0] ? kindLabel(line.lanes[0]) : "Gate");
  tooltip.append(name);
  // Not what it is over again, where that's its name.
  const held = lanesText(line.lanes);
  if (held.toLocaleLowerCase("nb") !== name.textContent.toLocaleLowerCase("nb")) {
    const lanes = document.createElement("span");
    lanes.className = "block text-muted tabular-nums";
    lanes.textContent = held;
    tooltip.append(lanes);
  }
  return tooltip;
}

/** What a project's map drawing is drawn on the map with, for the few who do. */
const toolsCode = lazyPart(() => import("./element-tools"));
const ElementTools = toolsCode.component((code) => code.ElementTools);

/** Whether a place (world pixels) lies on a drawn road, over the ground or under it, on the street laid along the project's line or on a surface drawn: what a press opens its project from. */
function onRoads(roads: readonly DrawnRoad[], laid?: { line: readonly Point[]; reach: number }, surfaces: readonly W[][] = []) {
  const along = laid && groundLine(distinct(laid.line));
  const all = roads.flatMap(({ line: points, lanes }) => {
    if (points.length < 2) return [];
    const line = groundLine(points);
    const [left, right] = edgesOf(lanes);
    const reach = Math.max(-left, right) * line.perMetre;
    const [xs, ys] = [line.points.map(([x]) => x), line.points.map(([, y]) => y)];
    return [{ line, left, right, box: [Math.min(...xs) - reach, Math.min(...ys) - reach, Math.max(...xs) + reach, Math.max(...ys) + reach] }];
  });
  return ([x, y]: W) =>
    Boolean(along && nearest(along, [x, y]).distance <= laid!.reach) ||
    surfaces.some((ring) => holds(ring, [x, y])) ||
    all.some(({ line, left, right, box }) => {
      if (x < box[0] || x > box[2] || y < box[1] || y > box[3]) return false;
      const { offset, beyond } = nearest(line, [x, y]);
      return !beyond && offset >= left && offset <= right;
    });
}

/** They're drawn, marked and pressed on a map; on the page there's nothing. */
export function StreetParts(on: StreetsOn) {
  const { sink, surfaceOf, pointerRef, streets, active, layOut } = on;
  const said = { onPress: streets.onPress, onPlansInView: streets.onPlansInView, projects: streets.projects, active, layOut };
  const handlers = useRef(said);
  useEffect(() => {
    handlers.current = said;
  });
  const getSurface = useRef(surfaceOf);
  useEffect(() => {
    getSurface.current = surfaceOf;
  });
  const stableSurface = useCallback(() => getSurface.current(), []);
  const { lanes } = streets;

  // Planned layouts, each laid along its line, whenever there are any.
  // Their projects' own lines step aside while they show close in, and the
  // open project's for its street as it is today, once that's there; so do
  // other projects' lines that run along the open one's, which would lie
  // over its lanes.
  const open = streets.open;
  const drawsRoads = Boolean(streets.edited);
  // In its status's colour as the others are; in the accent on the map it's drawn on, which has no other projects, unless its roads are drawn.
  const status = open && (open.status ?? streets.projects?.find(({ id }) => id === open.projectId)?.status);
  const others = streets.planned === false ? noPlans : streets.plans;
  const stated = useMemo((): StreetPlan[] => [...(open?.side === "after" || (open && drawsRoads) ? [{ ...open, status }] : []), ...others], [open, drawsRoads, status, others]);
  const nearby = usePlansNear(stated, open?.projectId, stableSurface, Boolean(sink));
  const plans = usePlanDrawings(nearby, stableSurface, Boolean(sink));
  const plansKey = useMemo(
    () =>
      JSON.stringify(
        plans.map(({ projectId, title, status, line, sections, drawing }) => [
          projectId,
          title,
          status,
          line,
          sections.map(({ id, at, bearing, from, after, afterDecks }) => [id, at, bearing, from, after, afterDecks]),
          drawing && [drawing.roads, drawing.areas, drawing.lines, drawing.things, drawing.gone],
        ]),
      ),
    [plans],
  );
  const plansRef = useRef(plans);
  useEffect(() => {
    plansRef.current = plans;
  });
  // Laid over the tiles, which take over what's drawn as they're made (street-overlay.ts).
  const overlay = useRef<StreetOverlay | null>(null);
  useEffect(() => {
    if (!sink) return;
    overlay.current = new StreetOverlay((meshes) => sink.set("plan", meshes), lanes);
    return () => {
      overlay.current = null;
      sink.set("plan", []);
    };
  }, [sink, lanes]);
  useEffect(() => {
    const laid = overlay.current;
    const surface = sink ? getSurface.current() : null;
    if (!laid || !surface) return;
    laid.aim(
      plansRef.current.map(({ projectId, status, line, sections, drawing }) => {
        const { stretches, ...drawn } = sharedGround(line, sections, drawing);
        return { projectId, status, ...drawn, stretches: stretches.map(({ section, ...stretch }) => ({ ...stretch, key: `${projectId}:${section.id}` })) };
      }),
    );
    let waiting: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      clearTimeout(waiting);
      const left = lanes ? streetSource.settlesIn(viewOn(surface)) : 0;
      if (!left) laid.settle();
      else if (left < Infinity) waiting = setTimeout(look, left);
      laid.put();
    };
    // Once the streets have heard of the plans too.
    waiting = setTimeout(look);
    const stop = streetSource.subscribe(look);
    return () => {
      clearTimeout(waiting);
      stop();
    };
  }, [sink, lanes, plansKey]);
  const own = open?.projectId;
  const ownKey = JSON.stringify(open?.line ?? []);
  const projects = streets.projects;
  const traced = streets.traced ?? noneTraced;
  useEffect(() => {
    const surface = sink ? getSurface.current() : null;
    if (!sink || !surface || (plansKey === "[]" && !own && !traced.length)) return;
    const planned = plansRef.current.flatMap(({ projectId, line, sections, drawing }): [string, number | ((at: W) => boolean)][] => {
      const layouts = line.length ? sections.flatMap((section) => layoutOf(section, "after") ?? []) : [];
      const reach = layouts.length ? Math.max(...layouts.flatMap(layoutReach).map(Math.abs)) : 0;
      if (!drawing) return reach ? [[projectId, reach / metresPerWorld(line[0][0])]] : [];
      // An area gives way to the squares and lawns drawn in it.
      const surfaces = line.length ? [] : (drawing.areas ?? []).map(({ ring }) => ring.map(worldOf));
      return drawing.roads.length || reach || surfaces.length ? [[projectId, onRoads(drawing.roads, reach ? { line, reach } : undefined, surfaces)]] : [];
    });
    const laid = plansRef.current.flatMap(({ projectId, line, sections }) => (projectId === own ? planStretches(line, sections).flatMap(({ layout, line }) => (layout.lanes.length ? [groundOf(line)] : [])) : []));
    const tracedHere = traced.map(({ id, line }) => [id, tracedReach / metresPerWorld(line[0][0])] as const);
    const ownLine = JSON.parse(ownKey) as Point[];
    /** Those along the streets laid out in view, as the map last came to rest. */
    let beside: string[] = [];
    const lookBeside = () => {
      const { zoom, box } = viewOn(surface);
      const streets: GroundLine[] = [...laid, ...(ownLine.length > 1 ? [groundLine(ownLine)] : [])].filter(({ points }) => meetsBox(points, box));
      beside =
        zoom < streetZoom.whole || !streets.length
          ? []
          : (handlers.current.projects ?? []).flatMap(({ id, geometry, geometryType }) => (geometryType === "line" && geometry.length > 1 && runsAlong(groundOf(geometry), streets, box) ? [id] : []));
    };
    let aside = "";
    const step = () => {
      const close = surface.zoom() >= streetZoom.whole;
      const today = close && own && lanes && streetSource.drawsIn(viewOn(surface));
      const outlined = traced.length > 0 && lanes && surface.zoom() >= tracedFrom && streetSource.drawsIn(viewOn(surface));
      const ids: LaidOut = new Map<string, number | "beside" | ((at: W) => boolean)>([...(close && own ? beside.map((id) => [id, "beside"] as const) : []), ...(today ? [[own, 0] as const] : []), ...(outlined ? tracedHere : []), ...(close ? planned : [])]);
      const now = [...ids.keys()].map((id) => `${id} ${typeof ids.get(id)}`).join(" ");
      if (now === aside) return;
      aside = now;
      handlers.current.layOut(ids);
    };
    const rest = () => {
      lookBeside();
      step();
    };
    rest();
    const stop = streetSource.subscribe(step);
    surface.on("move", step);
    surface.on("moveend", rest);
    return () => {
      stop();
      surface.off("move", step);
      surface.off("moveend", rest);
      if (aside) handlers.current.layOut(new Map());
    };
  }, [sink, plansKey, own, ownKey, lanes, projects, traced]);

  // Whether any plan lies in view, drawn or not, where someone asks.
  const asked = Boolean(streets.onPlansInView);
  const all = streets.plans;
  useEffect(() => {
    const surface = sink ? getSurface.current() : null;
    if (!surface || !active || !asked) return;
    const placesOf = ({ line, sections, drawing, drawn }: StreetPlan) =>
      [...planStretches(line, sections).map(({ line }) => groundOf(line).points), ...(drawing ? [...drawing.roads.map(({ line }) => line.map(worldOf)), ...(drawing.areas ?? []).map(({ ring }) => ring.map(worldOf)), ...(drawing.lines ?? []).map(({ line }) => line.map(worldOf)), ...(drawing.things ?? []).map(({ at }) => [worldOf(at)])] : []), ...(drawn ? [drawnCorners(drawn)] : [])];
    // Laid out only once the view's where it lies.
    const known = new Map<StreetPlan, readonly (readonly W[])[]>();
    const plans = [...(open ? [open] : []), ...all].map((plan) => ({ plan, extent: plan.drawing ? undefined : extentOfPlan(plan) }));
    const inView = ({ plan, extent }: (typeof plans)[number], box: StreetView["box"]) => {
      if (extent && !(extent[0] < box[2] && extent[2] > box[0] && extent[1] < box[3] && extent[3] > box[1])) return false;
      if (!known.has(plan)) known.set(plan, placesOf(plan));
      return known.get(plan)!.some((points) => meetsBox(points, box));
    };
    const look = () => {
      const { zoom, box } = viewOn(surface);
      handlers.current.onPlansInView?.(zoom < streetZoom.from ? undefined : plans.some((one) => inView(one, box)));
    };
    look();
    surface.on("moveend", look);
    surface.on("resize", look);
    return () => {
      surface.off("moveend", look);
      surface.off("resize", look);
    };
  }, [sink, active, asked, open, all]);

  // Today's streets without what the plans take the place of, while they show; a change goes from the one to the other, not by way of today's.
  const [shownAs] = useState(() => Symbol("plans"));
  useEffect(() => {
    if (sink && lanes) streetWays.replace(shownAs, plansKey === "[]" && !traced.length ? null : [...plansRef.current.flatMap(layings), ...traced.map(tracing)]);
  }, [sink, lanes, plansKey, traced, shownAs]);
  useEffect(() => (sink && lanes ? () => streetWays.replace(shownAs, null) : undefined), [sink, lanes, shownAs]);

  // The picked way outlined, or the plan laid out where it was picked.
  const picked = streets.picked ?? null;
  useEffect(() => {
    if (!sink || !picked) return;
    const { way, at } = picked;
    let made: Outlined | undefined;
    const build = () => {
      const line = outlined(way, at);
      if (line === made) return;
      made = line;
      sink.set("pick", line ? [outlineMesh(`pick:${way}`, line)] : []);
    };
    build();
    const stop = streetSource.subscribe(build);
    return () => {
      stop();
      sink.set("pick", []);
    };
  }, [sink, picked]);

  // Where sections are cut, none while its roads are drawn there.
  const marked = drawsRoads ? undefined : open;
  const marks = useMemo(() => ({ cuts: [...(marked ? cutsOf(marked) : []), ...(picked ? [pickedCut(picked)] : [])], takeovers: marked ? takeoversOf(marked) : [] }), [marked, picked]);
  const marksKey = JSON.stringify(marks);
  // Where it's edited they're dragged along the line.
  const movable = Boolean(streets.movable);
  const along = useRef(open?.line);
  useEffect(() => {
    along.current = open?.line;
  });
  const put = useRef(new Map<string, StreetMarkDrawn>());
  // Those there already are changed in place: one of them may be in a hand.
  useEffect(() => {
    const surface = sink ? getSurface.current() : null;
    if (!sink || !surface || !active) return;
    const { cuts, takeovers } = JSON.parse(marksKey) as { cuts: StreetCut[]; takeovers: StreetTakeover[] };
    const slides: Slides | undefined = movable ? (holds, mark, at) => slideAlong(surface, holds, { mark, at, line: () => along.current ?? [] }) : undefined;
    const next = new Map<string, StreetMarkDrawn>();
    const keep = <T,>(key: string, of: T, make: (surface: MapSurface, of: T, slides?: Slides) => StreetMarkDrawn<T>) => {
      const was = put.current.get(key) as StreetMarkDrawn<T> | undefined;
      was?.set(of);
      next.set(key, (was ?? make(surface, of, slides)) as StreetMarkDrawn);
    };
    // Only pulled, so there where it's edited.
    if (slides) for (const one of takeovers) keep(`takeover ${one.mark.id}`, one, takeoverMark);
    for (const cut of cuts) keep(`cut ${cut.key}`, cut, cutMark);
    for (const [key, mark] of put.current) if (!next.has(key)) mark.remove();
    put.current = next;
  }, [sink, active, movable, marksKey]);
  useEffect(
    () => () => {
      for (const mark of put.current.values()) mark.remove();
      put.current = new Map();
    },
    [sink, active, movable],
  );

  // The pointer, where a press on a street does something.
  const pressed = lanes && Boolean(streets.onPress);
  useEffect(() => {
    const surface = sink ? getSurface.current() : null;
    if (!sink || !surface || !active || !pressed) return;
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    const element = surface.container;
    const tip = mapTooltip(surface, { className: "project-tooltip", offset: -10 });
    let moving = false;
    let pressedKey: string | undefined;
    // Streets are half the map: one is named once the pointer rests on it, not as it passes.
    let resting = 0;
    let waiting: string | undefined;
    const rested = (key: string | undefined, show?: () => void) => {
      if (key === waiting && key) return;
      window.clearTimeout(resting);
      waiting = key;
      if (show)
        resting = window.setTimeout(() => {
          waiting = undefined;
          show();
        }, restFor);
    };
    let last: XY | null = null;
    // They answer from now, their code having come after the streets; for tests.
    element.dataset.streetsPressable = "";
    const worldAt = ([x, y]: XY): [number, number] => {
      const view = surface.view();
      return [(x + view.left) / view.scale, (y + view.top) / view.scale];
    };
    const over = (on: boolean) => element.classList.toggle("is-over-street", on);
    pointerRef.current = {
      hover(point) {
        last = point;
        const at = point && !moving && !coarse && surface.zoom() >= answersFrom ? worldAt(point) : undefined;
        const way = at && streetWays.streetAt(at, surface.zoom(), 3);
        // A sidewalk is its street's.
        const line = way && streetWays.streetOf(way, at);
        if (!line || !point) {
          rested(undefined);
          over(false);
          tip.hide();
          return false;
        }
        const key = `street:${line.id}`;
        // Pressed, its panel names it: no tooltip till the pointer has been off it.
        if (key !== pressedKey) pressedKey = undefined;
        else {
          tip.hide();
          return true;
        }
        if (tip.key === key) {
          tip.move(surface.unproject(point));
          return true;
        }
        over(false);
        tip.hide();
        rested(key, () => {
          over(true);
          tip.show(key, () => streetTooltip(line), surface.unproject(last!));
        });
        return true;
      },
      press(point) {
        const onPress = handlers.current.onPress;
        if (!onPress || surface.zoom() < answersFrom) return false;
        rested(undefined);
        const line = streetWays.streetAt(worldAt(point), surface.zoom(), coarse ? 10 : 4);
        if (!line) return false;
        tip.hide();
        pressedKey = `street:${streetWays.streetOf(line, worldAt(point)).id}`;
        onPress({ way: line.id, at: surface.unproject(point) });
        return true;
      },
    };
    // No tooltip while the map moves.
    const move = () => {
      if (moving) return;
      moving = true;
      rested(undefined);
      tip.hide();
      over(false);
    };
    const rest = () => {
      moving = false;
    };
    surface.on("move", move);
    surface.on("moveend", rest);
    // A resize moves the map without ending a move.
    surface.on("resize", rest);
    return () => {
      delete element.dataset.streetsPressable;
      pointerRef.current = null;
      window.clearTimeout(resting);
      surface.off("move", move);
      surface.off("moveend", rest);
      surface.off("resize", rest);
      tip.remove();
      over(false);
    };
  }, [sink, active, pressed, pointerRef]);
  return streets.edited && sink && active ? createElement(ElementTools, on) : null;
}

// ---------------------------------------------------------------------------
// Where a section is cut: as a regulation plan marks its section A–A, a thin
// dash-dot line across the street, an arrow at each end pointing the way
// it's looked along, its letter at each end in a small round chip.

type StreetCut = {
  key: string;
  /** Where the cut crosses the street's middle line. */
  at: Point;
  /** The way the section is looked along, degrees clockwise from north. */
  bearing: number;
  /** How far the cut reaches each side, metres: left (negative) and right. */
  from: number;
  to: number;
  /** Its letter, "A"; none for a street picked on the map, marked where it's cut alone. */
  label?: string;
  /** The section shown now: drawn in ink, the others muted. */
  current: boolean;
  /** What its letter chooses as it's pressed. */
  mark?: StreetMark;
};

/** How far a cut with no layout yet is marked each side, and past the layout it has, in metres. */
const bareCut = 8;
const overhang = 1.5;
/** Where an open project's sections are cut, each mark as wide as the layout shown. */
const cutsOf = ({ projectId, sections, side, current }: OpenStreet) =>
  sections.flatMap((section, index): StreetCut[] => {
    const { id, at, bearing } = section;
    if (!at || bearing === undefined) return [];
    const layout = layoutOf(section, side) ?? layoutOf(section, side === "after" ? "before" : "after");
    const [left, right] = layout ? layoutReach(layout) : [];
    const [from, to] = left === undefined || right === undefined ? [-bareCut, bareCut] : [left - overhang, right + overhang];
    return [{ key: id, at, bearing, from, to, label: sectionLetter(index), current: index === current, mark: { projectId, kind: "section", id } }];
  });

const pickedCut = ({ way, foot, bearing, from, to }: StreetPicked): StreetCut => ({ key: `pick:${way}`, at: foot, bearing, from: from - overhang, to: to + overhang, current: true });

type Outlined = Parameters<typeof outlineMesh>[1];
/** What's outlined of a street picked: its way, or where a plan has taken that one's place there, the plan's ground as laid. */
function outlined(id: number, at: Point): Outlined | undefined {
  const spot = worldOf(at);
  const line = streetWays.lineAt(id, spot);
  const plan = line && streetWays.hidesAt(line, nearest(line, spot).along) ? streetWays.planAt(spot) : undefined;
  if (!plan?.reach) return line;
  const known = planOutlines.get(plan);
  if (known) return known;
  const [left, right] = plan.reach;
  const made: Outlined = { ...plan.ground, lanes: [{ kind: "unknown", width: right - left }], centre: -left };
  planOutlines.set(plan, made);
  return made;
}
/** Made once for a plan, so one that's the same is told by its outline. */
const planOutlines = new WeakMap<object, Outlined>();

/** A mark as it's put on the map: changed to what it's now, or taken off. */
type StreetMarkDrawn<T = unknown> = { set: (of: T) => void; remove: () => void };
/** Lets a mark be dragged by some of its elements, from where it is as it's taken hold of. */
type Slides = (holds: readonly Element[], mark: StreetMark, at: () => Point) => void;

/** How far the pointer goes before a press on a mark is a drag, in pixels. */
const slop = 4;
/**
 * Elements that drag a mark along a line (`[lat, lng]`; anywhere, where
 * there's none), told through `moveMark` once a frame: the mark itself is
 * where whoever listens puts it. Escape gives the drag up; the click a drag
 * ends in presses nothing.
 */
export function slideAlong(surface: MapSurface, holds: readonly Element[], { mark, at, line }: { mark: StreetMark; at: () => Point; line: () => readonly Point[] }) {
  let held: { pointer: number; from: XY; off: XY; ground?: GroundLine; moved: boolean; last?: Pick<MarkMove, "at" | "bearing"> } | null = null;
  let frame = 0;
  let dragged = false;
  // Where the map lies, asked as it's taken hold of: each move asked again had the page laid out for it.
  let box = { left: 0, top: 0 };
  const local = ({ clientX, clientY }: PointerEvent): XY => [clientX - box.left, clientY - box.top];
  const end = (phase: "drop" | "cancel") => {
    const was = held;
    held = null;
    cancelAnimationFrame(frame);
    window.removeEventListener("keydown", escape, true);
    surface.container.classList.remove("is-mark-dragging");
    if (was?.moved) moveMark({ mark, at: at(), ...was.last, phase });
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !held?.moved) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    end("cancel");
  };
  const down = (event: Event) => {
    const press = event as PointerEvent;
    if (press.button !== 0 || held) return;
    (press.currentTarget as Element).setPointerCapture(press.pointerId);
    box = surface.canvas.getBoundingClientRect();
    const from = local(press);
    const [x, y] = surface.project(at());
    const drawn = distinct(line());
    dragged = false;
    held = { pointer: press.pointerId, from, off: [from[0] - x, from[1] - y], ground: drawn.length > 1 ? groundLine(drawn) : undefined, moved: false };
    window.addEventListener("keydown", escape, true);
  };
  const move = (event: Event) => {
    const now = held;
    if (!now || (event as PointerEvent).pointerId !== now.pointer) return;
    const [x, y] = local(event as PointerEvent);
    if (!now.moved && Math.hypot(x - now.from[0], y - now.from[1]) < slop) return;
    now.moved = dragged = true;
    surface.container.classList.add("is-mark-dragging");
    const spot = surface.unproject([x - now.off[0], y - now.off[1]]);
    const near = now.ground && nearest(now.ground, worldOf(spot));
    now.last = near ? { at: pointOf(near.foot), bearing: bearingOf(near.dir) } : { at: spot };
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => now.last && moveMark({ mark, ...now.last, phase: "move" }));
  };
  const up = (event: Event) => {
    if (held && (event as PointerEvent).pointerId === held.pointer) end(event.type === "pointerup" ? "drop" : "cancel");
  };
  for (const hold of holds) {
    // Neither map takes the press for a pan or a point drawn.
    for (const type of ["pointerdown", "mousedown", "touchstart", "dblclick"] as const) hold.addEventListener(type, (event) => event.stopPropagation());
    hold.addEventListener("pointerdown", down);
    hold.addEventListener("pointermove", move);
    hold.addEventListener("pointerup", up);
    hold.addEventListener("pointercancel", up);
    hold.addEventListener(
      "click",
      (event) => {
        if (dragged) event.stopImmediatePropagation();
        dragged = false;
      },
      true,
    );
    hold.addEventListener("click", (event) => event.stopPropagation());
  }
}

/** A chip that chooses what it marks as it's pressed: the page's own choice between them does the same from the keyboard. */
const pressableChip = "pointer-events-auto cursor-pointer after:absolute after:-inset-2";
function pressable(chip: HTMLElement, mark: StreetMark) {
  // Neither map takes the press for a pan or a point drawn: MapLibre's listens for mice and touches, the own one for pointers.
  for (const type of ["pointerdown", "mousedown", "touchstart", "dblclick"] as const) chip.addEventListener(type, (event) => event.stopPropagation());
  chip.addEventListener("click", (event) => {
    event.stopPropagation();
    pressMark(mark);
  });
}

const svgNs = "http://www.w3.org/2000/svg";

/** Where a section takes over from the one before it, pulled along the line: a bar across the street with a grip, as on its profile. */
type StreetTakeover = {
  at: Point;
  /** The way the line heads there. */
  bearing: number;
  /** How wide the street is there, in metres. */
  width: number;
  mark: StreetMark;
};
function takeoversOf({ projectId, line, sections, side }: OpenStreet): StreetTakeover[] {
  const drawn = distinct(line);
  if (drawn.length < 2 || sections.length < 2) return [];
  const ground = groundLine(drawn);
  const widthOf = (section: (typeof sections)[number]) => {
    const layout = layoutOf(section, side) ?? layoutOf(section, side === "after" ? "before" : "after");
    return layout ? layoutReach(layout).reduce((left, right) => right - left) : bareCut * 2;
  };
  const stretches = sectionStretches(ground, sections);
  return stretches.slice(1).map(({ section, from }, i) => {
    const { at, dir } = placeAt(ground, from);
    return { at: pointOf(at), bearing: bearingOf(dir), width: Math.max(widthOf(section), widthOf(stretches[i].section)), mark: { projectId, kind: "takeover", id: section.id } };
  });
}
function takeoverMark(surface: MapSurface, takeover: StreetTakeover, slides?: Slides): StreetMarkDrawn<StreetTakeover> {
  const root = document.createElement("div");
  root.className = "street-cut";
  root.dataset.streetTakeover = takeover.mark.id;
  root.setAttribute("aria-hidden", "true");
  const bar = document.createElement("span");
  bar.className = "street-takeover street-hold";
  slides?.([bar], takeover.mark, () => takeover.at);
  root.append(bar);
  const marker = surface.marker(root);
  let drawnAt = Number.NaN;
  const draw = () => {
    const zoom = surface.zoom();
    if (zoom === drawnAt) return;
    drawnAt = zoom;
    root.hidden = zoom < streetZoom.whole;
    bar.style.width = `${Math.max(24, (takeover.width * 2 ** zoom) / metresPerWorld(takeover.at[0])).toFixed(1)}px`;
    bar.style.transform = `translate(-50%, -50%) rotate(${takeover.bearing.toFixed(1)}deg)`;
  };
  const place = () => {
    marker.setAt(takeover.at);
    drawnAt = Number.NaN;
    draw();
  };
  place();
  surface.on("move", draw);
  return {
    set(next) {
      Object.assign(takeover, next);
      place();
    },
    remove() {
      surface.off("move", draw);
      marker.remove();
    },
  };
}

function cutMark(surface: MapSurface, cut: StreetCut, slides?: Slides): StreetMarkDrawn<StreetCut> {
  const root = document.createElement("div");
  root.className = "street-cut";
  root.dataset.streetCut = cut.key;
  root.setAttribute("aria-hidden", "true");
  const svg = document.createElementNS(svgNs, "svg");
  const halo = document.createElementNS(svgNs, "path");
  halo.setAttribute("class", "street-cut-halo");
  const line = document.createElementNS(svgNs, "path");
  line.setAttribute("class", "street-cut-line");
  const arrows = document.createElementNS(svgNs, "path");
  arrows.setAttribute("class", "street-cut-arrows");
  svg.append(halo, line, arrows);
  const { label, mark } = cut;
  const chips = [0, 1].flatMap(() => {
    if (!label || !mark) return [];
    const chip = document.createElement("span");
    pressable(chip, mark);
    return [chip];
  });
  // Dragged by its letters, or by the line itself.
  const grip = document.createElementNS(svgNs, "path");
  if (slides && mark) {
    grip.setAttribute("class", "street-cut-grip");
    svg.append(grip);
    slides([...chips, grip], mark, () => cut.at);
  }
  root.append(svg, ...chips);
  const marker = surface.marker(root);
  const dress = () => {
    root.dataset.current = cut.current ? "true" : "false";
    for (const chip of chips) {
      chip.className = `street-cut-chip absolute flex size-5 items-center justify-center rounded-full border border-border bg-surface text-2xs font-semibold hover:bg-surface-muted hover:text-ink ${cut.current ? "text-ink" : "text-muted"} ${pressableChip}${slides ? " street-hold" : ""}`;
      chip.textContent = cut.label ?? "";
    }
    marker.setAt(cut.at);
  };
  dress();

  // Drawn again as the zoom changes: the cut reaches as far on the ground at every zoom.
  let drawnAt = Number.NaN;
  const draw = () => {
    const zoom = surface.zoom();
    if (zoom === drawnAt) return;
    drawnAt = zoom;
    // Further out, a street is too narrow for a mark across it.
    root.hidden = zoom < streetZoom.whole;
    if (root.hidden) return;
    const perMetre = 2 ** zoom / metresPerWorld(cut.at[0]);
    const turn = (cut.bearing * Math.PI) / 180;
    // Across the street to the right, and the way it's looked along, on screen (y down).
    const right: XY = [Math.cos(turn), Math.sin(turn)];
    const ahead: XY = [Math.sin(turn), -Math.cos(turn)];
    const at = (metres: number, forward = 0): XY => [right[0] * metres * perMetre + ahead[0] * forward, right[1] * metres * perMetre + ahead[1] * forward];
    const [a, b] = [at(cut.from), at(cut.to)];
    const segment = `M${a[0].toFixed(1)} ${a[1].toFixed(1)}L${b[0].toFixed(1)} ${b[1].toFixed(1)}`;
    halo.setAttribute("d", segment);
    line.setAttribute("d", segment);
    grip.setAttribute("d", segment);
    // At each end, a short stem and a head, pointing ahead.
    const arrow = (end: number) => {
      const stem = [at(end), at(end, 9)];
      const tip = at(end, 15);
      const side = (sign: number): XY => {
        const base = at(end, 8);
        return [base[0] + right[0] * 4 * sign, base[1] + right[1] * 4 * sign];
      };
      const [l, r] = [side(-1), side(1)];
      const f = (p: XY) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
      return `M${f(stem[0])}L${f(stem[1])}M${f(l)}L${f(tip)}L${f(r)}Z`;
    };
    arrows.setAttribute("d", arrow(cut.from) + arrow(cut.to));
    // The chips just past the ends, outward.
    const outward = (end: XY, other: XY): XY => {
      const dx = end[0] - other[0];
      const dy = end[1] - other[1];
      const length = Math.hypot(dx, dy) || 1;
      return [end[0] + (dx / length) * 14, end[1] + (dy / length) * 14];
    };
    const places = [outward(a, b), outward(b, a)];
    for (const [i, chip] of chips.entries()) {
      const place = places[i];
      chip.style.transform = `translate(${place[0].toFixed(1)}px, ${place[1].toFixed(1)}px) translate(-50%, -50%)`;
    }
  };
  draw();
  surface.on("move", draw);
  return {
    set(next) {
      Object.assign(cut, next);
      dress();
      drawnAt = Number.NaN;
      draw();
    },
    remove() {
      surface.off("move", draw);
      marker.remove();
    },
  };
}
