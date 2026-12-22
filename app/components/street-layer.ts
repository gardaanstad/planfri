/**
 * What the streets layer has besides the streets (street-view-layer.ts),
 * the same on either map: a project's planned layouts made into meshes, the
 * picked way outlined, the marks where sections are cut, and what answers
 * the pointer: a street under it named in a tooltip, a press on one handed
 * on. With all that lays out a street: loaded once there's any of it, or
 * once the streets are there to be pressed (gl-streets.ts, map-streets.ts).
 */
import { useEffect, useMemo, useRef } from "react";
import "./street-marks.css";
import { type Point, type Status, statuses } from "../lib/data";
import { type SectionLayout, kindLabel, lanesText, layoutOf, sectionLetter, turned } from "../lib/street";
import type { StreetMesh } from "../lib/street-draw";
import type { JunctionLayout } from "../lib/junction";
import { directionOf, junctionMesh, reachOf, widestGap } from "../lib/junction-geometry";
import { type PlanStretch, type PlanTaken, layoutReach, outlineMesh, planCrossings, planMesh, planStretches, type StreetLine } from "../lib/street-geometry";
import { groundOf, meetsBox, runsAlong } from "../lib/street-along";
import { offLine } from "../lib/line-redrawn";
import { type GroundLine, type W, bearingOf, bearingsApart, distinct, groundLine, lengthOf, metresPerWorld, nearest, placeAt, pointOf, sectionStretches, worldOf } from "../lib/street-line";
import { streetZoom } from "../lib/street-look";
import { layings } from "../lib/street-replaced";
import { type MarkMove, type OpenStreet, type StreetMark, moveMark, pressMark } from "../lib/street-view";
import type { StreetPicked, StreetPlan } from "./map-api";
import type { MapSurface } from "./map-surface";
import { mapTooltip } from "./map-tooltip";
import type { XY } from "./map-view";
import { streetSource } from "./street-source";
import { type LaidOut, type StreetsOn, viewOn } from "./street-view-layer";
import { streetWays } from "./street-ways";

const noPlans: StreetPlan[] = [];

/** The zoom streets answer the pointer from: where their lanes can be told apart. Further out a press is the map's. */
const answersFrom = 16.5;
/** How long the pointer rests on a street before it's named, in milliseconds. */
const restFor = 350;

/** A plan's mesh, made again only as the plan changes, or as more streets that cross it are read. */
const plansMade = new Map<string, { signature: string; mesh: StreetMesh | undefined }>();
type Stretch = Pick<PlanStretch<unknown>, "line" | "portals" | "joins"> & { key: string; status?: Status; layout: SectionLayout };
type PlannedJunction = { key: string; status?: Status; at: Point; layout: JunctionLayout };
function made(key: string, status: Status | undefined, of: unknown, make: () => StreetMesh | undefined) {
  const signature = JSON.stringify([status, of]);
  const before = plansMade.get(key);
  if (before?.signature === signature) return before.mesh;
  const plain = make();
  const mesh = plain && status ? { ...plain, outline: statuses[status].color } : plain;
  plansMade.set(key, { signature, mesh });
  // Kept for a few dozen plans at most.
  if (plansMade.size > 64) plansMade.delete(plansMade.keys().next().value!);
  return mesh;
}
function stretchMesh({ key, status, line, layout, portals, joins }: Stretch, places: readonly W[], junctions: readonly PlannedJunction[]) {
  const round = { crossed: planCrossings(line, layout.lanes, streetWays.netRound(places, placesApart)), portals, joins, taken: junctionsOn(line, junctions) };
  return made(key, status, [line, layout, round], () => planMesh(`plan:${key}`, line, layout, round));
}
/** Places along a line, this many metres apart at most: close enough that no tile of streets it passes is missed, as one knows them some way past its edge, nor any street that crosses it. */
const placesApart = 120;
function placesAlong(points: readonly Point[]): W[] {
  const line = groundLine(distinct(points));
  const count = Math.max(1, Math.ceil(lengthOf(line) / placesApart));
  return Array.from({ length: count + 1 }, (_, i) => placeAt(line, (lengthOf(line) * i) / count).at);
}
/** The stretches of a planned street its junctions are drawn over, arms and all, with the arm it goes on in at each end. */
function junctionsOn(points: readonly Point[], junctions: readonly PlannedJunction[]) {
  const line = groundLine(points);
  return junctions.flatMap(({ at, layout }): PlanTaken[] => {
    if (layout.form === "interchange") return [];
    const { along, beyond, distance } = nearest(line, worldOf(at));
    if (distance > beyond + 12) return [];
    const middle = along ? along + beyond : -beyond;
    const reach = reachOf(layout);
    const armAt = (place: number, turn: number) => {
      const bearing = bearingOf(placeAt(line, place).dir) + turn;
      const arm = layout.arms.find((one) => bearingsApart(one.bearing, bearing) < 30);
      return arm && (turn ? turned(arm.lanes) : arm.lanes);
    };
    // A hand's breadth in under its arms, so no gap shows between.
    return [{ from: middle - reach + 0.3, to: middle + reach - 0.3, before: armAt(middle - reach, 180), after: armAt(middle + reach, 0) }];
  });
}
const plannedMesh = ({ key, status, at, layout }: PlannedJunction) => made(key, status, [at, layout], () => junctionMesh(`plan:${key}`, at, layout));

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

