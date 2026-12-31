"use client";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import {
  AlertCircle,
  Check,
  Eraser,
  Magnet,
  Maximize2,
  Minimize2,
  Minus,
  Pentagon,
  Redo2,
  Route,
  Spline,
  SquareDashedMousePointer,
  SquareRoundCorner,
  Trash2,
  Undo2,
  WandSparkles,
  X,
} from "lucide-react";
import type { Point } from "../lib/data";
import {
  storeDrawSnap,
  storedDrawSnap,
  subscribeDrawSnap,
  type MapView,
} from "../lib/explore-state";
import { cornerAt, crossesItself, measured, planeAt, rounded, tidied, united } from "../lib/draw-geometry";
import type { SnapStatus } from "../lib/osm-snap-source";
import { selectedStretch, smoothStretch } from "../lib/smooth";
import { DrawWays, MapShapeChoice, plotAt, wayHint } from "./drawing-tools";
import type { DrawTool, FoundShapes, MapShape } from "./map-draw-tools";
import type { PointPick } from "./map-editor";
import { cx } from "../lib/cn";
import { button, iconFrame, iconHover, segmentedFrame, segmentedOption } from "../lib/ui";
import { useAuth } from "./auth-provider";
import { useOsmDrawing } from "./osm-review";
import { useEditedStreet } from "./use-streets";
import { useDrawingEdited } from "../lib/map-drawing/editing";
import { useDrawSurface } from "./draw-surface";
import { useDrawnView } from "./use-drawn-view";

const MapShell = dynamic(() => import("./map-shell"), { ssr: false });
/** What a map drawing is drawn with, for the few who do. */
const ElementFields = dynamic(() => import("./element-fields").then((code) => code.ElementFields), { ssr: false });
const ElementTools = dynamic(() => import("./element-bar").then((code) => code.ElementTools), { ssr: false });
const ElementSteps = dynamic(() => import("./element-bar").then((code) => code.ElementSteps), { ssr: false });
const ElementKinds = dynamic(() => import("./element-bar").then((code) => code.ElementKinds), { ssr: false });
const ElementHint = dynamic(() => import("./element-bar").then((code) => code.ElementHint), { ssr: false });

type Shape = "area" | "line";
/** The drawing as it was at a step, to go back to; its shape too, where that changed. */
type Step = { points: Point[]; picks: number[]; shape?: Shape };

/** The editors of what lies along the drawing: its street's sections, and its map drawing. */
const alongEditors = "[data-cross-section-input], [data-map-drawing-input]";

const segment = cx(segmentedOption, "text-xs");
/** Told by its icon alone where a phone is too narrow for the band with its name. */
const shapeName = "max-[389px]:sr-only";
const toolSize = "size-9 rounded-lg pointer-coarse:size-11";
const toolButton = cx(iconFrame, iconHover, toolSize);
const smallButton = (tone: string) =>
  button(tone, "min-h-8 rounded-lg px-3 text-xs pointer-coarse:min-h-10");

// What the snapping toggle says beside its name, as snapping stands.
const snapNotes: Record<SnapStatus, string> = {
  ready: "hold Alt for å tegne fritt",
  loading: "henter kartdata …",
  far: "zoom inn for å feste",
  error: "fikk ikke hentet kartdata",
};

/**
 * The map a project's outline is drawn on, with its tools around it rather
 * than over it: area or route, how it's drawn (point by point, or a tool
 * that makes a whole shape), tidying it, snapping to OpenStreetMap, undo, redo and
 * clear above; its points and its size below. Clearing asks first
 * and can be undone. Points clicked are picked (Shift adds those between,
 * Ctrl or ⌘ one more), and the tools turn to what can be done with them:
 * remove them (Delete or Backspace too; on touch, one point also has a button by it on the map), round their corners, or make the stretch between straight or smooth. It can take the whole screen for detailed drawing,
 * tools and all; Escape or "Ferdig" brings it back. On desktop, in the
 * explorer, the map is the explorer's own map area instead (see
 * `useDrawSurface`), and the tools stay in the sidebar.
 */
