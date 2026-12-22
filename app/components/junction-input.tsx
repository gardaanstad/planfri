/**
 * The editor's "Kryss": a street project's intersections, each today's
 * layout and the planned one. Those its line meets are found in
 * OpenStreetMap (junction-finder.tsx) and added with today's layout as it
 * is there; the planned is started from today's, with a section's strips or
 * as a roundabout, and edited on the drawing itself (junction-tools.tsx),
 * what's picked on it having its fields under it (junction-fields.tsx).
 * While editing, the map shows the planned layout over the street
 * (lib/street-view.ts).
 */
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { Map as MapIcon, Plus } from "lucide-react";
import type { Point, Project } from "../lib/data";
import { cx } from "../lib/cn";
import { formatDay, osloDay } from "../lib/consultations";
import { type Junction, type JunctionArm, type JunctionForm, type JunctionLayout, junctionId, mostJunctions } from "../lib/junction";
import { interchange, interchangeKinds, kindNames } from "../lib/interchange-edit";
import { type WayOut, asRoundabout, copyLayout, plainStarts, steppedTo, withSection } from "../lib/junction-edit";
import { directionOf } from "../lib/junction-geometry";
import { besideLine, junctionsRedrawn, offLine } from "../lib/line-redrawn";
import { metresApart } from "../lib/mercator";
import { isRoad } from "../lib/street-levels";
import { type CrossSection, sectionLetter } from "../lib/street";
import { type W, bearingOf, bearingsApart, groundLine, heading, lengthOf, nearest, placeAt, sectionStretches, worldOf } from "../lib/street-line";
import { type SectionSide, setOpenStreet, useMarkMoved, useMarkPressed } from "../lib/street-view";
import { closeDrawing, addChip, quietAction, startGrid } from "../lib/ui";
import { InterchangeEditor } from "./interchange-editor";
import { JunctionDrawing, JunctionThumb, drawingHeight, sharedReach } from "./junction-drawing";
import { ArmFields, type Cut, JunctionFields } from "./junction-fields";
import JunctionFinder, { type Street, findJunctions } from "./junction-finder";
import { JunctionTools } from "./junction-tools";
import { PlaceMap } from "./place-map";
import { PartChoice, cornersOf } from "./project-street";
import { StartCard } from "./start-card";
import { PartHead, PlaceSlider, SourceField, UndoTool, alongLine, useStreetLine } from "./street-fields";
import { SideChoice } from "./street-section";
import { ShowTool, useCloseDrawing } from "./street-tools";
import { useDrawnPart } from "./use-drawn-view";
import { useStepsRedrawn } from "./use-redrawn";
import { useUndo } from "./use-undo";

/** How near a junction OpenStreetMap has one dragged on the map settles on it, in metres. */
const onto = 12;
const noJunctions: Junction[] = [];
const number = (index: number) => String(index + 1);
/** How far round one OpenStreetMap is read, in metres. */
const reachOf = (road: boolean) => (road ? 320 : 100);
/** The day today's layout was read. */
const readToday = () => osloDay(Date.now());

