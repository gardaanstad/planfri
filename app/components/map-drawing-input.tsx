/**
 * The editor's "Karttegning": what's drawn of a project on the map itself
 * (lib/map-drawing/model.ts). It's started from what OpenStreetMap has under
 * construction or proposed along the project's line, from the project's
 * sections, or from nothing, and drawn on the map (element-tools.ts), whose
 * presses are the drawing's while this was the last of the form used. What's
 * picked there has its fields here, and the views of it the project's page
 * shows are named here.
 */
import { type ReactNode, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Map as MapIcon, MousePointer2, PenLine, Plus, Trash2, X } from "lucide-react";
import type { Point, Project } from "../lib/data";
import { cx } from "../lib/cn";
import { reducedMotion } from "../lib/media";
import { formatDay, osloDay } from "../lib/consultations";
import { type AreaShape, type DrawingEdited, type DrawingTool, type Picked, type ToolKinds, setDrawingEdited } from "../lib/map-drawing/editing";
import { added, copied, elementsIn, found, movedBy, overfull, patched, pointsOf, removed, withoutPoint } from "../lib/map-drawing/elements";
import { placeForCut, sectionOf } from "../lib/map-drawing/section-cut";
import { type DrawnRoad, type GoneStreet, type MapDrawing, drawingSummary, hasElements, isRing, mostGone, placesIn, roadLength, withSections } from "../lib/map-drawing/model";
import { drawingFrom } from "../lib/map-drawing/from-sections";
import { type Beside, type Coming, comingRoads } from "../lib/map-drawing/from-osm";
import { mostSections } from "../lib/section-places";
import { hasLayout, sectionId, sectionLetter } from "../lib/street";
import { isRoad } from "../lib/street-levels";
import { groundLine, lengthOf, nearest, placeAt, pointOf, worldOf } from "../lib/street-line";
import type { StreetWay } from "../lib/street-tiles";
import { pressMark, setOpenStreet } from "../lib/street-view";
import { addChip, edgeTool, quietAction, smallToolDanger, startGrid } from "../lib/ui";
import { useDrawSurface } from "./draw-surface";
import { DrawingViews } from "./drawing-views";
import { elementHint } from "./element-bar";
import { ElementFields } from "./element-fields";
import { LinePicture, StampPicture, SurfacePicture } from "./element-pictures";
import { StartCard } from "./start-card";
import { SourceField, UndoTool, alongLine, useStreetLine } from "./street-fields";
import { ShowTool } from "./street-tools";
import { useDrawnPart } from "./use-drawn-view";
import { useLetGo } from "./use-let-go";
import { readCut, readDrawn } from "./section-read";
import { useTrace } from "./trace-store";
import { useUndo } from "./use-undo";

const blank: MapDrawing = { roads: [] };
const noneGone: GoneStreet[] = [];
const noSections: NonNullable<Project["crossSections"]> = [];
const nothing: Picked = { ids: [] };
/** All of it, as a part of the street the map is brought to. */
const whole = "drawing";
/** Half way along a road. */
function halfWay({ line }: DrawnRoad): Point {
  const run = groundLine(line);
  return pointOf(placeAt(run, lengthOf(run) / 2).at);
}
/** How far past the project's line its roads are looked for, in degrees: some 300 m. */
const past = 0.003;
/** What the tools drew last, on whichever project. */
const lastKinds = new Map<string, ToolKinds[keyof ToolKinds]>();

