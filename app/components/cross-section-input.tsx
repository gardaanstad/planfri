/**
 * The editor's "Gatesnitt": a street project's sections, each today's
 * layout and the planned one, edited as they're drawn (lanes-editor.tsx).
 * Today's can be read off OpenStreetMap where the section is cut, and the
 * planned started from today's or from a common layout. While editing, the
 * map shows the cut and the planned layout along the line
 * (lib/street-view.ts).
 */
import { type ReactNode, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FlipHorizontal2, Map as MapIcon, Plus, Route } from "lucide-react";
import type { Point, Project } from "../lib/data";
import { cx } from "../lib/cn";
import { reducedMotion } from "../lib/media";
import { formatDay } from "../lib/consultations";
import {
  type CrossSection,
  type Deck,
  type DeckForm,
  type Lane,
  type SectionLayout,
  deckId,
  deckInfo,
  layoutOf,
  newLane,
  sectionId,
  sectionLetter,
  totalWidth,
  turnedLayout,
  withLayout,
} from "../lib/street";
import { buriedRoad, copyOf, isRoad, oneWay } from "../lib/street-levels";
import { redrawn } from "../lib/line-redrawn";
import { roadForCut } from "../lib/map-drawing/section-cut";
import { groundLine, lengthOf, nearest, opposed, sectionStretches, worldOf } from "../lib/street-line";
import { mostSections, neighboursOf, placeForNew, toCorner, withTakeovers } from "../lib/section-places";
import { type SectionSide, setOpenStreet, useMarkMoved, useMarkPressed } from "../lib/street-view";
import { addChip, quietAction, smallTool, startGrid } from "../lib/ui";
import { LevelsEditor } from "./levels-editor";
import LongProfile from "./long-profile";
import { PlaceMap } from "./place-map";
import { PartChoice } from "./project-street";
import { readCut, readDrawn } from "./section-read";
import { StartCard } from "./start-card";
import { cornersOf, useCorners } from "./street-corners";
import { PartHead, PlaceSlider, SourceField, UndoTool, alongLine, useStreetLine } from "./street-fields";
import { SectionThumb } from "./street-levels-drawing";
import { SideChoice, directionText } from "./street-section";
import { ShowTool } from "./street-tools";
import { useDrawnPart } from "./use-drawn-view";
import { useStepsRedrawn } from "./use-redrawn";
import { useUndo } from "./use-undo";