/** They're drawn, marked and pressed on a map; on the page there's nothing. */
export function StreetParts({ sink, surfaceOf, pointerRef, streets, active, layOut }: StreetsOn) {
  const said = { onPress: streets.onPress, onPlansInView: streets.onPlansInView, projects: streets.projects, active, layOut };
  const handlers = useRef(said);
  useEffect(() => {
    handlers.current = said;
  });
  const getSurface = useRef(surfaceOf);
  useEffect(() => {
    getSurface.current = surfaceOf;
  });
  const { lanes } = streets;

  // Planned layouts, each laid along its line, and the intersections over
  // them, whenever there are any.
  // Their projects' own lines step aside while they show close in, and the
  // open project's for its street as it is today, once that's there; so do
  // other projects' lines that run along the open one's, which would lie
  // over its lanes.
  const open = streets.open;
  // In its status's colour as the others are; in the accent on the map it's drawn on, which has no other projects.
  const status = open && streets.projects?.find(({ id }) => id === open.projectId)?.status;
  const others = streets.planned === false ? noPlans : streets.plans;
  const plans = useMemo((): StreetPlan[] => [...(open?.side === "after" ? [{ ...open, status }] : []), ...others], [open, status, others]);
  const plansKey = JSON.stringify(
    plans.map(({ projectId, title, status, line, sections, junctions }) => [
      projectId,
      title,
      status,
      line,
      sections.map(({ id, at, bearing, from, after, afterDecks }) => [id, at, bearing, from, after, afterDecks]),
      junctions.map(({ id, at, after }) => [id, at, after]),
    ]),
  );
  const plansRef = useRef(plans);
  useEffect(() => {
    plansRef.current = plans;
  });
  const own = open?.projectId;
  const ownKey = JSON.stringify(open?.line ?? []);
  const projects = streets.projects;
  useEffect(() => {
    const surface = sink ? getSurface.current() : null;
    if (!sink || !surface || (plansKey === "[]" && !own)) return;
    const stretches = plansRef.current.flatMap(({ projectId, status, line, sections }) =>
      planStretches(line, sections).map(({ section, ...stretch }): Stretch => ({ ...stretch, status, key: `${projectId}:${section.id}`, layout: layoutOf(section, "after")! })),
    );
    const junctions = plansRef.current.flatMap(({ projectId, status, junctions }) =>
      junctions.flatMap(({ id, at, after }): PlannedJunction[] => (after ? [{ key: `${projectId}:${id}`, status, at, layout: after }] : [])),
    );
    // Those unchanged keep their meshes, uploaded once. A stretch is laid
    // out again only as streets that may cross it come, and with the lanes
    // of all of Norway's plans, not before the map is by it.
    let read = -1;
    const along = stretches.map((stretch) => ({ stretch, places: placesAlong(stretch.line), round: null as string | null, mesh: undefined as StreetMesh | undefined }));
    const lay = () => {
      if (!(stretches.length + junctions.length) || read === streetSource.read) return;
      let changed = read < 0;
      read = streetSource.read;
      for (const one of along) {
        const round = streetWays.comeRound(one.places);
        if (round === one.round || (lanes && !round && !one.mesh)) continue;
        changed = true;
        one.round = round;
        one.mesh = stretchMesh(one.stretch, one.places, junctions);
      }
      if (changed) sink.set("plan", [...along.flatMap(({ mesh }) => mesh ?? []), ...junctions.flatMap((one) => plannedMesh(one) ?? [])]);
    };
    // A line planned at its junctions alone shows between them.
    const planned = plansRef.current.flatMap(({ projectId, line, sections }): [string, number][] => {
      const layouts = sections.flatMap((section) => layoutOf(section, "after") ?? []);
      return layouts.length && line.length ? [[projectId, Math.max(...layouts.flatMap(layoutReach).map(Math.abs)) / metresPerWorld(line[0][0])]] : [];
    });
    const laid = stretches.filter(({ key, layout }) => own && key.startsWith(`${own}:`) && layout.lanes.length).map(({ line }) => groundOf(line));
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
      const ids: LaidOut = new Map<string, number | "beside">([...(close && own ? beside.map((id) => [id, "beside"] as const) : []), ...(today ? [[own, 0] as const] : []), ...(close ? planned : [])]);
      const now = [...ids].join(" ");
      if (now === aside) return;
      aside = now;
      handlers.current.layOut(ids);
    };
    const rest = () => {
      lookBeside();
      step();
    };
    lay();
    rest();
    const stop = streetSource.subscribe(() => {
      lay();
      step();
    });
    surface.on("move", step);
    surface.on("moveend", rest);
    return () => {
      stop();
      surface.off("move", step);
      surface.off("moveend", rest);
      sink.set("plan", []);
      if (aside) handlers.current.layOut(new Map());
    };
  }, [sink, plansKey, own, ownKey, lanes, projects]);

  // Whether any plan lies in view, drawn or not, where someone asks.
  const asked = Boolean(streets.onPlansInView);
  const all = streets.plans;
  useEffect(() => {
    const surface = sink ? getSurface.current() : null;
    if (!surface || !active || !asked) return;
    const places = [...(open ? [open] : []), ...all].flatMap(({ line, sections, junctions }) => [
      ...planStretches(line, sections).map(({ line }) => groundOf(line).points),
      ...junctions.flatMap(({ at, after }) => (after ? [[worldOf(at)]] : [])),
    ]);
    const look = () => {
      const { zoom, box } = viewOn(surface);
      handlers.current.onPlansInView?.(zoom < streetZoom.from ? undefined : places.some((points) => meetsBox(points, box)));
    };
    look();
    surface.on("moveend", look);
    surface.on("resize", look);
    return () => {
      surface.off("moveend", look);
      surface.off("resize", look);
    };
  }, [sink, active, asked, open, all]);

  // Today's streets without what the plans take the place of, while they show.
  useEffect(() => {
    if (!sink || !lanes || plansKey === "[]") return;
    const id = Symbol("plans");
    streetWays.replace(id, plansRef.current.flatMap(layings));
    return () => streetWays.replace(id, null);
  }, [sink, lanes, plansKey]);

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

  // Where sections are cut, intersections lie, and one could be added.
  const marks = useMemo(() => ({ cuts: [...(open ? cutsOf(open) : []), ...(picked ? [pickedCut(picked)] : [])], spots: open ? spotsOf(open) : [], takeovers: open ? takeoversOf(open) : [] }), [open, picked]);
  const marksKey = JSON.stringify(marks);
  // Where it's edited they're dragged along the line, or freely where there's none.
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
    const { cuts, spots, takeovers } = JSON.parse(marksKey) as { cuts: StreetCut[]; spots: StreetSpot[]; takeovers: StreetTakeover[] };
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
    for (const spot of spots) keep(`${spot.mark.kind} ${spot.mark.id}`, spot, spotMark);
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
  return null;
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

