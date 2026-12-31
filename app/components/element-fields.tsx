/**
 * What's picked on the map of a map drawing (element-tools.ts), its fields: the
 * same few for every kind of element, in the same order, those that apply:
 * its name, what it is, its measures, its plane and what lies over what; and
 * for a road its strips, its own or one of the project's sections'. Several
 * picked are only counted, copied and taken out. A street of today's can only
 * be taken away. In the form beside the map; under it, short of the
 * strips, where the map has a phone's screen.
 */
import type { ReactNode } from "react";
import { ArrowLeftRight, ChevronLeft, ChevronRight, Combine, Copy, Link2Off, Scissors, SquareSplitHorizontal, Trash2, X } from "lucide-react";
import { cx } from "../lib/cn";
import { asKind, cutAt, goesOnIn, joinedWith } from "../lib/map-drawing/edit";
import type { DrawingEdited, Picked } from "../lib/map-drawing/editing";
import { type Found, elementTitle, found, patched, pointRange, pointsOf, withoutPoint } from "../lib/map-drawing/elements";
import {
  type DrawnArea,
  type DrawnLine,
  type DrawnRoad,
  type DrawnThing,
  type GoneStreet,
  type LineKind,
  type RoadKind,
  type Surface,
  type ThingKind,
  everyRange,
  isRing,
  levels,
  liesOver,
  lineInfo,
  lineKinds,
  roadKindNames,
  roadKinds,
  roadTitle,
  sizeRange,
  surfaceNames,
  surfaces,
  thingInfo,
  thingKinds,
  widthRange,
} from "../lib/map-drawing/model";
import { hasLayout, sectionLetter } from "../lib/street";
import { bearingOf, heading, worldOf } from "../lib/street-line";
import { addChip, checkChip, edgeTool, smallTool, smallToolDanger } from "../lib/ui";
import { CheckBox } from "./check-box";
import ChoiceSelect, { type Option } from "./choice-select";
import { LinePicture, RoadPicture, SurfacePicture, ThingPicture, asIcon } from "./element-pictures";
import { LanesEditor } from "./lanes-editor";
import { bareField } from "./project-edit";
import { SegmentedChoice } from "./segmented-choice";
import { MetresField } from "./street-fields";
import { LayoutDrawing } from "./street-section";

/** The planes something's put on by hand. */
const planes = [
  { value: -1, text: "Under" },
  { value: 0, text: "Bakken" },
  { value: 1, text: "Over" },
  { value: 2, text: "Øverst" },
];
const roadOptions: Option[] = roadKinds.map((value) => ({ value, label: roadKindNames[value], icon: asIcon(<RoadPicture kind={value} />) }));
const surfaceOptions: Option[] = surfaces.map((value) => ({ value, label: surfaceNames[value], icon: asIcon(<SurfacePicture surface={value} />) }));
const lineOptions: Option[] = lineKinds.map((value) => ({ value, label: lineInfo[value].name, icon: asIcon(<LinePicture kind={value} />) }));
const thingOptions: Option[] = thingKinds.map((value) => ({ value, label: thingInfo[value].name, icon: asIcon(<ThingPicture kind={value} />) }));
const iconOf = (options: readonly Option[], value: string) => options.find((option) => option.value === value)?.icon;
const nouns = { roads: "veien", areas: "flaten", lines: "linjen", things: "tingen" } as const;

const Box = ({ children, ...data }: { children: ReactNode; [data: `data-${string}`]: string | boolean | undefined }) => (
  <div className="space-y-2.5 rounded-xl bg-surface-subtle p-3 ring-1 ring-border ring-inset" data-element-fields {...data}>
    {children}
  </div>
);
const Tool = ({ name, danger = false, disabled, onPress, className, children }: { name: string; danger?: boolean; disabled?: boolean; onPress: () => void; className?: string; children: ReactNode }) => (
  <button type="button" className={cx(danger ? smallToolDanger : smallTool, className)} disabled={disabled} onClick={onPress} aria-label={name} data-tooltip={name}>
    {children}
  </button>
);
const Check = ({ on, name, onToggle, tooltip }: { on: boolean; name: string; onToggle: () => void; tooltip?: string }) => (
  <button type="button" role="checkbox" aria-checked={on} className={checkChip} onClick={onToggle} data-tooltip={tooltip}>
    <CheckBox checked={on} />
    {name}
  </button>
);
/** A measure named before it. */
const Measure = ({ name, value, step, range, onChange }: { name: string; value: number; step: number; range: { min: number; max: number }; onChange: (value: number) => void }) => (
  <div className="flex items-center justify-between gap-3">
    <span className="text-ui text-muted">{name}</span>
    <MetresField label={`${name} i meter`} value={value} step={step} {...range} less={{ name: "Mindre" }} more={{ name: "Mer" }} onChange={onChange} />
  </div>
);