export default function MapDrawingInput({ draft, change }: { draft: Project; change: (patch: (draft: Project) => Partial<Project>) => void }) {
  const sections = draft.crossSections ?? noSections;
  // Those of its roads that follow a section, as that one is now.
  const drawing = useMemo(() => draft.mapDrawing && withSections(draft.mapDrawing, sections), [draft.mapDrawing, sections]);
  const drawn = drawing ?? blank;
  const gone = drawn.gone ?? noneGone;
  const any = hasElements(drawn);
  const line = useStreetLine(draft);
  const [picked, setPicked] = useState<Picked>(nothing);
  const [street, setStreet] = useState<GoneStreet>();
  const [tool, setTool] = useState<DrawingTool>();
  const [kinds, setKinds] = useState<ToolKinds>(() => ({ area: "paving", line: "trees", thing: "tree", stamp: "roundabout", ...(Object.fromEntries(lastKinds) as Partial<ToolKinds>), road: isRoad(draft) ? "main" : "street" }));
  const [areaShape, setAreaShape] = useState<AreaShape>("points");
  const [said, setSaid] = useState<string>();
  // The map's presses are the drawing's: since this was used, till another of the form's fields is.
  const [on, setOn] = useState(false);
  const [live, setLive] = useState<MapDrawing>();
  // `left`: what OpenStreetMap has there that runs along other projects, till it's taken in or read anew.
  const [reading, setReading] = useState<{ busy: boolean; failed?: string; left?: Coming["left"] }>({ busy: false });
  const root = useRef<HTMLDivElement>(null);
  const onMap = Boolean(useDrawSurface());
  // The hint tells how what's laid under it lies.
  useTrace(draft.id);

  const undo = useUndo(draft.mapDrawing, (made) => {
    setSaid(undefined);
    change(() => ({ mapDrawing: made }));
  });
  const set = (next: MapDrawing | undefined, kind?: string) => {
    undo.remember(kind);
    change(() => ({ mapDrawing: next }));
  };
  // Some of it may be gone, undone.
  const ids = picked.ids.filter((id) => found(drawn, id));
  const one = ids.length === 1 ? found(drawn, ids[0]) : undefined;
  const point = one && picked.point !== undefined && picked.point < pointsOf(one).length ? picked.point : undefined;

  // The map shows it as planned as it's edited, and as a hand holds it.
  const shown = live ?? drawing;
  useEffect(() => {
    const drawing = shown && (hasElements(shown) || shown.gone?.length) ? shown : undefined;
    setOpenStreet(draft.id, { title: draft.title, status: drawing && draft.status, line, drawing });
  }, [draft.id, draft.title, draft.status, line, shown]);
  useEffect(() => () => setOpenStreet(draft.id, { drawing: undefined, status: undefined }), [draft.id]);
  const everywhere = useMemo(() => (line.length ? line : any ? placesIn(drawn) : draft.geometry), [line, any, drawn, draft.geometry]);
  // All of it, drawn or not yet: an outline begun anew beside the form is nothing to come to.
  const map = useDrawnPart(draft.id, one ? { id: one.one.id, places: pointsOf(one) } : { id: whole, places: everywhere });

  const someone = Boolean(ids.length || street);
  const choose = (next: Picked = nothing) => {
    setPicked(next);
    setStreet(undefined);
    setSaid(undefined);
  };
  const setGone = (next: GoneStreet[]) => set({ ...drawn, gone: next.length ? next : undefined });
  const takeAway = (street: GoneStreet) => {
    setGone([...gone, street]);
    setStreet(undefined);
  };
  const done = () => {
    setTool(undefined);
    choose();
    setOn(false);
  };
  const partOf = ({ ids }: Picked) => (ids.length === 1 ? ids[0] : whole);
  // The road picked cut across, at its point picked or half way, where it runs along the project's line.
  const [cutOf, setCutOf] = useState<{ road: string; section: string }>();
  const cutting = one?.list === "roads" ? one.one : undefined;
  const cutPlace = cutting && placeForCut(line, cutting, cutting.line[point ?? -1] ?? halfWay(cutting));
  const made = cutting && cutOf?.road === cutting.id ? sections.findIndex(({ id }) => id === cutOf.section) : -1;
  const [cuts, setCuts] = useState(false);
  async function cutAt(road: string, { along }: NonNullable<typeof cutPlace>) {
    setCuts(true);
    const { at, bearing } = alongLine(line, along / lengthOf(groundLine(line)));
    const [planned, today] = await Promise.all([readDrawn(latest.current.drawing, road, { at, bearing, title: draft.title }), readCut(at, bearing).catch(() => undefined)]).finally(() => setCuts(false));
    if (!planned) return;
    const section = sectionOf(planned, { id: sectionId(), at, bearing });
    // One road's own strips: from here on it follows the section.
    if (planned.alone) undo.remember();
    change(({ crossSections = [], mapDrawing }) => ({
      crossSections: [...crossSections, { ...today, ...section }],
      ...(planned.alone && mapDrawing && { mapDrawing: patched(mapDrawing, road, { section: section.id }) }),
    }));
    setCutOf({ road, section: section.id });
  }
  /** The form comes to a section. */
  const showSection = (id: string) => {
    pressMark({ projectId: draft.id, kind: "section", id });
    document.querySelector("[data-cross-section-input]")?.closest("[data-field]")?.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
  };

  const edited: DrawingEdited = {
    projectId: draft.id,
    drawing: drawn,
    line,
    sections,
    picked: { ids, point },
    tool,
    kinds,
    areaShape,
    shapeArea: setAreaShape,
    said,
    pick(next = nothing, seen) {
      if (seen || next.ids.length !== 1) map.pressed(partOf(next));
      choose(next);
    },
    street,
    pickStreet(street) {
      map.pressed(whole);
      choose();
      setStreet(street);
    },
    takeAway: street && gone.length < mostGone ? () => takeAway(street) : undefined,
    cut:
      made >= 0
        ? { letter: sectionLetter(made), press: () => showSection(sections[made].id) }
        : cutting && cutPlace && sections.length < mostSections
          ? { busy: cuts, press: () => void cutAt(cutting.id, cutPlace) }
          : undefined,
    take(next, kind) {
      setTool(next);
      setSaid(undefined);
      if (!next) return;
      if (kind) {
        lastKinds.set(next, kind);
        setKinds((all) => ({ ...all, [next]: kind }));
      }
      map.pressed(whole);
      choose();
      setOn(true);
    },
    change(next, picked, kind) {
      // Read off OpenStreetMap it may be past that already: then what's left can be changed.
      const full = overfull(drawn) ? undefined : overfull(next);
      setSaid(full);
      if (full) return false;
      set(withSections(next, sections), kind);
      if (picked) {
        map.pressed(partOf(picked));
        setPicked(picked);
        setStreet(undefined);
      }
      return true;
    },
    remove: () => void edited.change(removed(drawn, ids), nothing),
    copy() {
      const first = one ?? found(drawn, ids[0]);
      if (!first) return;
      const [at] = pointsOf(first);
      const made = copied(drawn, ids, movedBy(at, [4, -4]));
      edited.change(made.drawing, { ids: made.ids });
    },
    hold: setLive,
    undo,
    done,
  };
  // For the map, which is no part of the form.
  const latest = useRef(edited);
  useEffect(() => {
    latest.current = edited;
  });
  const told = [on, drawing, line, sections, ids.join(), point, tool, kinds, areaShape, cuts, street, said, undo.canUndo, undo.canRedo] as const;
  useEffect(() => {
    if (!on) return;
    const now = () => latest.current;
    setDrawingEdited(draft.id, {
      ...now(),
      pick: (...of) => now().pick(...of),
      pickStreet: (of) => now().pickStreet(of),
      takeAway: now().takeAway && (() => now().takeAway?.()),
      take: (...of) => now().take(...of),
      change: (...of) => now().change(...of),
      remove: () => now().remove(),
      copy: () => now().copy(),
      hold: (of) => now().hold(of),
      undo: { ...now().undo, undo: () => now().undo.undo(), redo: () => now().undo.redo() },
      done: () => now().done(),
    });
    // What of it the map is told anew by.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.id, ...told]);
  useEffect(() => (on ? () => setDrawingEdited(draft.id, undefined) : undefined), [draft.id, on]);

  const letGo = useEffectEvent(done);
  useEffect(() => {
    const touched = ({ target }: Event) => {
      if (!(target instanceof Element)) return;
      if (root.current?.contains(target)) setOn(true);
      else if (target.closest("[data-field]") && !target.closest("[data-element-map]")) letGo();
    };
    document.addEventListener("pointerdown", touched, true);
    document.addEventListener("focusin", touched, true);
    return () => {
      document.removeEventListener("pointerdown", touched, true);
      document.removeEventListener("focusin", touched, true);
    };
  }, []);
  useLetGo(someone, () => edited.pick());
  useLetGo(point !== undefined, () => edited.pick({ ids }, true));
  // With no field in focus, Delete takes out the point picked, or what's picked; with ⌘ or Ctrl, D makes one more of it.
  const pressed = useEffectEvent((event: KeyboardEvent) => {
    const copies = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "d";
    const takes = event.key === "Delete" || event.key === "Backspace";
    if ((!copies && !takes) || event.defaultPrevented || !(event.target instanceof Element)) return;
    if (event.target.closest(`input, textarea, select, [contenteditable], dialog:not([data-drawing-map-maximized])${takes ? ", button" : ""}`)) return;
    if (copies && !ids.length) return;
    event.preventDefault();
    if (copies) edited.copy();
    else if (street) takeAway(street);
    else if (one && point !== undefined) {
      const next = withoutPoint(drawn, one.one.id, point);
      if (next !== drawn) edited.change(next, { ids });
    } else edited.remove();
  });
  useEffect(() => {
    if (!someone) return;
    const key = (event: KeyboardEvent) => pressed(event);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [someone]);
  // Picked on the map beside the form, its fields come into sight.
  const shownId = ids[0] ?? street?.way;
  useEffect(() => {
    if (shownId && onMap) root.current?.querySelector("[data-element-fields]")?.scrollIntoView({ block: "nearest" });
  }, [shownId, onMap]);

  async function readOsm() {
    setReading({ busy: true });
    try {
      const [lats, lngs] = [line.map(([lat]) => lat), line.map(([, lng]) => lng)];
      const box = [Math.min(...lats) - past, Math.min(...lngs) - past * 2, Math.max(...lats) + past, Math.max(...lngs) + past * 2].map((value) => value.toFixed(4));
      const response = await fetch(`/api/gater/kommende?b=${box.join()}`);
      if (!response.ok) throw new Error(`Coming roads ${response.status}`);
      const { ways, beside } = (await response.json()) as { ways: StreetWay[]; beside: (Beside & { id: string })[] };
      const { drawing: read, left } = comingRoads(ways, line, draft.status, osloDay(Date.now()), beside.filter(({ id }) => id !== draft.id));
      if (!read) return setReading({ busy: false, failed: left.length ? "Veiene OpenStreetMap har der, går langs andre prosjekter" : "OpenStreetMap har ingen veier under bygging eller planlagt langs traseen", left });
      // Its roads are read anew; all else that's drawn stays, as it is by now.
      const { drawing } = latest.current;
      set({ ...drawing, ...read, ...(drawing.gone && { gone: drawing.gone }) });
      choose();
      setReading({ busy: false, left });
    } catch {
      setReading({ busy: false, failed: "OpenStreetMap svarer ikke akkurat nå" });
    }
  }
  const laid = useMemo(() => (any ? undefined : drawingFrom(line, sections)), [any, line, sections]);
  const failed = reading.failed && (
    <p className="text-xs text-danger" role="status">
      {reading.failed}
    </p>
  );
  const leftOut = Boolean(reading.left?.length) && (
    <Left
      left={reading.left!}
      onTake={(one) => {
        if (edited.change(added(drawn, { roads: one.roads }), nothing)) setReading((now) => ({ ...now, failed: undefined, left: now.left?.filter((other) => other !== one) }));
      }}
    />
  );
  /** A start that takes up a tool, on the map. */
  const start = (tool?: DrawingTool, kind?: ToolKinds[keyof ToolKinds]) => () => {
    if (tool) edited.take(tool, kind as never);
    else setOn(true);
    // On a phone the map it's drawn on is a small one further up.
    if (!onMap) map.ask();
  };
  const hint = tool && elementHint(edited)[onMap ? "hint" : "touch"].split(" · ")[0];
  /** The first of it, to be gone through from: the longest road, along the line. */
  const first = useMemo(() => {
    const [road] = drawn.roads
      .filter((road) => !isRing(road))
      .map((road) => ({ road, at: line.length > 1 ? nearest(groundLine(line), worldOf(road.line[0])).along : 0, length: roadLength(road) }))
      .sort((a, b) => a.at - b.at || b.length - a.length);
    return road?.road.id ?? elementsIn(drawn)[0]?.one.id;
  }, [drawn, line]);
  /** Its street is on the map already, laid out from its sections. */
  const laidOut = line.length > 1 && sections.some(hasLayout);
  const adds = laidOut || !line.length;

  return (
    <div ref={root} className="space-y-3" {...undo.scope} data-map-drawing-input>
      {any ? (
        <>
          <div className="flex min-h-9 items-center justify-between gap-3">
            <p className="min-w-0 text-ui leading-5 text-ink-soft" data-drawing-summary>
              {drawingSummary(drawn)}
            </p>
            <div className="flex shrink-0 items-center gap-0.5">
              <ShowTool onPress={map.ask} />
              <UndoTool undo={undo} />
            </div>
          </div>
          {someone ? (
            <ElementFields edited={edited} />
          ) : (
            <div className="flex min-h-7 flex-wrap items-center gap-1.5">
              {!tool && (
                <>
                  <button type="button" className={addChip} onClick={start()} data-draw-on>
                    <PenLine size={12} aria-hidden="true" />
                    Tegn videre
                  </button>
                  {first && (
                    <button type="button" className={addChip} onClick={() => edited.pick({ ids: [first] })} data-walk-elements>
                      <MousePointer2 size={12} aria-hidden="true" />
                      Gå gjennom tegningen
                    </button>
                  )}
                </>
              )}
              <p className="text-xs text-muted" role="status">
                {said ?? hint}
              </p>
            </div>
          )}
          {someone && said && (
            <p className="text-xs text-warning" role="status">
              {said}
            </p>
          )}
          <DrawingViews projectId={draft.id} drawing={drawn} onViews={(views, kind) => set({ ...drawn, views }, kind)} />
          <div className="flex flex-wrap items-center gap-x-3">
            {line.length > 0 && (
              <button type="button" className={cx(quietAction, "-ml-2")} onClick={readOsm} disabled={reading.busy}>
                {reading.busy ? "Henter fra OpenStreetMap …" : drawn.osm ? "Hent veiene på nytt fra OpenStreetMap" : "Hent veiene fra OpenStreetMap"}
              </button>
            )}
            {failed || (drawn.osm && <p className="text-xs text-muted">Lest {formatDay(drawn.osm)}</p>)}
            <button
              type="button"
              className={cx(smallToolDanger, edgeTool, "ml-auto")}
              onClick={() => {
                set(undefined);
                setTool(undefined);
                choose();
              }}
              aria-label="Fjern karttegningen"
              data-tooltip="Fjern karttegningen"
            >
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </div>
          {leftOut}
          {gone.length > 0 && <Gone gone={gone} onBack={(way) => setGone(gone.filter((one) => one.way !== way))} />}
          <SourceField label="Kilde for karttegningen" placeholder="Kilde: planens tegning, https://…" source={drawn.source} onSource={(source) => set({ ...drawn, source }, "source")} />
        </>
      ) : (
        <>
          {laidOut && <p className="text-ui leading-5 text-muted">Gata ligger allerede i kartet, etter gatesnittene. Her tegner du det som kommer i tillegg.</p>}
          <div className={startGrid} data-drawing-starts>
            {adds ? (
              <>
                <StartCard name="Plass" picture={<StampPicture kind="square" />} onPress={start("stamp", "square")} data-start="square" />
                <StartCard name="Trerekke" picture={<Tiled picture={<LinePicture kind="trees" />} />} onPress={start("line", "trees")} data-start="trees" />
                {laidOut ? (
                  <StartCard name="Gangfelt" picture={<Tiled picture={<LinePicture kind="crossing" />} />} onPress={start("line", "crossing")} data-start="crossing" />
                ) : (
                  <StartCard name="Bygning" picture={<Tiled picture={<SurfacePicture surface="building" />} />} onPress={start("area", "building")} data-start="building" />
                )}
                <StartCard name="Rundkjøring" picture={<StampPicture kind="roundabout" />} onPress={start("stamp", "roundabout")} data-start="roundabout" />
              </>
            ) : (
              <StartCard name="Fra OpenStreetMap" picture={<MapIcon size={20} aria-hidden="true" />} busy={reading.busy} onPress={readOsm} data-read-osm />
            )}
            <StartCard name="Tegn selv" own picture={<PenLine size={20} aria-hidden="true" />} onPress={start(adds ? undefined : "road")} data-draw-self />
          </div>
          <button type="button" className={cx(quietAction, "-ml-2")} onClick={start("trace")} data-start="trace">
            Har du plantegningen? Legg den under, og tegn over den
          </button>
          {/* The street itself as roads to be drawn on, for those who'd rather. */}
          {laidOut && (
            <div className="flex flex-wrap items-center text-xs text-muted">
              <span className="mr-1">Tegne om selve veien?</span>
              <button type="button" className={quietAction} onClick={readOsm} disabled={reading.busy} data-read-osm>
                {reading.busy ? "Henter …" : "Fra OpenStreetMap"}
              </button>
              {laid && (
                <button type="button" className={quietAction} onClick={() => set(laid)} data-from-sections>
                  Fra gatesnittene
                </button>
              )}
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
            {failed ||
              (hint && (
                <p className="text-xs text-muted" role="status">
                  {hint}
                </p>
              ))}
            {(undo.canUndo || undo.canRedo) && (
              <div className="ml-auto">
                <UndoTool undo={undo} />
              </div>
            )}
          </div>
          {leftOut}
          {gone.length > 0 && <Gone gone={gone} onBack={(way) => setGone(gone.filter((one) => one.way !== way))} />}
        </>
      )}
    </div>
  );
}

/** A square picture on a start card's wide one. */
const Tiled = ({ picture }: { picture: ReactNode }) => <span className="block size-14 overflow-hidden rounded-lg">{picture}</span>;

/** The roads there that run along other projects, each project's to be taken in after all. */
const Left = ({ left, onTake }: { left: Coming["left"]; onTake: (one: Coming["left"][number]) => void }) => (
  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Veier langs andre prosjekter" data-left-roads>
    <span className="mr-1 text-xs text-muted">Ikke hentet</span>
    {left.map((one) => (
      <button key={one.title} type="button" className={cx(addChip, "max-w-full")} onClick={() => onTake(one)} data-tooltip={`${one.roads.length === 1 ? "Den går" : "De går"} langs ${one.title}. Trykk for å ta ${one.roads.length === 1 ? "den" : "dem"} med`}>
        <Plus size={12} className="shrink-0" aria-hidden="true" />
        <span className="truncate">
          {one.roads.length} {one.roads.length === 1 ? "vei" : "veier"} langs {one.title}
        </span>
      </button>
    ))}
  </div>
);
const Gone = ({ gone, onBack }: { gone: readonly GoneStreet[]; onBack: (way: number) => void }) => (
  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Dagens gater som tas bort" data-gone-streets>
    <span className="mr-1 text-xs text-muted">Tas bort</span>
    {gone.map(({ way, name }) => (
      <button key={way} type="button" className={addChip} onClick={() => onBack(way)} aria-label={`Ta ${name ?? "veien"} inn igjen`} data-tooltip="Ta inn igjen">
        {name ?? "Vei uten navn"}
        <X size={12} aria-hidden="true" />
      </button>
    ))}
  </div>
);