export default function JunctionInput({ draft, change }: { draft: Project; change: (patch: (draft: Project) => Partial<Project>) => void }) {
  const placed = draft.junctions ?? noJunctions;
  const line = useStreetLine(draft);
  const [current, setCurrent] = useState(0);
  const [side, setSide] = useState<SectionSide>("after");
  const [adding, setAdding] = useState(false);
  // Dragged on the map, before it's let go.
  const [held, setHeld] = useState<{ id: string; at: Point }>();
  const junctions = useMemo(() => (held ? placed.map((one) => (one.id === held.id ? { ...one, at: held.at } : one)) : placed), [placed, held]);
  const index = Math.min(current, Math.max(0, junctions.length - 1));
  const junction = junctions[index] as Junction | undefined;
  const around = reachOf(isRoad(draft));
  const street: Street = { line, area: draft.geometryType === "area" ? draft.geometry : [], centre: draft.center };

  // The map shows the planned layout as it's edited.
  useEffect(() => setOpenStreet(draft.id, { line, junctions, junction: index, side }), [draft.id, line, junctions, index, side]);
  useEffect(() => () => setOpenStreet(draft.id, { junctions: noJunctions }), [draft.id]);
  const map = useDrawnPart(draft.id, junction && { id: junction.id, places: cornersOf(junction) });
  useMarkPressed(draft.id, ({ kind, id }) => {
    const at = kind === "junction" ? junctions.findIndex((one) => one.id === id) : -1;
    if (at < 0) return;
    map.pressed(id);
    setCurrent(at);
  });

  const undo = useUndo(placed, (made) => change(() => ({ junctions: made.length ? made : undefined })));
  useStepsRedrawn(draft, undo, junctionsRedrawn);
  // Always from the draft as it is by then: OpenStreetMap may take its time to answer.
  const setJunctions = (next: (junctions: Junction[]) => Junction[], kind?: string) => {
    undo.remember(kind);
    change(({ junctions = [] }) => {
      const made = next(junctions);
      return { junctions: made.length ? made : undefined };
    });
  };
  // One placed by hand goes where it's dragged, or onto the junction OpenStreetMap has there.
  const known = useRef<{ street: string; found: Promise<Point[]>; at: Point[] }>(null);
  useMarkMoved(draft.id, ({ mark: { kind, id }, at, phase }) => {
    if (kind !== "junction") return;
    const key = JSON.stringify([street, around]);
    if (known.current?.street !== key) {
      const found = findJunctions(street, around).then(({ junctions }) => junctions.map((one) => one.at), () => []);
      const made = { street: key, found, at: [] as Point[] };
      known.current = made;
      void found.then((places) => (made.at = places));
    }
    if (phase === "cancel") return setHeld(undefined);
    const own = known.current.at.find((one) => metresApart(one, at) < onto) ?? at;
    if (phase === "drop") {
      setHeld(undefined);
      setJunctions((now) => now.map((one) => (one.id === id ? { ...one, at: own } : one)));
    } else {
      map.pressed(id);
      setCurrent(Math.max(0, junctions.findIndex((one) => one.id === id)));
      setHeld({ id, at: own });
    }
  });
  const add = (made: Omit<Junction, "id">, read: boolean) => {
    setJunctions((now) => [...now, { id: junctionId(), ...made, ...(read && { osm: readToday() }) }]);
    setCurrent(junctions.length);
    // Today's is there or can be read; the planned is what's to be drawn.
    setSide("after");
    setAdding(false);
  };

  return (
    <div className="space-y-3" onClickCapture={map.onClickCapture} {...undo.scope} data-junction-input>
      {junction && (
        <JunctionEditor
          key={junction.id}
          projectId={draft.id}
          mark={number(index)}
          choice={junctions.length > 1 && <PartChoice label="Kryss" names={junctions.map(({ name }) => name)} mark={number} current={index} onChange={setCurrent} />}
          undo={<UndoTool undo={undo} />}
          junction={junction}
          sections={draft.crossSections}
          road={isRoad(draft)}
          line={line}
          side={side}
          onSide={setSide}
          onFollow={map.follow}
          onShow={map.ask}
          onChange={(patch, kind) => setJunctions((now) => now.map((one) => (one.id === junction.id ? { ...one, ...patch } : one)), kind && `${junction.id} ${kind}`)}
          onRemove={() => {
            setJunctions((now) => now.filter((one) => one.id !== junction.id));
            setCurrent(Math.max(0, index - 1));
          }}
        />
      )}
      {(junctions.length < mostJunctions || adding) && (
        <div className="flex items-center justify-between">
          <button type="button" className={addChip} aria-expanded={adding} onClick={() => setAdding(!adding)} data-add-junction>
            <Plus size={12} aria-hidden="true" />
            Legg til kryss
          </button>
          {/* The last one taken away can still come back. */}
          {!junction && <UndoTool undo={undo} />}
        </div>
      )}
      {adding && <JunctionFinder projectId={draft.id} street={street} junctions={junctions} around={around} onAdd={add} />}
    </div>
  );
}