export function ElementFields({ edited, strips = true }: { edited: DrawingEdited; strips?: boolean }) {
  const { drawing, picked, pick, change, remove, copy, street, takeAway } = edited;
  if (street) return <TodaysStreet street={street} onTake={takeAway} onClose={() => pick()} />;
  if (picked.ids.length > 1)
    return (
      <Box data-several="">
        <div className="-my-1 flex items-center gap-1">
          <Tool name="Slipp" onPress={() => pick()} className="-ml-2 pointer-coarse:-ml-3">
            <X size={16} aria-hidden="true" />
          </Tool>
          <p className="min-h-11 flex-1 content-center text-ui font-medium text-ink">{picked.ids.length} valgt</p>
          <CopyTool onPress={copy} />
          <Tool name="Fjern alle valgte" danger onPress={remove} className={edgeTool}>
            <Trash2 size={16} aria-hidden="true" />
          </Tool>
        </div>
      </Box>
    );
  const of = found(drawing, picked.ids[0]);
  if (!of) return null;
  const { list, one } = of;
  const set = (patch: Parameters<typeof patched>[2], kind?: string) => change(patched(drawing, one.id, patch), picked, kind && `${one.id} ${kind}`);
  const others = (drawing[list] ?? []) as readonly { id: string }[];
  const at = others.findIndex(({ id }) => id === one.id);
  const step = (by: number) => pick({ ids: [others[(at + by + others.length) % others.length].id] });
  const level = one.level ?? 0;
  const named = list === "roads" || list === "areas";
  return (
    <Box data-element-list={list}>
      <div className="-mt-1 flex items-center gap-1">
        <Tool name="Slipp" onPress={() => pick()} className="-ml-2 pointer-coarse:-ml-3">
          <X size={16} aria-hidden="true" />
        </Tool>
        {named ? (
          <input
            className={cx(bareField, "min-h-11 text-ui font-medium max-md:text-base")}
            aria-label={list === "roads" ? "Veiens navn" : "Flatens navn"}
            placeholder={elementTitle(of.list === "roads" ? { ...of, one: { ...of.one, name: undefined } } : of.list === "areas" ? { ...of, one: { ...of.one, name: undefined } } : of)}
            maxLength={120}
            value={one.name ?? ""}
            onChange={(event) => set({ name: event.target.value || undefined }, "name")}
          />
        ) : (
          <p className="min-h-11 min-w-0 flex-1 content-center truncate text-ui font-medium text-ink">{list === "lines" ? "Linje" : "Ting"}</p>
        )}
        {others.length > 1 && (
          <div className="flex shrink-0 items-center">
            <Tool name="Forrige" onPress={() => step(-1)}>
              <ChevronLeft size={16} aria-hidden="true" />
            </Tool>
            <span className="min-w-9 text-center text-xs text-muted tabular-nums" aria-label={`${at + 1} av ${others.length}`}>
              {at + 1}/{others.length}
            </span>
            <Tool name="Neste" onPress={() => step(1)}>
              <ChevronRight size={16} aria-hidden="true" />
            </Tool>
          </div>
        )}
        <CopyTool onPress={copy} />
        <Tool name={`Fjern ${nouns[list]}`} danger onPress={remove} className={edgeTool}>
          <Trash2 size={16} aria-hidden="true" />
        </Tool>
      </div>
      {of.list === "roads" ? (
        <RoadKindField road={of.one} onSet={set} />
      ) : of.list === "areas" ? (
        <ChoiceSelect label="Slags flate" icon={iconOf(surfaceOptions, of.one.surface)} value={of.one.surface} options={surfaceOptions} onChange={(surface) => set({ surface: surface as Surface })} />
      ) : of.list === "lines" ? (
        <LineKindFields line={of.one} onSet={set} />
      ) : (
        <ThingKindFields thing={of.one} onSet={set} />
      )}
      <div className="flex flex-col">
        <SegmentedChoice
          label="Plan"
          options={planes}
          value={Math.max(-1, Math.min(2, level))}
          onChange={(level) => set(of.list === "roads" ? { level, ...(level >= 0 && { tunnel: undefined }) } : { level: level || undefined })}
          className="flex-1 px-1.5 text-ui"
        />
      </div>
      {of.list === "areas" && <AreaOver area={of.one} onSet={set} />}
      {of.list === "roads" && <RoadForms road={of.one} onSet={set} />}
      {picked.point !== undefined && <PointTools of={of} point={picked.point} edited={edited} />}
      {of.list === "roads" && <RoadStrips road={of.one} edited={edited} strips={strips} onSet={set} />}
    </Box>
  );
}