export default function DrawingMap({
  project,
  city,
  points,
  shape,
  onPointsChange,
  onShapeChange,
  view,
  error,
  field,
}: {
  /** The id of the project drawn, whose street shows under its line. */
  project: string;
  city: string;
  points: Point[];
  shape: Shape;
  onPointsChange: (points: Point[]) => void;
  onShapeChange: (shape: Shape) => void;
  /** Where to open, such as the spot the explorer's map was right-clicked. */
  view?: MapView;
  /** What's wrong with the drawing, said in the tools over the map. */
  error?: string;
  /** On the explorer's map, the field id its tools stand for (`data-field`). */
  field?: string;
}) {
  // Drawing edits can be undone one by one, moves and removals included.
  const [history, setHistory] = useState<Step[]>([]);
  // What's been undone, to do again.
  const [undone, setUndone] = useState<Step[]>([]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [way, setWay] = useState<DrawTool>("points");
  const tool = shape === "line" && way !== "freehand" ? "points" : way;
  // Taken from the map: the shapes where it was pressed, the drawing before
  // it, and the sort last chosen, which the next press takes too.
  const [taken, setTaken] = useState<{ at: Point; shapes: MapShape[]; chosen?: MapShape["kind"]; before: Point[] } | null>(null);
  const takes = useRef<MapShape["kind"] | null>(null);
  const asking = useRef<AbortController | null>(null);
  // What tidying would make of it, shown over it while its button is pointed at.
  const [proposing, setProposing] = useState(false);
  // Picked points, by index; the last one clicked anchors a Shift click.
  const [picks, setPicks] = useState<number[]>([]);
  const anchor = useRef<number | null>(null);
  // Whether they were pressed, or are the last ones drawn.
  const [pressed, setPressed] = useState(false);
  const [maximized, setMaximized] = useState(false);
  // Points snap to OpenStreetMap's lines and outlines, kept in this browser.
  const snap = useSyncExternalStore(subscribeDrawSnap, storedDrawSnap, () => true);
  const [snapStatus, setSnapStatus] = useState<SnapStatus>("loading");
  // Moderators: OpenStreetMap's new railways and roads under the drawing.
  const { canModerate } = useAuth();
  const osm = useOsmDrawing(canModerate);
  // A street's planned layout under its line, and where its sections are cut.
  const street = useEditedStreet(project);
  // While its map drawing's drawn on it the map's that one's, and so are its tools.
  const drawn = useDrawingEdited(project);
  const streets = useMemo(() => (drawn ? { ...street, edited: drawn } : street), [street, drawn]);
  // Desktop: drawn on the explorer's map area, beside the form.
  const surface = useDrawSurface();
  const { onReady, onPointerDownCapture } = useDrawnView(project, { enlarge: surface || maximized ? undefined : () => setMaximized(true) });
  // Its street is edited, not the drawing: that steps back till it's taken up again.
  const [quiet, setQuiet] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const keepClear = useRef<HTMLButtonElement>(null);
  const clearButton = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const maximizeButton = useRef<HTMLButtonElement>(null);
  const ids = useId();
  const minimum = shape === "area" ? 3 : 2;
  const enough = points.length >= minimum;
  const clearing = confirmClear && points.length > 0;
  const picked = picks.filter((index) => index < points.length);
  const closed = shape === "area" && points.length > 2;
  const stretch = selectedStretch(picked, points.length, closed);
  // One point picked draws on from it: any point of an area, a route's ends.
  const only = picked.length === 1 ? picked[0] : null;
  const drawFrom =
    only !== null && (shape === "area" || only === 0 || only === points.length - 1)
      ? only
      : null;

  const plane = useMemo(() => points.length > 0 && planeAt(points[Math.floor(points.length / 2)]), [points]);
  const flat = useMemo(() => (plane ? points.map(plane.to) : []), [plane, points]);
  const tidy = useMemo(() => {
    const made = tidied(flat, shape === "area");
    return !plane || made === flat ? null : made.map(plane.from);
  }, [plane, flat, shape]);
  const crossed = useMemo(() => closed && crossesItself(flat), [closed, flat]);
  const extent = useMemo(() => measured(points, shape === "area"), [points, shape]);

  useEffect(() => {
    if (clearing) keepClear.current?.focus();
  }, [clearing]);
  useEffect(() => () => asking.current?.abort(), []);

  // In the top layer, the map escapes the panel and the drawer around it.
  useLayoutEffect(() => {
    if (maximized && !dialog.current?.open) dialog.current?.showModal();
  }, [maximized]);
  function minimize() {
    setMaximized(false);
    // The form stays where it was: it may have been asked for from a field far down it.
    requestAnimationFrame(() => maximizeButton.current?.focus({ preventScroll: true }));
  }

  function change(next: Point[], pick: number[] = []) {
    asking.current?.abort();
    setHistory((past) => [...past.slice(-49), { points, picks: picked }]);
    setUndone([]);
    setTaken(null);
    setPressed(false);
    setQuiet(false);
    setPicks(pick);
    anchor.current = pick.at(-1) ?? null;
    onPointsChange(next);
  }
  // A railway or road from OpenStreetMap becomes the drawing, as a route;
  // undoing it brings back the shape drawn before, too.
  function adopt(id: string | null) {
    const path = osm.lines?.find(({ candidate }) => candidate.id === id)?.candidate.path;
    if (!path) return;
    setHistory((past) => [...past.slice(-49), { points, picks: picked, shape }]);
    setUndone([]);
    setPicks([]);
    anchor.current = null;
    onShapeChange("line");
    onPointsChange(path);
  }
  // Undoing a point while drawing goes on drawing from the one before.
  function undo() {
    const previous = history.at(-1);
    if (!previous) return;
    asking.current?.abort();
    setQuiet(false);
    setHistory(history.slice(0, -1));
    setUndone([...undone, { points, picks: picked, ...(previous.shape && { shape }) }]);
    setTaken(null);
    setPicks(previous.picks);
    anchor.current = previous.picks.at(-1) ?? null;
    if (previous.shape) onShapeChange(previous.shape);
    onPointsChange(previous.points);
  }
  function redo() {
    const next = undone.at(-1);
    if (!next) return;
    setQuiet(false);
    setUndone(undone.slice(0, -1));
    setHistory([...history, { points, picks: picked, ...(next.shape && { shape }) }]);
    setTaken(null);
    setPicks(next.picks);
    anchor.current = next.picks.at(-1) ?? null;
    if (next.shape) onShapeChange(next.shape);
    onPointsChange(next.points);
  }
  /** Another way to draw: what's picked is let go, and a shape from the map is settled. */
  function choose(next: DrawTool) {
    setWay(next);
    setQuiet(false);
    setPicks([]);
    setTaken(null);
    asking.current?.abort();
    anchor.current = null;
  }
  /** The drawing with a shape from the map: joined to it where they lie against each other, else in its place. */
  function withShape(before: readonly Point[], { points: ring }: MapShape) {
    if (before.length < 3) return ring;
    const on = planeAt(ring[0]);
    const both = united(before.map(on.to), ring.map(on.to), 0.6);
    return both ? both.map(on.from) : ring;
  }
  function take({ at, shapes }: FoundShapes) {
    const best = (list: readonly MapShape[]) => list.find(({ kind }) => kind === takes.current) ?? (takes.current === "plot" ? undefined : list[0]);
    const before = points;
    const first = best(shapes);
    if (first) change(withShape(before, first));
    setTaken({ at, shapes, chosen: first?.kind, before });
    // The property it's on, from Kartverket, a moment later.
    const asked = new AbortController();
    asking.current = asked;
    plotAt(at, asked.signal).then(
      (plot) => {
        if (asked.signal.aborted) return;
        const all = plot ? [...shapes.filter(({ kind }) => kind === "building"), plot, ...shapes.filter(({ kind }) => kind !== "building")] : shapes;
        const use = first ?? best(all) ?? all[0];
        // Another of them may have been chosen meanwhile.
        setTaken((now) => (now?.at === at ? { ...now, shapes: all, chosen: now.chosen ?? use?.kind } : now));
        if (!first && use) latest.current.settle(withShape(before, use));
      },
      () => {},
    );
  }
  /** Another of the shapes at the same spot, in place of the one taken: one step to undo. */
  function swap(shape_: MapShape) {
    if (!taken) return;
    takes.current = shape_.kind;
    const next = withShape(taken.before, shape_);
    if (taken.chosen) onPointsChange(next);
    else change(next);
    setTaken({ ...taken, chosen: shape_.kind });
  }
  function pick(index: number | null, how: PointPick) {
    setPressed(true);
    setQuiet(false);
    if (index === null) {
      setPicks([]);
      anchor.current = null;
      return;
    }
    const from = anchor.current;
    if (how === "range" && from !== null && from < points.length) {
      // Along the route; around an area, the shorter way.
      const count = points.length;
      const forward = (index - from + count) % count;
      const way = !closed
        ? Array.from({ length: Math.abs(index - from) + 1 }, (_, i) => Math.min(from, index) + i)
        : forward > count / 2
          ? Array.from({ length: count - forward + 1 }, (_, i) => (from - i + count) % count)
          : Array.from({ length: forward + 1 }, (_, i) => (from + i) % count);
      setPicks([...new Set([...picked, ...way])]);
      return;
    }
    anchor.current = index;
    if (how === "toggle")
      setPicks(picked.includes(index) ? picked.filter((i) => i !== index) : [...picked, index]);
    else setPicks([index]);
  }
  // One point removed picks the one before it, so drawing goes on there.
  function removePicked() {
    if (!picked.length) return;
    const next = points.filter((_, index) => !picked.includes(index));
    const before = only === null || !next.length ? [] : [Math.max(0, only - 1)];
    change(next, before);
  }
  function smooth() {
    if (!stretch) return;
    const result = smoothStretch(points, stretch.from, stretch.to, closed);
    if (result) change(result.points, [result.from, result.to]);
  }
  function straighten() {
    if (!stretch) return;
    const { from, to } = stretch;
    // Round a ring the stretch may run past its start.
    const goes = (i: number) => (from < to ? i > from && i < to : i > from || i < to);
    const next = points.filter((_, i) => !goes(i));
    change(next, [next.indexOf(points[from]), next.indexOf(points[to])]);
  }
  // Corners picked, each rounded by a third of what its sides leave room for.
  const corners = picked.filter((index) => cornerAt(flat, index, closed));
  function roundCorners() {
    if (!plane) return;
    let next = flat;
    // From the last, so the others keep their places.
    for (const index of [...corners].sort((a, b) => b - a)) next = rounded(next, index, (cornerAt(next, index, closed)?.most ?? 0) / 3, closed);
    change(next.map(plane.from));
  }
  function tidyUp() {
    if (tidy) change(tidy);
    setProposing(false);
  }
  // Delete or Backspace removes the picked points; Escape lets them go.
  const picking = picked.length > 0;
  // The tools turn to the picked points, unless it's one to draw on from.
  const pickTools = picking && drawFrom === null;
  // How points are picked, for a mouse; touch has the tools alone.
  const hintNow = () => {
    if (drawn) return <ElementHint edited={drawn} />;
    // The street along it is what's edited.
    if (quiet) return undefined;
    if (tool !== "points") return wayHint(tool)?.hint;
    if (!points.length) return undefined;
    if (drawFrom !== null) return "Esc: stopp · Shift: steg på 15° · Alt: tegn fritt";
    if (picking) return "Shift: velg punktene mellom · Ctrl: velg flere · Dra: flytt dem sammen";
    return shape === "area" ? "Klikk et punkt for å tegne videre" : "Klikk et endepunkt for å tegne videre";
  };
  const hint = hintNow();
  // Read by what answers later: a key, the property looked up.
  const latest = useRef({ settle: change });
  const keys = useRef({ removePicked, pick, choose, quiet });
  useEffect(() => {
    keys.current = { removePicked, pick, choose, quiet };
    latest.current = {
      settle: (next) => {
        setHistory((past) => [...past.slice(-49), { points, picks: picked }]);
        setUndone([]);
        onPointsChange(next);
      },
    };
  });
  // The field last touched says which of them is edited; the map and its tools say so themselves.
  useEffect(() => {
    const touched = ({ target }: Event) => {
      if (!(target instanceof Element) || frame.current?.contains(target)) return;
      if (target.closest(alongEditors)) {
        if (keys.current.quiet) return;
        keys.current.choose("points");
        setQuiet(true);
      } else if (target.closest("[data-field]")) setQuiet(false);
    };
    document.addEventListener("pointerdown", touched, true);
    document.addEventListener("focusin", touched, true);
    return () => {
      document.removeEventListener("pointerdown", touched, true);
      document.removeEventListener("focusin", touched, true);
    };
  }, []);
  useEffect(() => {
    if (tool === "points") return;
    // Escape puts the tool down, before the panel or the map's dialog takes it.
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      keys.current.choose("points");
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [tool]);
  useEffect(() => {
    if (!picking) return;
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.defaultPrevented || target?.closest("input, textarea, select, [contenteditable]"))
        return;
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        keys.current.removePicked();
      } else if (event.key === "Escape") {
        // Before the maximized map's dialog or the panel take it.
        event.preventDefault();
        event.stopImmediatePropagation();
        keys.current.pick(null, "one");
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [picking]);
  function cancelClear() {
    setConfirmClear(false);
    // The trigger is back once the confirmation is gone.
    requestAnimationFrame(() => clearButton.current?.focus());
  }

  const map = (
    <MapShell
      onReady={onReady}
      city={city}
      initialView={view}
      draw
      points={points}
      geometryType={shape}
      onPointsChange={change}
      pickedPoints={picked}
      roundable={pressed}
      onPointPick={pick}
      extendFrom={drawFrom}
      snap={snap}
      onSnapStatus={setSnapStatus}
      drawTool={tool}
      onDrawDone={() => choose("points")}
      onMapShapes={take}
      proposed={proposing ? tidy : null}
      osm={osm.lines && { lines: osm.lines, selectedId: null, onSelect: adopt }}
      overlays={osm.overlays}
      streets={streets}
      quiet={drawn ? "away" : quiet && points.length > 1}
    />
  );
  const onKeyDown = (event: React.KeyboardEvent) => {
    // Its map drawing has steps of its own (`useUndo`).
    if (drawn) return;
    const target = event.target as HTMLElement;
    if (
      (event.metaKey || event.ctrlKey) &&
      event.key.toLowerCase() === "z" &&
      !target.closest("input, textarea")
    ) {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    }
  };
  const clearTool = (
    <button
      ref={clearButton}
      type="button"
      className={cx(iconFrame, "hover:bg-danger-soft hover:text-danger", toolSize)}
      disabled={!points.length}
      onClick={() => setConfirmClear(true)}
      aria-label="Fjern alle punkter"
      data-tooltip="Fjern alle punkter"
    >
      <Trash2 size={18} aria-hidden="true" />
    </button>
  );
  const tidyTool = (
    <button
      type="button"
      className={cx(iconFrame, iconHover, "h-9 gap-1.5 rounded-lg px-2.5 text-xs whitespace-nowrap pointer-coarse:h-11")}
      disabled={!tidy}
      onClick={tidyUp}
      // Pointed at, it shows what it would make.
      onPointerEnter={(event) => event.pointerType === "mouse" && setProposing(true)}
      onPointerLeave={() => setProposing(false)}
      data-tooltip="Rette hjørner, jevne svinger og ingen løse punkter"
      data-draw-tidy=""
    >
      <WandSparkles size={16} aria-hidden="true" />
      Rydd opp
    </button>
  );
  const shapeChoice = tool === "map" && taken?.chosen && taken.shapes.length > 1 && (
    <MapShapeChoice shapes={taken.shapes} chosen={taken.chosen} onChoose={swap} />
  );
  // What can be done with the points picked: beside how many they are, or on
  // the small map in place of the ways to draw.
  const pickActions = (
    <>
      {picked.length < points.length && (
        <button
          type="button"
          className={toolButton}
          onClick={() => setPicks(points.map((_, i) => i))}
          aria-label="Velg alle punkter"
          data-tooltip="Velg alle, og dra ett for å flytte tegningen"
        >
          <SquareDashedMousePointer size={18} aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        className={toolButton}
        disabled={!corners.length}
        onClick={roundCorners}
        aria-label="Rund av"
        data-tooltip={corners.length > 1 ? "Rund av hjørnene" : "Rund av hjørnet, eller dra håndtaket ved det"}
      >
        <SquareRoundCorner size={18} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={toolButton}
        disabled={!stretch}
        onClick={straighten}
        aria-label="Rett ut"
        data-tooltip={stretch ? "Rett linje mellom valgte punkter" : "Velg to punkter for å rette ut"}
      >
        <Minus size={18} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={toolButton}
        disabled={!stretch}
        onClick={smooth}
        aria-label="Glatt ut"
        data-tooltip={
          stretch ? "Glatt ut mellom valgte punkter" : "Velg to punkter for å glatte ut"
        }
      >
        <Spline size={18} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={cx(iconFrame, "hover:bg-danger-soft hover:text-danger", toolSize)}
        onClick={removePicked}
        aria-label="Fjern valgte punkter"
        data-tooltip="Fjern valgte punkter · Delete"
      >
        <Trash2 size={18} aria-hidden="true" />
      </button>
    </>
  );
  /** The way to the whole screen, from the small map in the form. */
  const larger = (
    <button
      ref={maximizeButton}
      type="button"
      className={toolButton}
      onClick={() => setMaximized(true)}
      aria-label="Forstørr kartet"
      data-tooltip="Forstørr kartet"
    >
      <Maximize2 size={18} aria-hidden="true" />
    </button>
  );
  // The tools: in the form above a small map, or floating over the
  // explorer's map area on desktop.
  const toolsInner = drawn ? (
    <>
      {surface && (
        <>
          <ElementTools edited={drawn} />
          <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true" />
        </>
      )}
      <ElementSteps edited={drawn} named={!surface} larger={!surface && !maximized && larger} onDone={maximized ? minimize : undefined} />
    </>
  ) : (
    <>
      {clearing ? (
        <div
          className="flex w-full items-center gap-1.5 motion-safe:animate-preview-in"
          role="group"
          aria-labelledby={`${ids}-clear`}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            cancelClear();
          }}
        >
          <p
            id={`${ids}-clear`}
            className={cx("mr-auto text-xs font-medium text-ink", surface && "pl-2")}
          >
            Fjerne alle {points.length} punkter?
          </p>
          <button
            type="button"
            className={smallButton(
              "border border-danger/30 text-danger hover:bg-danger-soft",
            )}
            onClick={() => {
              change([]);
              setConfirmClear(false);
            }}
          >
            Fjern
          </button>
          {/* Last, where the trigger was, so a double click lands here. */}
          <button
            ref={keepClear}
            type="button"
            className={smallButton(
              "border border-border-strong text-ink hover:bg-surface-muted",
            )}
            onClick={cancelClear}
          >
            Behold
          </button>
        </div>
      ) : (
        <>
          {pickTools ? (
            <div
              className="flex items-center gap-0.5 motion-safe:animate-preview-in"
              role="group"
              aria-label="Valgte punkter"
              data-draw-picked=""
            >
              <button
                type="button"
                className={toolButton}
                onClick={() => pick(null, "one")}
                aria-label="Fjern markering"
                data-tooltip="Fjern markering · Esc"
              >
                <X size={18} aria-hidden="true" />
              </button>
              <span className="px-1 text-xs font-medium whitespace-nowrap text-ink">
                {picked.length} valgt
              </span>
              {surface && (
                <>
                  <span className="mx-1 h-5 w-px bg-border" aria-hidden="true" />
                  {pickActions}
                </>
              )}
            </div>
          ) : (
          <div
            className={segmentedFrame}
            role="group"
            aria-label="Form"
          >
            <button
              type="button"
              className={segment}
              aria-pressed={shape === "area"}
              onClick={() => onShapeChange("area")}
            >
              <Pentagon size={16} aria-hidden="true" /> <span className={cx(shapeName, maximized && shape !== "area" && "max-md:sr-only")}>Område</span>
            </button>
            <button
              type="button"
              className={segment}
              aria-pressed={shape === "line"}
              onClick={() => onShapeChange("line")}
            >
              <Route size={16} aria-hidden="true" /> <span className={cx(shapeName, maximized && shape !== "line" && "max-md:sr-only")}>Trasé</span>
            </button>
          </div>
          )}
          {surface && !pickTools && (
            <>
              <DrawWays tool={tool} area={shape === "area"} named onTool={choose} />
              {tidyTool}
            </>
          )}
          <div className="ml-auto flex items-center gap-0.5">
            <button
              type="button"
              className={cx(
                toolButton,
                "aria-pressed:bg-ink/[0.06] aria-pressed:data-[idle]:text-muted",
              )}
              aria-pressed={snap}
              data-idle={
                snap && (snapStatus === "far" || snapStatus === "error")
                  ? ""
                  : undefined
              }
              onClick={() => storeDrawSnap(!snap)}
              aria-label="Fest til kartet"
              data-tooltip={
                snap ? `Fest til kartet · ${snapNotes[snapStatus]}` : "Fest til kartet"
              }
            >
              <Magnet
                size={18}
                aria-hidden="true"
                className={cx(
                  snap && snapStatus === "loading" && "motion-safe:animate-pulse",
                )}
              />
            </button>
            <span className="mx-1 h-5 w-px bg-border pointer-coarse:mx-0 pointer-coarse:bg-transparent" aria-hidden="true" />
            {drawFrom !== null && (
              <button
                type="button"
                className={cx(iconFrame, "hover:bg-danger-soft hover:text-danger", toolSize)}
                onClick={removePicked}
                aria-label="Fjern valgt punkt"
                data-tooltip="Fjern valgt punkt · Delete"
              >
                <Eraser size={18} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className={toolButton}
              disabled={!history.length}
              onClick={undo}
              aria-label="Angre"
              data-tooltip="Angre"
            >
              <Undo2 size={18} aria-hidden="true" />
            </button>
            {undone.length > 0 && (
              <button type="button" className={toolButton} onClick={redo} aria-label="Gjør om" data-tooltip="Gjør om">
                <Redo2 size={18} aria-hidden="true" />
              </button>
            )}
            {/* Over the map, clearing stands apart from the band. Points
                picked, the band is theirs: one trash, and it fits a phone. */}
            {!surface && !picking && (
              <>
                <span className="mx-1 h-5 w-px bg-border pointer-coarse:mx-0 pointer-coarse:bg-transparent" aria-hidden="true" />
                {clearTool}
                <span className="mx-1 h-5 w-px bg-border pointer-coarse:mx-0 pointer-coarse:bg-transparent" aria-hidden="true" />
              </>
            )}
            {surface ? null : maximized ? (
              <button
                type="button"
                className={smallButton(
                  "ml-1 border border-border-strong bg-surface text-ink hover:bg-surface-muted",
                )}
                onClick={minimize}
              >
                <Minimize2 size={14} aria-hidden="true" className="max-md:hidden" />
                Ferdig
              </button>
            ) : (
              larger
            )}
          </div>
        </>
      )}
    </>
  );
  const wrong = Boolean(error) && !enough;
  /** What the map drawing's field and its steps back know the map by while it's theirs. */
  const drawnScope = drawn ? { "data-element-map": "", ...drawn.undo.scope } : {};
  // Desktop: on the explorer's map area, the tools, what's drawn and the
  // drawn hover over it, and the form beside it has no part for it.
  if (surface)
    return createPortal(
      <div
        ref={frame}
        className="absolute inset-0 z-[700] bg-surface"
        data-draw-surface-map=""
        {...drawnScope}
        onKeyDown={onKeyDown}
        onPointerDownCapture={onPointerDownCapture}
      >
        {map}
        {shapeChoice && <div className="absolute bottom-12 left-1/2 z-[800] -translate-x-1/2">{shapeChoice}</div>}
        {hint && (
          <p
            className="pointer-events-none absolute bottom-3 left-1/2 z-[800] -translate-x-1/2 rounded-lg bg-surface/90 px-2.5 py-1 text-xs whitespace-nowrap text-muted shadow-sm pointer-coarse:hidden"
            data-draw-hint=""
          >
            {hint}
          </p>
        )}
        {/* The tools hover over the map's top, out of the way; clearing
            everything is a button of its own beside them. */}
        <div
          className="pointer-events-none absolute inset-x-0 top-3 z-[800] flex flex-col items-center gap-2 px-3"
          data-field={field}
          data-invalid={wrong || undefined}
        >
          <div className="flex max-w-full justify-center gap-2">
            <div
              className="pointer-events-auto flex min-h-11 max-w-full items-center gap-1 rounded-xl border border-border bg-surface py-1 pr-1 pl-1 shadow-popover"
              role="toolbar"
              aria-label="Tegneverktøy"
              data-draw-tools=""
            >
              {toolsInner}
              {!clearing && !drawn && (
                <>
                  <span className="mx-1 h-5 w-px bg-border" aria-hidden="true" />
                  <span
                    className="flex items-center gap-1 pr-2 text-xs whitespace-nowrap text-muted data-[valid=true]:text-accent-strong data-[wrong=true]:font-medium data-[wrong=true]:text-danger"
                    data-valid={enough && !crossed}
                    data-wrong={wrong || crossed}
                    role="status"
                    aria-live="polite"
                  >
                    {wrong || crossed ? (
                      <AlertCircle size={14} aria-hidden="true" />
                    ) : (
                      enough && <Check size={14} aria-hidden="true" />
                    )}
                    {points.length === 0
                      ? "Tegn i kartet"
                      : crossed
                        ? "Omrisset krysser seg selv"
                        : [`${points.length} ${points.length === 1 ? "punkt" : "punkter"}`, extent].filter(Boolean).join(" · ")}
                    {wrong && points.length > 0 && ` · minst ${minimum}`}
                  </span>
                </>
              )}
            </div>
            {!clearing && !drawn && (
              <div
                className="pointer-events-auto flex min-h-11 items-center rounded-xl border border-border bg-surface p-1 shadow-popover"
                data-draw-clear=""
              >
                {clearTool}
              </div>
            )}
          </div>
          {drawn?.tool && drawn.tool !== "ramp" && (
            <div className="pointer-events-auto max-w-full min-w-0 rounded-xl border border-border bg-surface p-1 shadow-popover">
              <ElementKinds edited={drawn} />
            </div>
          )}
        </div>
      </div>,
      surface,
    );

  const content = (
    <>
      <div className="flex min-h-10 items-center gap-2" data-draw-tools="">
        {toolsInner}
      </div>
      {drawn && (
        <div className="space-y-1" data-draw-ways="">
          <ElementTools edited={drawn} spread />
          <ElementKinds edited={drawn} />
        </div>
      )}
      {!clearing && !drawn && (
        <div className="flex items-center justify-between gap-2" data-draw-ways="">
          {pickTools ? (
            <div className="flex items-center gap-0.5" role="group" aria-label="Med valgte punkter">
              {pickActions}
            </div>
          ) : (
            <DrawWays tool={tool} area={shape === "area"} onTool={choose} />
          )}
          {tidyTool}
        </div>
      )}
      <div
        className={cx(
          "relative isolate overflow-hidden rounded-xl border border-border",
          maximized ? "min-h-0 flex-1" : "h-80 max-md:h-72",
        )}
        data-base-ui-swipe-ignore
        onPointerDownCapture={onPointerDownCapture}
      >
        {map}
        {shapeChoice && <div className="absolute bottom-2 left-1/2 z-[800] -translate-x-1/2">{shapeChoice}</div>}
      </div>
      {maximized && drawn && !drawn.tool && (drawn.picked.ids.length > 0 || drawn.street) && <ElementFields edited={drawn} strips={false} />}
      {drawn ? (
        <p className="flex min-h-8 items-center text-xs text-muted" role="status">
          <ElementHint edited={drawn} />
        </p>
      ) : (
        <div className="flex min-h-8 items-center gap-3 text-xs text-muted">
          <span
            className="mr-auto flex items-center gap-1.5 data-[valid=true]:text-accent-strong data-[wrong=true]:font-medium data-[wrong=true]:text-danger"
            data-valid={enough && !crossed && tool === "points"}
            data-wrong={crossed}
            role="status"
            aria-live="polite"
          >
            {crossed ? <AlertCircle size={14} aria-hidden="true" /> : enough && tool === "points" && <Check size={14} aria-hidden="true" />}
            {crossed ? (
              "Omrisset krysser seg selv"
            ) : tool !== "points" ? (
              <span className="hidden pointer-coarse:inline">{wayHint(tool)?.touch}</span>
            ) : points.length === 0 ? (
              <>
                <span className="pointer-coarse:hidden">Klikk i kartet for å sette punkter</span>
                <span className="hidden pointer-coarse:inline">Trykk i kartet for å sette punkter</span>
              </>
            ) : (
              <>
                {points.length} {points.length === 1 ? "punkt" : "punkter"}
                {enough ? extent && ` · ${extent}` : ` · minst ${minimum}`}
              </>
            )}
          </span>
          {hint && (
            <span className="truncate pointer-coarse:hidden" data-draw-hint="">
              {hint}
            </span>
          )}
        </div>
      )}
    </>
  );

  if (!maximized)
    return (
      <div ref={frame} className="flex flex-col gap-2" onKeyDown={onKeyDown} {...drawnScope}>
        {content}
      </div>
    );
  return (
    <div ref={frame} className="flex flex-col gap-2" {...drawnScope}>
      {/* Holds the map's place in the form while it's over everything. */}
      <div className="flex h-80 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border-strong text-ui text-muted max-md:h-72">
        Kartet er forstørret
      </div>
      <dialog
        ref={dialog}
        aria-label="Tegn på kartet"
        className={cx(
          "fixed inset-0 m-0 h-dvh max-h-none w-dvw max-w-none border-0 bg-surface text-ink",
          "open:flex open:flex-col open:gap-2",
          "px-[max(12px,env(safe-area-inset-left))] pt-[max(8px,env(safe-area-inset-top))] pb-[max(8px,env(safe-area-inset-bottom))]",
          "backdrop:bg-scrim/33",
        )}
        data-base-ui-swipe-ignore
        data-drawing-map-maximized=""
        onCancel={(event) => {
          event.preventDefault();
          minimize();
        }}
        onKeyDown={onKeyDown}
      >
        {content}
      </dialog>
    </div>
  );
}