function JunctionEditor({
  projectId,
  mark,
  choice,
  undo,
  junction,
  sections = [],
  road,
  line,
  side,
  onSide,
  onFollow,
  onShow,
  onChange,
  onRemove,
}: {
  projectId: string;
  mark: string;
  /** The project's junctions to choose between, where it has several. */
  choice: ReactNode;
  undo: ReactNode;
  junction: Junction;
  /** The project's sections, for their strips. */
  sections?: readonly CrossSection[];
  road: boolean;
  line: Point[];
  side: SectionSide;
  onSide: (side: SectionSide) => void;
  /** Its place moved by the slider, for the map to go along; and "Vis i kartet". */
  onFollow: (at: Point) => void;
  onShow: () => void;
  /** `kind` names a change that goes on, as typing does, to be undone as one. */
  onChange: (patch: Partial<Junction>, kind?: string) => void;
  onRemove: () => void;
}) {
  const id = useId();
  const layout = junction[side];
  const other = junction[side === "after" ? "before" : "after"];
  const [picked, setPicked] = useState<string>();
  const [reading, setReading] = useState<{ busy: boolean; failed?: string }>({ busy: false });
  // Changed by hand, today's is no longer OpenStreetMap's.
  const setLayout = (next: JunctionLayout, kind?: string) => onChange({ [side]: next, ...(side === "before" && { osm: undefined }) }, kind);

  async function readOsm() {
    setReading({ busy: true });
    try {
      const [{ streetsAround }, { readJunction }] = await Promise.all([import("./street-ways"), import("../lib/junction-read")]);
      const read = readJunction(await streetsAround([junction.at], reachOf(road)), worldOf(junction.at));
      if (!read) return setReading({ busy: false, failed: "Fant ikke noe kryss her" });
      onChange({ at: read.at, before: read.layout, osm: readToday() });
      setReading({ busy: false });
    } catch {
      setReading({ busy: false, failed: "OpenStreetMap svarer ikke akkurat nå" });
    }
  }
  const failed = reading.failed && (
    <p className="text-xs text-danger" role="status">
      {reading.failed}
    </p>
  );

  const cuts = useMemo(() => cutsFor(sections, side, line, junction.at), [sections, side, line, junction.at]);
  // The ways the project's line runs out of it, for its arms to settle on.
  const along = useMemo(() => waysAlong(line, junction.at), [line, junction.at]);
  const off = offLine(line, junction);

  return (
    <div className="space-y-3" data-junction-editor={junction.id}>
      <PartHead title={`Kryss ${mark}`} choice={choice} name={junction.name} placeholder="Navn" onName={(name) => onChange({ name }, "name")} onRemove={onRemove} />
      {off && (
        <p className="-mt-1.5 text-xs text-muted" data-off-line>
          Utenfor traseen
        </p>
      )}
      <div className="flex min-h-9 items-center justify-between gap-3">
        <SideChoice side={side} onSide={onSide} empty={(["before", "after"] as const).filter((option) => !junction[option])} />
        <div className="flex items-center gap-0.5">
          <ShowTool onPress={onShow} />
          {undo}
        </div>
      </div>

      {layout ? (
        <>
          {layout.form === "interchange" ? (
            <InterchangeEditor key={side} layout={layout} reach={sharedReach(layout, other)} undo={undo} onLayout={setLayout} />
          ) : (
            <LayoutEditor key={side} layout={layout} other={other} along={along} reach={sharedReach(layout, other)} picked={picked} onPick={setPicked} cuts={cuts} onLayout={setLayout} />
          )}
          {side === "before" && (
            <div className="flex flex-wrap items-center gap-x-3">
              <button type="button" className={cx(quietAction, "-ml-2")} onClick={readOsm} disabled={reading.busy}>
                {reading.busy ? "Henter fra OpenStreetMap …" : junction.osm ? "Hent på nytt fra OpenStreetMap" : "Hent fra OpenStreetMap"}
              </button>
              {failed || (junction.osm && <p className="text-xs text-muted">Lest {formatDay(junction.osm)}</p>)}
            </div>
          )}
        </>
      ) : (
        <>
          <Starts
            other={other}
            side={side}
            road={road}
            cut={cuts[0]}
            at={junction.at}
            bearing={line.length ? Math.round(bearingOf(nearest(groundLine(line), worldOf(junction.at)).dir)) : 0}
            busy={reading.busy}
            onRead={readOsm}
            onStart={(next) => {
              setLayout(next);
              setPicked(undefined);
            }}
          />
          {failed}
        </>
      )}

      {/* Where OpenStreetMap has it, it lies where it lies. */}
      <PlaceMap projectId={projectId} places={cornersOf(junction)} onPress={onShow} />
      {line.length > 0 && !junction.osm && (
        <PlaceSlider
          id={`${id}-at`}
          label="Sted langs gata"
          line={line}
          at={junction.at}
          onMove={(share) => {
            const { at } = alongLine(line, share);
            onChange({ at }, "place");
            onFollow(at);
          }}
        />
      )}
      <SourceField label={`Kilde for kryss ${mark}`} placeholder="Kilde: planens tegning, https://…" source={junction.source} onSource={(source) => onChange({ source }, "source")} />
    </div>
  );
}

