/**
 * What either engine's component keeps over its map as its props change:
 * the projects' layer (map-project-layer.ts), and a drawing map's editor
 * (map-editor.ts).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { afterPaint } from "../lib/after-paint";
import type { ListProject, Point } from "../lib/data";
import type { ProjectMarks } from "./base-style";
import type { EngineProps } from "./map-api";
import type { DrawingEditor, SnapKit } from "./map-editor";
import { placeView } from "./map-opening";
import { createProjectLayer, type ProjectLayer, type ProjectSink } from "./map-project-layer";
import type { MapSurface } from "./map-surface";
import type { LaidOut } from "./street-view-layer";
import type { XY } from "./map-view";

const noProjects: ListProject[] = [];
const noPoints: Point[] = [];
const noIndices: readonly number[] = [];

/** A value as last rendered, for what's asked later. */
export function useLatest<T>(value: T) {
  const latest = useRef(value);
  useLayoutEffect(() => {
    latest.current = value;
  });
  return latest;
}

/** What an engine draws the projects with, and what it does as their dots and groups are placed. */
type Drawing = { sink: ProjectSink; onMarks: (marks: ProjectMarks) => void; gone?: () => void };

/** The projects over a map, while there's a `surface` for them; and a project brought out as its card is hovered. */
export function useProjectLayer(
  surface: MapSurface | null,
  { projects = noProjects, selectedId = null, selectedGroup, onSelect }: EngineProps,
  make: () => Drawing,
) {
  const layer = useRef<ProjectLayer | null>(null);
  const highlighted = useRef<string | null>(null);
  // Those whose street is laid out on the map, their lines not drawn.
  const laidOut = useRef<LaidOut>(new Map());
  // Those the map's own network is the line of.
  const absorbed = useRef<ReadonlySet<string>>(new Set());
  const group = selectedGroup?.join(" ") ?? "";
  const latest = useLatest({ projects, selectedId, group, onSelect, make });
  useEffect(() => {
    if (!surface) return;
    const { projects, selectedId, group, make } = latest.current;
    const { sink, onMarks, gone } = make();
    const made = createProjectLayer(surface, sink, {
      selected: selectedId,
      group: idsOf(group),
      highlighted: highlighted.current,
      laidOut: laidOut.current,
      absorbed: absorbed.current,
      onSelect: (id) => latest.current.onSelect?.(id),
      onMarks,
    });
    layer.current = made;
    made.setProjects(projects);
    return () => {
      layer.current = null;
      gone?.();
      made.destroy();
    };
  }, [surface, latest]);
  useEffect(() => layer.current?.setProjects(projects), [projects]);
  // A press opens the sheet or the panel first, and the map follows: it
  // groups its projects afresh, which held up the first frame of that.
  // Before the explorer moves the map there, asked for after the same frame.
  useEffect(() => afterPaint(() => layer.current?.select(selectedId, idsOf(group))), [selectedId, group]);
  const highlight = useCallback((id: string | null) => {
    highlighted.current = id;
    layer.current?.highlight(id);
  }, []);
  const layOut = useCallback((ids: LaidOut) => {
    laidOut.current = ids;
    layer.current?.layOut(ids);
  }, []);
  const absorb = useCallback((ids: ReadonlySet<string>) => {
    absorbed.current = ids;
    layer.current?.absorb(ids);
  }, []);
  return { layer, highlight, layOut, absorb };
}
const idsOf = (group: string) => new Set(group ? group.split(" ") : []);

/**
 * A drawing map's editor, while there's a `surface` for it and its code is
 * in, made afresh for every change to the drawing and with each tool; and
 * the lines it snaps to, loaded for the view as the map moves.
 */
export function useDrawingEditor(
  surface: MapSurface | null,
  code: typeof import("./map-editor") | null,
  props: EngineProps,
  /** The OpenStreetMap candidate under a point of the map, if any. */
  osmAt: (at: XY) => string | null,
) {
  const { points = noPoints, geometryType = "area", extendFrom = null, snap = false, pickedPoints = noIndices, drawTool = "points", proposed = null, quiet = false, city } = props;
  const area = geometryType === "area";
  // The tools know the map's shapes and streets whether points snap or not.
  const tooled = drawTool !== "points";
  const reads = snap || tooled;
  const editor = useRef<DrawingEditor | null>(null);
  const latest = useLatest({ ...props, points, pickedPoints, osmAt });
  // A place named after the map opened, with nothing drawn yet, moves it
  // there; drawn, the map stays on the shape.
  const openedCity = useRef(city);
  useEffect(() => {
    if (!surface || city === openedCity.current) return;
    openedCity.current = city;
    if (latest.current.points.length) return;
    const { center, zoom } = placeView(surface.view(), city);
    surface.jumpTo(center, zoom);
  }, [surface, city, latest]);
  // Until its code is in, the drawing goes unsnapped, as while lines load.
  const [snapKit, setSnapKit] = useState<SnapKit | null>(null);
  useEffect(() => {
    if (!code || !reads || snapKit) return;
    let gone = false;
    latest.current.onSnapStatus?.("loading");
    code.loadSnapKit().then(
      (kit) => {
        if (!gone) setSnapKit(kit);
      },
      () => {
        if (!gone) latest.current.onSnapStatus?.("error");
      },
    );
    return () => {
      gone = true;
    };
  }, [code, reads, snapKit, latest]);
  useEffect(() => {
    if (!surface || !code || !reads || !snapKit) return;
    return code.followSnapLines(surface, snapKit, area, (status) => latest.current.onSnapStatus?.(status));
  }, [surface, code, reads, snapKit, area, latest]);
  // A tool is made again once the map's lines are in; a point's handle held
  // then isn't let go for them.
  const toolKit = tooled ? snapKit : null;
  useEffect(() => {
    if (!surface || !code) return;
    const made = code.drawingEditor(surface, {
      tool: drawTool,
      points,
      area,
      extendFrom,
      snap,
      commit: (next, picked) => latest.current.onPointsChange?.(next, picked),
      pick: (index, how) => latest.current.onPointPick?.(index, how),
      picked: () => latest.current.pickedPoints,
      roundable: () => latest.current.roundable ?? false,
      done: () => latest.current.onDrawDone?.(),
      found: (found) => latest.current.onMapShapes?.(found),
      osmAt: (at) => latest.current.osmAt(at),
      onOsmSelect: (id) => latest.current.osm?.onSelect(id),
    });
    made.pick(latest.current.pickedPoints);
    made.quiet(latest.current.quiet ?? false);
    editor.current = made;
    return () => {
      editor.current = null;
      made.destroy();
    };
  }, [surface, code, points, area, extendFrom, snap, drawTool, toolKit, latest]);
  // Picked points stand out; their handles stay as they are.
  useEffect(() => editor.current?.pick(pickedPoints), [pickedPoints]);
  useEffect(() => editor.current?.propose(proposed), [surface, code, points, proposed]);
  useEffect(() => editor.current?.quiet(quiet), [surface, code, quiet]);
  return editor;
}