/** Ready-made layouts to start the planned one from: a street's, and a road's. */
type Preset = { name: string; layout: SectionLayout };
const onGround = (name: string, lanes: Lane[]): Preset => ({ name, layout: { lanes, decks: [] } });
const greenOver = (width: number): Lane[] => [{ kind: "green", width, trees: true }];
const level = (form: DeckForm, tubes: Lane[][]): Deck => ({ id: `d-preset-${form}`, form, tubes, level: deckInfo[form].level });
/** N100's motorway: lanes of 3.5 m, 2.75 m to stop on, and two metres with a rail between the ways. */
const motorway = (count: number): Lane[] => {
  const [left, right] = [oneWay("backward", count, 0.75), oneWay("forward", count, 0.75)];
  left[0] = { kind: "shoulder", width: 2.75 };
  right[right.length - 1] = { kind: "shoulder", width: 2.75 };
  return [...left, { kind: "median", width: 2, barrier: true }, ...right];
};
const twin = (count: number) => [oneWay("backward", count), oneWay("forward", count)];
const roads: Preset[] = [
  onGround("Motorvei, fire felt", motorway(2)),
  onGround("Motorvei, seks felt", motorway(3)),
  { name: "Motorvei under lokk", layout: { lanes: greenOver(24), decks: [level("box", twin(2))] } },
  { name: "Motorvei i tunnel", layout: { lanes: [], decks: [level("bore", twin(2))] } },
  { name: "Tunnel, to felt", layout: { lanes: [], decks: [level("bore", [[{ kind: "shoulder", width: 1.25 }, { kind: "car", width: 3.5, dir: "backward" }, { kind: "car", width: 3.5, dir: "forward" }, { kind: "shoulder", width: 1.25 }]])] } },
  { name: "Motorvei på bru", layout: { lanes: [], decks: [level("bridge", [oneWay("backward", 2, 1), oneWay("forward", 2, 1)])] } },
];
const streets: Preset[] = ([
  {
    name: "Bygate med sykkelfelt",
    lanes: [
      { kind: "walk", width: 3 },
      { kind: "cycle", width: 1.8, dir: "backward" },
      { kind: "car", width: 3, dir: "backward" },
      { kind: "car", width: 3, dir: "forward" },
      { kind: "cycle", width: 1.8, dir: "forward" },
      { kind: "walk", width: 3 },
    ],
  },
  {
    name: "Gate med trikk",
    lanes: [
      { kind: "walk", width: 3.5 },
      { kind: "green", width: 2, trees: true },
      { kind: "car", width: 3.25, dir: "backward", rails: true },
      { kind: "car", width: 3.25, dir: "forward", rails: true },
      { kind: "green", width: 2, trees: true },
      { kind: "walk", width: 3.5 },
    ],
  },
  {
    name: "Kollektivgate",
    lanes: [
      { kind: "walk", width: 3.5 },
      { kind: "bus", width: 3.25, dir: "backward" },
      { kind: "bus", width: 3.25, dir: "forward" },
      { kind: "walk", width: 3.5 },
    ],
  },
  {
    name: "Gågate",
    lanes: [
      { kind: "edge", width: 2 },
      { kind: "plaza", width: 8 },
      { kind: "edge", width: 2 },
    ],
  },
  {
    name: "Vei med gang- og sykkelvei",
    lanes: [
      { kind: "cycleway", width: 3, dir: "both", shared: true },
      { kind: "green", width: 1.5 },
      { kind: "car", width: 3.25, dir: "backward" },
      { kind: "car", width: 3.25, dir: "forward" },
    ],
  },
] satisfies { name: string; lanes: Lane[] }[]).map(({ name, lanes }) => onGround(name, lanes));
const noSections: CrossSection[] = [];
/** How long OpenStreetMap is left alone after it didn't answer, before a new section asks it by itself, in ms. */
const rest = 30_000;
/** How a section's street today is coming along: on its way from OpenStreetMap, or why it isn't. */
type Reading = { busy: boolean; failed?: string };
const still: Reading = { busy: false };