/** Ways to start a layout, each drawn small: from the other one, or an ordinary junction; today's off OpenStreetMap. */
function Starts({
  other,
  side,
  road,
  cut,
  at,
  bearing,
  busy,
  onRead,
  onStart,
}: {
  other?: JunctionLayout;
  side: SectionSide;
  /** On a road rather than a street: interchanges come first. */
  road: boolean;
  /** The section nearest, for its strips on its street's arms. */
  cut?: Cut;
  /** Where it lies, for the streets there already. */
  at: Point;
  bearing: number;
  busy: boolean;
  onRead: () => void;
  onStart: (layout: JunctionLayout) => void;
}) {
  // The streets that run there, once read: the common ones lie along them.
  const [ways, setWays] = useState<{ at: Point; ways: WayOut[] }>();
  useEffect(() => {
    if (other) return;
    let left = false;
    Promise.all([import("./street-ways"), import("../lib/junction-read")])
      .then(async ([{ streetsAround }, { waysOut }]) => waysOut(await streetsAround([at], 60), worldOf(at)))
      .then(
        (ways) => left || setWays({ at, ways }),
        () => {},
      );
    return () => {
      left = true;
    };
  }, [other, at]);
  const starts = useMemo((): { name: string; layout: JunctionLayout }[] => {
    const planes = () => interchangeKinds.map((kind) => ({ name: kindNames[kind], layout: interchange(kind, bearing) }));
    if (!other) {
      const plain = plainStarts(bearing, ways?.at === at ? ways.ways : []);
      return road ? [...planes(), ...plain] : plain;
    }
    const same = { name: side === "after" ? "Som i dag" : "Som planlagt", layout: copyLayout(other) };
    if (side === "before") return [same];
    if (other.form === "interchange") return [same, ...planes()];
    return [
      same,
      ...(cut ? [{ name: `Med snitt ${cut.letter}`, layout: withSection(copyLayout(other), cut.lanes, cut.bearing) }] : []),
      ...(other.form !== "roundabout" ? [{ name: "Som rundkjøring", layout: asRoundabout(copyLayout(other)) }] : []),
      ...(road ? planes() : []),
    ];
  }, [other, side, road, cut, at, bearing, ways]);
  return (
    <div className={startGrid} data-junction-starts>
      {side === "before" && (
        <StartCard name="Fra OpenStreetMap" picture={<MapIcon size={20} aria-hidden="true" />} busy={busy} onPress={onRead} data-read-osm />
      )}
      {starts.map(({ name, layout }) => (
        <StartCard key={name} name={name} picture={<JunctionThumb layout={layout} />} onPress={() => onStart(layout)} />
      ))}
    </div>
  );
}