/** An intersection of an open project's by its number, clear of what's drawn there; or a plus where one is offered. */
type StreetSpot = {
  at: Point;
  /** How far off its middle, in metres east and south. */
  off: XY;
  /** Its number; none where it's offered. */
  label?: string;
  current: boolean;
  mark: StreetMark;
  /** Placed by hand, not lying where OpenStreetMap has it: dragged, where the street's edited. */
  loose?: boolean;
};
const spotsOf = ({ projectId, junctions, junction: current, side, offers, offered, line }: OpenStreet): StreetSpot[] => [
  ...junctions.map(({ id, at, before, after, osm }, index): StreetSpot => {
    // In the block with most room, past the corner's sidewalk.
    const layout = side === "after" ? (after ?? before) : (before ?? after);
    const [x, y] = directionOf(widestGap(layout?.arms ?? []));
    const out = layout ? (layout.form === "roundabout" ? (layout.island ?? 8) + 14 : layout.form === "interchange" ? 34 : layout.radius + 12) : 0;
    return { at, off: [x * out, y * out], label: String(index + 1), current: index === current && !offLine(line, { at, before, after }), loose: !osm, mark: { projectId, kind: "junction", id } };
  }),
  ...offers.map(({ id, at }): StreetSpot => ({ at, off: [0, 0], current: id === offered, mark: { projectId, kind: "offer", id } })),
];