const CopyTool = ({ onPress }: { onPress: () => void }) => (
  <button type="button" className={smallTool} onClick={onPress} aria-label="Lag en til" data-tooltip="Lag en til · Ctrl D" data-copy-element>
    <Copy size={16} aria-hidden="true" />
  </button>
);

type OnSet<T> = (patch: Partial<T>, kind?: string) => void;
function RoadKindField({ road, onSet }: { road: DrawnRoad; onSet: OnSet<DrawnRoad> }) {
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        <ChoiceSelect
          label="Slags vei"
          icon={iconOf(roadOptions, road.kind)}
          value={road.kind}
          options={roadOptions}
          onChange={(value) => {
            const kind = value as RoadKind;
            // Following a section, its strips stay that one's.
            const { ramp, lanes } = asKind(road, kind);
            onSet(road.section ? { kind, ramp } : { kind, ramp, lanes });
          }}
        />
      </div>
      {/* Round the other way, its strips stay where they are. */}
      {!road.section && (
        <Tool
          name="Snu kjøreretningen"
          onPress={() => onSet({ lanes: road.lanes.map((lane) => ({ ...lane, ...(lane.dir === "forward" ? { dir: "backward" as const } : lane.dir === "backward" ? { dir: "forward" as const } : {}) })) })}
        >
          <ArrowLeftRight size={16} aria-hidden="true" />
        </Tool>
      )}
    </div>
  );
}
function LineKindFields({ line, onSet }: { line: DrawnLine; onSet: OnSet<DrawnLine> }) {
  const { width, every } = lineInfo[line.kind];
  return (
    <>
      <ChoiceSelect label="Slags linje" icon={iconOf(lineOptions, line.kind)} value={line.kind} options={lineOptions} onChange={(kind) => onSet({ kind: kind as LineKind, width: undefined, every: undefined })} />
      {width !== undefined && <Measure name="Bredde" value={line.width ?? width} step={0.5} range={widthRange} onChange={(value) => onSet({ width: value }, "width")} />}
      {every !== undefined && <Measure name="Avstand" value={line.every ?? every} step={1} range={everyRange} onChange={(value) => onSet({ every: value }, "every")} />}
    </>
  );
}
function ThingKindFields({ thing, onSet }: { thing: DrawnThing; onSet: OnSet<DrawnThing> }) {
  const { size, turns } = thingInfo[thing.kind];
  return (
    <>
      <ChoiceSelect label="Slags ting" icon={iconOf(thingOptions, thing.kind)} value={thing.kind} options={thingOptions} onChange={(kind) => onSet({ kind: kind as ThingKind, size: undefined })} />
      <Measure name={turns ? "Lengde" : "Bredde"} value={thing.size ?? size} step={size < 3 ? 0.1 : 0.5} range={sizeRange} onChange={(value) => onSet({ size: value }, "size")} />
    </>
  );
}
/** An island and a platform always lie over: nothing to choose. */
const AreaOver = ({ area, onSet }: { area: DrawnArea; onSet: OnSet<DrawnArea> }) =>
  liesOver(area) && !area.over ? null : (
    <div className="-ml-1.5 flex">
      <Check on={Boolean(area.over)} name="Over veien" tooltip="Som et utvidet fortau eller et opphøyd gangfelt" onToggle={() => onSet({ over: area.over ? undefined : true })} />
    </div>
  );
function RoadForms({ road, onSet }: { road: DrawnRoad; onSet: OnSet<DrawnRoad> }) {
  if (road.kind === "path" && road.level >= 0) return null;
  return (
    <div className="-ml-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
      {road.kind !== "path" && !isRing(road) && <Check on={Boolean(road.ramp)} name="Rampe" onToggle={() => onSet({ ramp: road.ramp ? undefined : true })} />}
      {road.level < 0 &&
        (["bore", "box"] as const).map((form) => (
          <Check key={form} on={road.tunnel === form} name={form === "bore" ? "I tunnel" : "Under lokk"} onToggle={() => onSet({ tunnel: road.tunnel === form ? undefined : form, level: Math.max(levels.min, road.level) })} />
        ))}
    </div>
  );
}