/** A layout on its drawing, and under it the fields of the arm picked, or the junction's own. */
function LayoutEditor({
  layout,
  other,
  along,
  reach,
  picked,
  onPick,
  cuts,
  onLayout,
}: {
  layout: JunctionLayout;
  /** The other side's: today's, or the planned. */
  other?: JunctionLayout;
  along: readonly number[];
  reach: number;
  picked?: string;
  onPick: (arm: string | undefined) => void;
  cuts: Cut[];
  onLayout: (layout: JunctionLayout, kind?: string) => void;
}) {
  // As a hand holds a part of it, before it's let go.
  const [live, setLive] = useState<JunctionLayout>();
  const shown = live ?? layout;
  const arm = shown.arms.find((one) => one.id === picked);
  // An arm picked is shown close, the drawing low over its fields; one just taken hold of as it's let go, never under the hand.
  const [closeTo, setCloseTo] = useState(arm?.id);
  if (!live && closeTo !== arm?.id) setCloseTo(arm?.id);
  const close = layout.arms.find((one) => one.id === closeTo);
  const { ref, height } = useCloseDrawing(Boolean(close));
  const view = (width: number) => {
    const full = drawingHeight(width);
    if (!close) return { at: middle, reach, height: full };
    // As large as it was: a window on it as far out along the arm as it showed.
    const low = Math.min(full, height);
    const [halfWidth, halfHeight] = [(width * reach) / full, (reach * low) / full];
    const dir = directionOf(close.bearing);
    const out = (half: number) => Math.min(halfWidth / Math.max(1e-6, Math.abs(dir[0])), half / Math.max(1e-6, Math.abs(dir[1])));
    const by = out(reach) - out(halfHeight);
    return { at: [dir[0] * by, dir[1] * by] as W, reach: halfHeight, height: low };
  };
  // The ways an arm settles on as it's turned: the project's line's, and its own on the other side.
  const ways = (id: string) => {
    const now = layout.arms.find((one) => one.id === id);
    const same = other?.arms.find((one) => one.id === id || (now?.name !== undefined && one.name === now.name && bearingsApart(one.bearing, now.bearing) < 45));
    return same ? [...along, same.bearing] : along;
  };
  // The crossroads a roundabout was made of, to go back to while its arms are as they were made.
  const crossed = useRef<{ from: JunctionLayout; arms: string }>(null);
  const setForm = (form: JunctionForm) => {
    if (form === "roundabout") {
      const round = asRoundabout(layout);
      crossed.current = { from: layout, arms: JSON.stringify(round.arms) };
      return onLayout(round);
    }
    const { from, arms } = crossed.current ?? {};
    onLayout(from && arms === JSON.stringify(layout.arms) ? { ...from, radius: layout.radius, island: layout.island } : { ...layout, form });
  };
  const setArm = (id: string, patch: Partial<JunctionArm>) =>
    onLayout({ ...layout, arms: layout.arms.map((one) => (one.id === id ? { ...one, ...patch } : one)) }, "name" in patch ? `${id} name` : undefined);
  return (
    <div className="space-y-3">
      <div ref={ref} className={cx(close && closeDrawing)}>
        <JunctionDrawing
          layout={shown}
          reach={reach}
          view={view}
          still={Boolean(live)}
          lit={picked}
          onPress={(id) => onPick(id === picked ? undefined : id)}
          over={(laid, drawn) => <JunctionTools layout={layout} shown={drawn} laid={laid} ways={ways} close={Boolean(close)} picked={picked} onPick={onPick} onLayout={onLayout} onLive={setLive} />}
        />
      </div>
      {arm ? (
        <ArmFields
          key={arm.id}
          layout={layout}
          arm={arm}
          cuts={cuts}
          onArm={(patch) => setArm(arm.id, patch)}
          onTurn={(by) => setArm(arm.id, { bearing: steppedTo(layout.arms, arm.id, by, ways(arm.id)) })}
          onRemove={() => {
            onLayout({ ...layout, arms: layout.arms.filter((one) => one.id !== arm.id) });
            onPick(undefined);
          }}
          onClose={() => onPick(undefined)}
        />
      ) : (
        <JunctionFields layout={shown} onLayout={onLayout} onForm={setForm} />
      )}
    </div>
  );
}
const middle: W = [0, 0];

/** How far a section reaches past the stretch it holds, in metres: one that near a junction is its street's. */
const cutReach = 250;
/** The sections laid out on a side whose strips a junction's arms may take, the nearest first: those near it, or that hold where it lies; none that leaves the ground there, whose strips lie on top of the road. */
function cutsFor(sections: readonly CrossSection[], side: SectionSide, line: readonly Point[], at: Point): Cut[] {
  const ground = line.length > 1 ? groundLine(line) : undefined;
  const here = ground && nearest(ground, worldOf(at)).along;
  const holds = ground && sectionStretches(ground, sections).find(({ from, to }) => here !== undefined && here >= from && here <= to)?.section;
  return sections
    .flatMap((section, index) => {
      const lanes = section[side];
      const away = section.at ? metresApart(section.at, at) : Infinity;
      const buried = section[side === "after" ? "afterDecks" : "beforeDecks"]?.some(({ form }) => form !== "bridge");
      return lanes?.length && section.bearing !== undefined && !buried && (away <= cutReach || section === holds) ? [{ letter: sectionLetter(index), lanes, bearing: section.bearing, away }] : [];
    })
    .sort((a, b) => a.away - b.away);
}

/** The ways a line runs out of a place on it, some way on. */
function waysAlong(line: readonly Point[], at: Point): number[] {
  if (line.length < 2) return [];
  const ground = groundLine(line);
  const here = nearest(ground, worldOf(at));
  if (here.distance > besideLine) return [];
  return [lookOut, -lookOut].flatMap((on) => {
    const to = here.along + on;
    return to < 0 || to > lengthOf(ground) ? [] : [Math.round(bearingOf(heading(here.foot, placeAt(ground, to).at)))];
  });
}
/** How far on, in metres: past the junction. */
const lookOut = 25;