/** The zoom an offered one shows from: where a street's junctions stand clear of each other. */
const offersFrom = 14;
function spotMark(surface: MapSurface, spot: StreetSpot, slides?: Slides): StreetMarkDrawn<StreetSpot> {
  const root = document.createElement("div");
  root.className = "street-cut";
  root.setAttribute("aria-hidden", "true");
  const chip = document.createElement("span");
  const { mark } = spot;
  root.dataset.streetSpot = mark.kind;
  if (slides && spot.loose) slides([chip], mark, () => spot.at);
  pressable(chip, mark);
  root.append(chip);
  const marker = surface.marker(root);
  const dress = () => {
    const { at, label, current } = spot;
    root.dataset.current = current ? "true" : "false";
    chip.className = label
      ? `street-cut-chip absolute flex size-5 items-center justify-center rounded-md border border-border bg-surface text-2xs font-semibold hover:bg-surface-muted hover:text-ink ${current ? "text-ink" : "text-muted"}`
      : `street-cut-chip absolute flex size-7 items-center justify-center rounded-full border text-base leading-none font-medium shadow-control hover:border-accent hover:bg-accent hover:text-surface ${current ? "border-accent bg-accent text-surface" : "border-border bg-surface text-accent"}`;
    chip.className += ` ${pressableChip}${slides && spot.loose ? " street-hold" : ""}`;
    chip.textContent = label ?? "+";
    // An offer over the line's own points, which it lies on.
    root.style.zIndex = label ? "" : "2";
    marker.setAt(at);
  };
  dress();
  let drawnAt = Number.NaN;
  const draw = () => {
    const zoom = surface.zoom();
    if (zoom === drawnAt) return;
    drawnAt = zoom;
    const { at, off, label } = spot;
    root.hidden = zoom < (label ? streetZoom.whole : offersFrom);
    const perMetre = 2 ** zoom / metresPerWorld(at[0]);
    chip.style.transform = `translate(${(off[0] * perMetre).toFixed(1)}px, ${(off[1] * perMetre).toFixed(1)}px) translate(-50%, -50%)`;
  };
  draw();
  surface.on("move", draw);
  return {
    set(next) {
      Object.assign(spot, next);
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