export default function CrossSectionInput({ draft, change }: { draft: Project; change: (patch: (draft: Project) => Partial<Project>) => void }) {
  const placed = draft.crossSections ?? noSections;
  // Dragged on the map, before it's let go.
  const [held, setHeld] = useState<Pick<CrossSection, "id" | "at" | "bearing" | "from">>();
  const sections = useMemo(() => (held ? placed.map((one) => (one.id === held.id ? { ...one, ...held } : one)) : placed), [placed, held]);
  const line = useStreetLine(draft);
  const [current, setCurrent] = useState(0);
  const [side, setSide] = useState<SectionSide>("after");
  const index = Math.min(current, Math.max(0, sections.length - 1));
  const section = sections[index];

  // The map shows the cut and the planned layout as they're edited.
  useEffect(() => setOpenStreet(draft.id, { line, sections, current: index, side }), [draft.id, line, sections, index, side]);
  useEffect(() => () => setOpenStreet(draft.id, { sections: noSections }), [draft.id]);

  const map = useDrawnPart(draft.id, section?.at && { id: section.id, places: [section.at] });
  useMarkPressed(draft.id, ({ kind, id }) => {
    const at = kind === "section" ? sections.findIndex((one) => one.id === id) : -1;
    if (at < 0) return;
    map.pressed(id);
    setCurrent(at);
  });

  const undo = useUndo(placed, (made: CrossSection[]) => change(() => ({ crossSections: made.length ? made : undefined })));
  // Always from the draft as it is by then: OpenStreetMap may take its time to answer.
  const put = (next: (sections: CrossSection[]) => CrossSection[]) =>
    change(({ crossSections = [] }) => {
      const made = next(crossSections);
      return { crossSections: made.length ? made : undefined };
    });
  const setSections = (next: (sections: CrossSection[]) => CrossSection[], kind?: string) => {
    undo.remember(kind);
    put(next);
  };

  // Several share the line, and are chosen along it; where one takes over from the next is pulled there, to the street's corners.
  const several = line.length > 1 && sections.length > 1;
  const ground = useMemo(() => (line.length > 1 ? groundLine(line) : undefined), [line]);
  const corners = useCorners(line, several);
  /** Where a section takes over, pulled so far along the line: at a corner it's near, and between its cut and the one before. */
  const takenOver = (id: string, along: number, free = false) => {
    if (!ground) return undefined;
    const stretches = sectionStretches(ground, sections);
    const i = stretches.findIndex((one) => one.section.id === id);
    if (i < 1) return undefined;
    // A little clear of both, which it would else fall past as it is rounded.
    const to = Math.min(stretches[i].along - 1, Math.max(stretches[i - 1].along + 1, free ? along : toCorner(ground, corners, along)));
    return alongLine(line, to / lengthOf(ground)).at;
  };
  useMarkMoved(draft.id, ({ mark: { kind, id }, at, bearing, phase }) => {
    const index = kind === "section" || kind === "takeover" ? sections.findIndex((one) => one.id === id) : -1;
    if (index < 0) return;
    if (kind === "takeover") {
      const from = takenOver(id, nearest(groundLine(line), worldOf(at)).along);
      setHeld(phase === "move" && from ? { id, from } : undefined);
      if (phase === "drop" && from) setSections((all) => all.map((one) => (one.id === id ? { ...one, from } : one)));
      return;
    }
    if (phase === "cancel" || bearing === undefined) return setHeld(undefined);
    const now = { id, ...placeOn({ at, bearing }, sections[index].bearing) };
    if (phase === "drop") {
      setHeld(undefined);
      return setSections((all) => all.map((one) => (one.id === id ? { ...one, ...now } : one)));
    }
    map.pressed(id);
    setCurrent(index);
    setHeld(now);
  });
  /** What comes by itself is no step to undo: it was there all along. */
  const fill = (next: (sections: CrossSection[]) => CrossSection[]) => {
    undo.amend(next);
    put(next);
  };
  useStepsRedrawn(draft, undo, redrawn);

  const root = useRef<HTMLDivElement>(null);
  const latest = useRef(sections);
  useLayoutEffect(() => {
    latest.current = sections;
  });
  const [readings, setReadings] = useState<Record<string, Reading>>({});
  const failedAt = useRef(-rest);
  /** Today's layout read off OpenStreetMap: asked for, or by itself for a new section, where what's drawn meanwhile stands. */
  async function readToday(id: string, place: { at: Point; bearing?: number }, asked: boolean) {
    const say = (now: Reading) => setReadings((all) => ({ ...all, [id]: now }));
    if (!asked && performance.now() - failedAt.current < rest) return;
    say({ busy: true });
    try {
      let from = place;
      let made = await readCut(from.at, from.bearing);
      // Moved along the street meanwhile, it's read where it is now.
      for (let now = latest.current.find((one) => one.id === id); now?.at && now.at !== from.at; now = latest.current.find((one) => one.id === id)) {
        from = { at: now.at, bearing: now.bearing };
        made = await readCut(from.at, from.bearing);
      }
      if (!made) return say({ busy: false, failed: "Fant ingen gate i OpenStreetMap her." });
      const filled = (now: CrossSection[]) => now.map((one) => (one.id === id && (asked || !layoutOf(one, "before")) ? { ...one, ...made } : one));
      if (asked) setSections(filled);
      else fill(filled);
      say(still);
    } catch {
      failedAt.current = performance.now();
      say({ busy: false, failed: "OpenStreetMap svarer ikke akkurat nå. Prøv igjen om litt." });
    }
  }
  /** What's planned read off the map drawing, where one of its roads runs there. */
  const { mapDrawing } = draft;
  const across = useMemo(() => (mapDrawing && section?.at && section.bearing !== undefined ? roadForCut(mapDrawing, section.at, section.bearing) : undefined), [mapDrawing, section]);
  async function readPlanned({ id, at, bearing }: CrossSection, drawing: NonNullable<typeof mapDrawing>, road: string) {
    if (!at || bearing === undefined) return;
    const made = await readDrawn(drawing, road, { at, bearing, title: draft.title });
    if (made) setSections((now) => now.map((one) => (one.id === id ? { ...one, after: made.after, afterDecks: made.afterDecks, drawn: made.alone ? undefined : true } : one)));
  }
  const add = () => {
    const placed = ground && alongLine(line, placeForNew(ground, sections, corners) / lengthOf(ground));
    const id = sectionId();
    setSections((now) => [...now, { id, ...placed }]);
    setCurrent(sections.length);
    setSide("after");
    // The button was at the foot of the one before.
    requestAnimationFrame(() => root.current?.closest("[data-field]")?.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" }));
    if (!placed || !ground) return;
    void readToday(id, placed, false);
    // It takes over at a corner, and the one after it.
    if (sections.length)
      cornersOf(line).then(
        (found) => fill((now) => withTakeovers(ground, now, found, neighboursOf(ground, now, id))),
        () => {},
      );
  };

  return (
    <div className="space-y-3" onClickCapture={map.onClickCapture} ref={root} {...undo.scope} data-cross-section-input>
      {several && ground && (
        <LongProfile
          line={line}
          sections={sections}
          side={side}
          current={index}
          onPick={setCurrent}
          onFrom={(at, share, free) => {
            const from = takenOver(sections[at].id, share * lengthOf(ground), free);
            setSections((now) => now.map((one, i) => (i === at ? { ...one, from } : one)), `${sections[at].id} from`);
          }}
        />
      )}
      {section && (
        <SectionEditor
          key={section.id}
          projectId={draft.id}
          onFollow={map.follow}
          onShow={map.ask}
          letter={sectionLetter(index)}
          road={isRoad(draft)}
          choice={sections.length > 1 && !several && <PartChoice label="Snitt" names={sections.map(({ name }) => name)} mark={sectionLetter} current={index} onChange={setCurrent} />}
          section={section}
          line={line}
          side={side}
          onSide={setSide}
          undo={<UndoTool undo={undo} />}
          reading={readings[section.id] ?? still}
          onDrawn={mapDrawing && across && (() => void readPlanned(section, mapDrawing, across.id))}
          onRead={() => section.at && readToday(section.id, { at: section.at, bearing: section.bearing }, true)}
          onChange={(patch, kind) => setSections((now) => now.map((one) => (one.id === section.id ? { ...one, ...patch } : one)), kind && `${section.id} ${kind}`)}
          onRemove={() => {
            setSections((now) => now.filter((one) => one.id !== section.id));
            setCurrent(Math.max(0, index - 1));
          }}
        />
      )}
      {sections.length < mostSections && (
        <div className="flex items-center justify-between">
          <button type="button" className={addChip} onClick={add} data-add-section>
            <Plus size={12} aria-hidden="true" />
            {sections.length ? "Legg til snitt" : "Legg til gatesnitt"}
          </button>
          {/* The last one taken away can still come back. */}
          {!section && <UndoTool undo={undo} />}
        </div>
      )}
    </div>
  );
}

function SectionEditor({
  projectId,
  onFollow,
  onShow,
  letter,
  road,
  choice,
  section,
  line,
  side,
  onSide,
  undo,
  reading,
  onRead,
  onDrawn,
  onChange,
  onRemove,
}: {
  projectId: string;
  /** Its place moved by the slider, for the map to go along; and "Vis i kartet". */
  onFollow: (at: Point) => void;
  onShow: () => void;
  letter: string;
  /** A road's layouts to start from come before a street's. */
  road: boolean;
  /** The project's sections to choose between, where it has several. */
  choice: ReactNode;
  section: CrossSection;
  line: Point[];
  side: SectionSide;
  onSide: (side: SectionSide) => void;
  undo: ReactNode;
  reading: Reading;
  /** Today's layout asked for from OpenStreetMap. */
  onRead: () => void;
  /** The planned one cut from the map drawing, where that has a road here. */
  onDrawn?: () => void;
  /** `kind` names a change that goes on, as typing does, to be undone as one. */
  onChange: (patch: Partial<CrossSection>, kind?: string) => void;
  onRemove: () => void;
}) {
  const id = useId();
  const layout = layoutOf(section, side);
  const other = layoutOf(section, side === "after" ? "before" : "after");
  const [all, setAll] = useState(false);
  // The side built strip by strip, from nothing.
  const [building, setBuilding] = useState<SectionSide>();
  // Turned round, another strip is where the one picked was: none is.
  const [turns, setTurns] = useState(0);

  // Changed by hand, today's is no longer OpenStreetMap's.
  const setLayout = (next: SectionLayout, kind?: string) => onChange({ ...withLayout(side, next), ...(side === "before" && { osm: undefined, nvdb: undefined }) }, kind);
  const start = ({ lanes, decks }: SectionLayout) => onStart(copyOf({ lanes, decks: decks.map((deck) => (deck.id.startsWith("d-preset") ? { ...deck, id: deckId() } : deck)) }));
  // Started from one of these, it's no cut of the drawing.
  function onStart(layout: SectionLayout) {
    onChange({ ...withLayout(side, layout), ...(side === "before" ? { osm: undefined, nvdb: undefined } : { drawn: undefined }) });
  }
  const today = side === "after" && other?.lanes.length ? totalWidth(other.lanes) : undefined;

  // The road under a lid or in a tunnel where it runs today, then what such ones usually are.
  const buried = side === "after" && road && other && !other.decks.length ? (["box", "bore"] as const).map((form): Preset => ({ name: form === "box" ? "Under lokk" : "I tunnel", layout: buriedRoad(other, form) })) : [];
  const starts = side === "after" ? [...buried, ...(all ? [...(road ? roads : streets), ...(road ? streets : roads)] : road ? roads : streets)] : [];
  const failed = reading.failed && (
    <p className="text-xs text-danger" role="status">
      {reading.failed}
    </p>
  );

  return (
    <div className="space-y-3" data-section-editor={section.id}>
      <PartHead title={`Snitt ${letter}`} choice={choice} name={section.name} placeholder="Navn" onName={(name) => onChange({ name }, "name")} onRemove={onRemove} />

      <div className="flex items-center justify-between gap-3">
        <SideChoice side={side} onSide={onSide} empty={(["before", "after"] as const).filter((option) => !layoutOf(section, option))} />
        <div className="flex items-center gap-0.5">
        {section.at && <ShowTool onPress={onShow} />}
        {(layout || other) && (
          <button
            type="button"
            className={smallTool}
            aria-label="Se snittet fra den andre veien"
            data-tooltip="Se snittet fra den andre veien"
            onClick={() => {
              const round = (one: "before" | "after") => {
                const now = layoutOf(section, one);
                return withLayout(one, now && turnedLayout(now));
              };
              onChange({ ...(section.bearing !== undefined && { bearing: (section.bearing + 180) % 360 }), ...round("before"), ...round("after") });
              setTurns((now) => now + 1);
            }}
          >
            <FlipHorizontal2 size={16} aria-hidden="true" />
          </button>
        )}
        {undo}
        </div>
      </div>

      {layout ? (
        <>
          <LevelsEditor key={`${side}/${turns}/${side === "before" ? section.osm : ""}`} layout={layout} bearing={section.bearing} today={today} building={building === side} onLayout={setLayout} />
          {side === "before" && section.at && (
            <div className="flex flex-wrap items-center gap-x-3">
              <button type="button" className={cx(quietAction, "-ml-2")} onClick={onRead} disabled={reading.busy}>
                {reading.busy ? "Henter fra OpenStreetMap …" : section.osm ? "Hent på nytt fra OpenStreetMap" : "Hent fra OpenStreetMap"}
              </button>
              {failed || (section.osm && <p className="text-xs text-muted">Lest {formatDay(section.osm)}</p>)}
            </div>
          )}
          {side === "after" && (section.drawn || onDrawn) && (
            <div className="flex flex-wrap items-center gap-x-3">
              {onDrawn && (
                <button type="button" className={cx(quietAction, "-ml-2")} onClick={onDrawn} data-cut-drawing>
                  {section.drawn ? "Hent på nytt fra karttegningen" : "Hent fra karttegningen"}
                </button>
              )}
              {section.drawn && <p className="text-xs text-muted">Vises bare på siden: i kartet ligger tegningen</p>}
            </div>
          )}
        </>
      ) : (
        <>
          <div className={startGrid} data-section-starts>
            {side === "before" && section.at && (
              <StartCard name="Fra OpenStreetMap" picture={<MapIcon size={20} aria-hidden="true" />} busy={reading.busy} onPress={onRead} data-read-osm />
            )}
            {side === "after" && !other && reading.busy && <StartCard name="Som i dag" picture={undefined} waiting />}
            {side === "after" && onDrawn && <StartCard name="Fra karttegningen" picture={<Route size={20} aria-hidden="true" />} onPress={onDrawn} data-cut-drawing />}
            {other && <StartCard name={side === "after" ? "Som i dag" : "Som planlagt"} picture={<SectionThumb layout={other} />} onPress={() => start(other)} />}
            {starts.map(({ name, layout }) => (
              <StartCard key={name} name={name} picture={<SectionThumb layout={layout} />} onPress={() => start(layout)} />
            ))}
            {side === "after" && !all && <StartCard name={road ? "Gater" : "Veier"} picture={road ? <Fewer presets={streets} /> : <Fewer presets={roads} />} onPress={() => setAll(true)} data-more-starts />}
            <StartCard
              own
              name="Felt for felt"
              picture={<Plus size={20} aria-hidden="true" />} onPress={() => {
                setBuilding(side);
                setLayout({ lanes: [newLane("walk")], decks: [] });
              }}
            />
          </div>
          {failed}
        </>
      )}

      {section.at && <PlaceMap projectId={projectId} places={[section.at]} onPress={onShow} />}
      {line.length > 0 && (
        <PlaceSlider
          id={`${id}-at`}
          label="Sted langs gata"
          note={section.bearing === undefined ? undefined : `Sett ${directionText("forward", section.bearing)}`}
          line={line}
          at={section.at}
          onMove={(share) => {
            const placed = placeOn(alongLine(line, share), section.bearing);
            onChange(placed, "place");
            onFollow(placed.at);
          }}
        />
      )}
      <SourceField label={`Kilde for snitt ${letter}`} placeholder="Kilde: planens snitt, https://…" source={section.source} onSource={(source) => onChange({ source }, "source")} />
    </div>
  );
}

/** A section's place along the line, looked the way it was before. */
const placeOn = ({ at, bearing }: { at: Point; bearing: number }, was: number | undefined) => ({ at, bearing: was !== undefined && opposed(bearing, was) ? (bearing + 180) % 360 : bearing });

/** Several to start from behind one card: four of them small. */
const Fewer = ({ presets }: { presets: readonly Preset[] }) => (
  <span className="grid size-full grid-cols-2 gap-px bg-border">
    {presets.slice(0, 4).map(({ name, layout }) => (
      <span key={name} className="min-h-0 bg-surface-subtle">
        <SectionThumb layout={layout} />
      </span>
    ))}
  </span>
);