/** What's done at the point picked. */
function PointTools({ of, point, edited: { drawing, change } }: { of: Found; point: number; edited: DrawingEdited }) {
  const { id } = of.one;
  const { roads } = drawing;
  const count = pointsOf(of).length;
  const road = of.list === "roads" ? of.one : undefined;
  const joins = road && goesOnIn(roads, road, point);
  const put = (roads: DrawnRoad[], picked: Picked) => change({ ...drawing, roads }, picked);
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={`Punkt ${point + 1}`} data-point-tools>
      {road && point > 0 && point < count - 1 && !isRing(road) && (
        <button
          type="button"
          className={addChip}
          onClick={() => {
            const cut = cutAt(roads, id, point);
            if (cut) put(cut.roads, { ids: [cut.made], point: 0 });
          }}
          data-tooltip="Så hver del kan ha sitt plan og sine felt"
        >
          <Scissors size={12} aria-hidden="true" />
          Del veien her
        </button>
      )}
      {road && joins && (
        <button
          type="button"
          className={addChip}
          onClick={() => {
            const one = joinedWith(roads, road, point);
            if (one) put(one.roads, { ids: [id], point: one.point });
          }}
          data-tooltip={`Blir én vei med «${roadTitle(joins)}»`}
        >
          <Combine size={12} aria-hidden="true" />
          Slå sammen
        </button>
      )}
      <button type="button" className={addChip} disabled={count <= pointRange(of).least} onClick={() => change(withoutPoint(drawing, id, point), { ids: [id] })}>
        <Trash2 size={12} aria-hidden="true" />
        Punktet
      </button>
    </div>
  );
}

/** A road's strips: its own, or a section's of the project, which are that one's to change. */
function RoadStrips({ road, edited: { sections, cut }, strips, onSet }: { road: DrawnRoad; edited: DrawingEdited; strips: boolean; onSet: OnSet<DrawnRoad> }) {
  const known = sections.map((section, i) => ({ section, name: [`Snitt ${sectionLetter(i)}`, section.name].filter(Boolean).join(" · ") })).filter(({ section }) => hasLayout(section));
  const followed = known.find(({ section }) => section.id === road.section);
  const [from, to] = [road.line[0], road.line[road.line.length - 1]].map(worldOf);
  const bearing = Math.round(bearingOf(heading(from, to)));
  return (
    <>
      {known.length > 0 && road.kind !== "path" && (
        <ChoiceSelect
          label="Følger gatesnitt"
          triggerLabel={followed ? `Følger ${followed.name}` : "Egne felt"}
          value={followed?.section.id ?? ""}
          options={[{ value: "", label: "Egne felt" }, ...known.map(({ section, name }) => ({ value: section.id, label: name }))]}
          onChange={(id) => onSet({ section: id || undefined })}
        />
      )}
      {followed ? (
        <div className="space-y-2" data-followed-section>
          {strips && <LayoutDrawing lanes={road.lanes} bearing={bearing} over={() => null} />}
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted">Feltene endres i gatesnittet</p>
            <button type="button" className={addChip} onClick={() => onSet({ section: undefined })} data-let-go-of-section>
              <Link2Off size={12} aria-hidden="true" />
              Løsne fra snittet
            </button>
          </div>
        </div>
      ) : (
        strips && <LanesEditor key={road.id} lanes={road.lanes} bearing={bearing} onLanes={(lanes, kind) => lanes.length && onSet({ lanes }, kind)} />
      )}
      {strips && cut && (
        <button type="button" className={addChip} disabled={cut.busy} onClick={cut.press} data-tooltip={cut.letter ? undefined : "Et gatesnitt på siden, tvers gjennom alt som er tegnet her"} data-cut-road={cut.letter ?? ""}>
          <SquareSplitHorizontal size={12} aria-hidden="true" />
          {cut.letter ? `Vis snitt ${cut.letter}` : "Lag gatesnitt her"}
        </button>
      )}
    </>
  );
}

/** A street of today's picked on the map: all there is to do with it is take it away. */
function TodaysStreet({ street, onTake, onClose }: { street: GoneStreet; onTake?: () => void; onClose: () => void }) {
  return (
    <div className="flex items-center gap-1 rounded-xl bg-surface-subtle py-1.5 pr-3 pl-1 ring-1 ring-border ring-inset" data-element-fields data-todays-street>
      <Tool name="Slipp" onPress={onClose}>
        <X size={16} aria-hidden="true" />
      </Tool>
      <p className="min-w-0 flex-1 truncate text-ui font-medium text-ink">
        {street.name ?? "Vei uten navn"} <span className="font-normal text-muted">· i dag</span>
      </p>
      <button type="button" className={addChip} onClick={onTake} disabled={!onTake} data-take-away>
        <Trash2 size={12} aria-hidden="true" />
        Ta bort
      </button>
    </div>
  );
}
