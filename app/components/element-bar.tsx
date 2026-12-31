/**
 * The tools over the map while a project's map drawing is drawn on it
 * (element-tools.ts), in place of those for its line: one to pick with, one
 * for each kind of element, and what's put in ready-made; then the drawing's
 * own steps back and on, and the way back to the line. Under them, what the
 * tool in hand draws, by its picture.
 */
import { type ReactNode, useEffect, useRef } from "react";
import { Circle, Layers2, MousePointer2, PenTool, Pentagon, RectangleHorizontal, Redo2, Route, Shapes, Slash, Spline, TreeDeciduous, Undo2 } from "lucide-react";
import { cx } from "../lib/cn";
import type { DrawingEdited, DrawingTool, ToolKinds } from "../lib/map-drawing/editing";
import { type MapDrawing, type ThingKind, lineInfo, lineKinds, mostAreas, mostLines, mostRoads, mostThings, roadKindNames, roadKinds, surfaceNames, surfaces, thingInfo, thingKinds } from "../lib/map-drawing/model";
import { crossesStreets, placedStampKinds, placedStamps } from "../lib/map-drawing/placing";
import { button, iconFrame, iconHover, kindSwatch, kindTile, stampSwatch, stampTile } from "../lib/ui";
import { LinePicture, RoadPicture, StampPicture, SurfacePicture, ThingPicture } from "./element-pictures";
import { SegmentedChoice } from "./segmented-choice";
import { ChipScroller } from "./status-key";
import { TraceBar, TraceShown } from "./trace-bar";
import { traceState, useTrace } from "./trace-store";

const size = "size-9 rounded-lg pointer-coarse:size-11";
const toolLook = cx(iconFrame, iconHover, "aria-pressed:bg-ink/[0.08] aria-pressed:text-ink", "h-9 gap-1.5 rounded-lg text-xs whitespace-nowrap pointer-coarse:h-11");
/** On their own, and across a phone's row, which they share. */
const [ownWidth, shared] = ["min-w-9 px-2 pointer-coarse:min-w-11", "max-w-14 min-w-0 flex-1"];
const Line = () => <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true" />;

const tools: { tool?: DrawingTool; name: string; Icon: typeof Route; hint: string; full?: (drawing: MapDrawing) => boolean }[] = [
  { name: "Velg", Icon: MousePointer2, hint: "Velg og flytt" },
  { tool: "road", name: "Vei", Icon: Route, hint: "Tegn en vei", full: ({ roads }) => roads.length >= mostRoads },
  { tool: "ramp", name: "Rampe", Icon: Spline, hint: "Rampe mellom to veier", full: ({ roads }) => roads.length < 2 || roads.length >= mostRoads },
  { tool: "area", name: "Flate", Icon: Pentagon, hint: "Tegn en flate", full: ({ areas = [] }) => areas.length >= mostAreas },
  { tool: "line", name: "Linje", Icon: Slash, hint: "Tegn en linje", full: ({ lines = [] }) => lines.length >= mostLines },
  { tool: "thing", name: "Ting", Icon: TreeDeciduous, hint: "Sett ut trær, benker og biler", full: ({ things = [] }) => things.length >= mostThings },
  { tool: "stamp", name: "Sett inn", Icon: Shapes, hint: "Sett inn et ferdig kryss, en plass eller en holdeplass" },
  { tool: "trace", name: "Underlag", Icon: Layers2, hint: "Legg en plantegning under, og tegn over den" },
];

/** The tools side by side. `spread`: across a phone's row, each its icon alone. */
export function ElementTools({ edited: { drawing, tool, take }, spread = false }: { edited: DrawingEdited; spread?: boolean }) {
  return (
    <div className={cx("flex items-center gap-0.5", spread && "w-full justify-between")} role="group" aria-label="Tegn">
      {tools.map(({ tool: one, name, Icon, hint, full }) => (
        <button
          key={name}
          type="button"
          className={cx(toolLook, spread ? shared : ownWidth)}
          aria-pressed={tool === one}
          aria-label={name}
          data-tooltip={hint}
          disabled={full?.(drawing)}
          onClick={() => take(tool === one ? undefined : one)}
          data-element-tool={one ?? "pick"}
        >
          <Icon size={16} aria-hidden="true" />
          {!spread && <span className={cx(tool !== one && "max-[1360px]:hidden")}>{name}</span>}
        </button>
      ))}
    </div>
  );
}

/** The drawing's steps back and on, and the way out: of the tool in hand first. `named`: with that one's name before them, where the tools are icons alone. */
export function ElementSteps({ edited: { projectId, tool, take, undo, done }, named = false, larger, onDone = done }: { edited: DrawingEdited; named?: boolean; /** The way to a larger map, where it's a small one. */ larger?: ReactNode; onDone?: () => void }) {
  return (
    <div className="ml-auto flex items-center gap-0.5 data-named:w-full" data-named={named || undefined}>
      {named && <span className="mr-auto pl-1 text-ui font-medium text-ink">{tools.find((one) => one.tool === tool)?.name}</span>}
      <TraceShown projectId={projectId} className={cx(iconFrame, iconHover, size)} />
      <button type="button" className={cx(iconFrame, iconHover, size)} disabled={!undo.canUndo} onClick={undo.undo} aria-label="Angre" data-tooltip="Angre">
        <Undo2 size={18} aria-hidden="true" />
      </button>
      <button type="button" className={cx(iconFrame, iconHover, size)} disabled={!undo.canRedo} onClick={undo.redo} aria-label="Gjør om" data-tooltip="Gjør om">
        <Redo2 size={18} aria-hidden="true" />
      </button>
      <Line />
      <button type="button" className={button("border border-border-strong bg-surface text-ink hover:bg-surface-muted", "min-h-8 rounded-lg px-3 text-xs pointer-coarse:min-h-10")} onClick={() => (tool ? take() : onDone())} data-elements-done>
        Ferdig
      </button>
      {larger}
    </div>
  );
}

type Tile = { value: string; name: string; picture: ReactNode };
const roadTiles = roadKinds.map((kind): Tile => ({ value: kind, name: roadKindNames[kind], picture: <RoadPicture kind={kind} /> }));
const surfaceTiles = surfaces.map((surface): Tile => ({ value: surface, name: surfaceNames[surface], picture: <SurfacePicture surface={surface} /> }));
const lineTiles = lineKinds.map((kind): Tile => ({ value: kind, name: lineInfo[kind].name, picture: <LinePicture kind={kind} /> }));
/** Those whose names are too long for a tile. */
const short: Partial<Record<ThingKind, string>> = { "ahead-left": "Fram og venstre", "ahead-right": "Fram og høyre" };
const thingTiles = thingKinds.map((kind): Tile => ({ value: kind, name: short[kind] ?? thingInfo[kind].name, picture: <ThingPicture kind={kind} /> }));
const stampTiles = placedStampKinds.map((kind): Tile => ({ value: kind, name: placedStamps[kind], picture: <StampPicture kind={kind} /> }));
const tilesOf: Record<keyof ToolKinds, { label: string; tiles: Tile[] }> = {
  road: { label: "Slags vei", tiles: roadTiles },
  area: { label: "Slags flate", tiles: surfaceTiles },
  line: { label: "Slags linje", tiles: lineTiles },
  thing: { label: "Slags ting", tiles: thingTiles },
  stamp: { label: "Sett inn", tiles: stampTiles },
};

const shapeIcon = { size: 16, "aria-hidden": true } as const;
const areaShapes = [
  { value: "points", name: "Hjørne for hjørne", tooltip: "Hjørne for hjørne", text: <PenTool {...shapeIcon} /> },
  { value: "rectangle", name: "Rektangel", tooltip: "Rektangel", text: <RectangleHorizontal {...shapeIcon} /> },
  { value: "circle", name: "Sirkel", tooltip: "Sirkel", text: <Circle {...shapeIcon} /> },
] as const;

/** What the tool in hand draws, the one chosen in sight; none for a ramp, which is as the roads it's between, and what's laid under it all for "Underlag". */
export function ElementKinds({ edited }: { edited: DrawingEdited }) {
  const { tool, kinds, take } = edited;
  const row = useRef<HTMLDivElement>(null);
  const chosen = tool && tool !== "ramp" && tool !== "trace" ? kinds[tool] : undefined;
  useEffect(() => {
    row.current?.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [tool, chosen]);
  if (tool === "trace") return <TraceBar edited={edited} />;
  if (!tool || tool === "ramp") return null;
  const { label, tiles } = tilesOf[tool];
  const stamps = tool === "stamp";
  const kindsRow = (
    <div ref={row} className="min-w-0 flex-1" role="radiogroup" aria-label={label} data-element-kinds={tool}>
      <ChipScroller key={tool} label={label} bleed="px-1 py-0.5">
        {tiles.map(({ value, name, picture }, i) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={value === chosen}
            tabIndex={value === chosen ? 0 : -1}
            className={stamps ? stampTile : kindTile}
            onClick={() => take(tool, value as never)}
            onKeyDown={(event) => {
              const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
              if (!step) return;
              event.preventDefault();
              const next = (i + step + tiles.length) % tiles.length;
              take(tool, tiles[next].value as never);
              event.currentTarget.parentElement?.querySelectorAll<HTMLElement>("[role=radio]")[next]?.focus();
            }}
            data-element-kind={value}
          >
            <span className={stamps ? stampSwatch : kindSwatch}>{picture}</span>
            <span className="line-clamp-2 w-full leading-3.5 text-balance">{name}</span>
          </button>
        ))}
      </ChipScroller>
    </div>
  );
  if (tool !== "area") return kindsRow;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <SegmentedChoice label="Tegnemåte" options={areaShapes} value={edited.areaShape} onChange={edited.shapeArea} className="px-2.5 pointer-coarse:px-3" />
      {kindsRow}
    </div>
  );
}

/** What the map's presses do now, for a mouse, and for a finger. */
export function elementHint({ projectId, tool, kinds, areaShape, picked, street, said, drawing }: DrawingEdited): { hint: string; touch: string } {
  if (said) return { hint: said, touch: said };
  if (tool === "trace") {
    const { trace } = traceState(projectId);
    if (!trace) return { hint: "Legg planens tegning under kartet, og tegn over den", touch: "Legg planens tegning under kartet, og tegn over den" };
    if (trace.pins.length > 2) return { hint: "Flere nåler jevner ut det som bommer · Delete: fjern den valgte", touch: "Flere nåler jevner ut det som bommer" };
    if (trace.pins.length === 2) return { hint: "Ligger den riktig? Velg et verktøy og tegn over den, eller fest den i ett punkt til", touch: "Ligger den riktig? Velg et verktøy og tegn over den" };
    if (trace.pins.length === 1) return { hint: "Ett sted til, langt fra det første, så stemmer retning og størrelse også", touch: "Ett sted til, langt fra det første, så stemmer størrelsen også" };
    if (trace.byGrid) return { hint: "Den ligger etter sine egne koordinater: velg et verktøy og tegn over den", touch: "Den ligger etter sine egne koordinater: velg et verktøy og tegn over den" };
    return { hint: "Klikk et sted du kjenner igjen i planen, og dra nåla dit det ligger i kartet", touch: "Trykk på et sted du kjenner igjen i planen, og dra nåla dit det ligger" };
  }
  if (tool === "road") return { hint: "Klikk der veien går · Enter: ferdig · Shift: steg på 15°", touch: "Trykk der veien går, og på siste punkt når den er ferdig" };
  if (tool === "ramp") return { hint: "Klikk på veien den går fra, så den den går til", touch: "Trykk på veien den går fra, så den den går til" };
  if (tool === "area" && areaShape === "rectangle") return { hint: "Klikk to hjørner på skrå for hverandre · Alt: rett mot nord", touch: "Trykk på to hjørner på skrå for hverandre" };
  if (tool === "area" && areaShape === "circle") return { hint: "Klikk midten, så kanten", touch: "Trykk på midten, så på kanten" };
  if (tool === "area") return { hint: "Klikk hjørnene · Enter eller første hjørne: ferdig · Alt: tegn fritt", touch: "Trykk hjørnene, og på det første når den er ferdig" };
  if (tool === "line" && crossesStreets(kinds.line)) return { hint: "Klikk på gata den går over, eller der den begynner · Alt: tegn fritt", touch: "Trykk på gata den går over" };
  if (tool === "line") return { hint: "Klikk der linjen går · Enter: ferdig · Alt: tegn fritt", touch: "Trykk der linjen går, og på siste punkt når den er ferdig" };
  if (tool === "thing") return { hint: "Klikk der den står · Esc: ferdig", touch: "Trykk der den står" };
  if (tool === "stamp") return { hint: "Klikk i gata eller krysset der det skal ligge", touch: "Trykk i gata eller krysset der det skal ligge" };
  if (picked.point !== undefined) return { hint: "Dra punktet · Alt og piltastene: flytt en meter · Delete: fjern det", touch: "Dra punktet dit det skal" };
  if (picked.ids.length > 1) return { hint: "Dra for å flytte alt sammen, eller håndtaket for å snu det", touch: "Dra for å flytte alt sammen, eller håndtaket for å snu det" };
  if (picked.ids.length && drawing.roads.some(({ id }) => id === picked.ids[0])) return { hint: "Dra et punkt for å flytte veien · Delete: fjern den", touch: "Dra et punkt for å flytte veien" };
  if (picked.ids.length) return { hint: "Dra for å flytte · Ctrl D: lag en til · Delete: fjern", touch: "Dra for å flytte" };
  if (street) return { hint: "Delete: ta den bort", touch: "En av dagens gater" };
  return { hint: "Klikk på noe for å endre det · Shift: velg flere", touch: "Trykk på noe for å endre det" };
}
export function ElementHint({ edited }: { edited: DrawingEdited }) {
  // What "Underlag" says is by how it lies.
  useTrace(edited.projectId);
  const { hint, touch } = elementHint(edited);
  return (
    <span className={cx(edited.said && "text-warning")}>
      <span className="pointer-coarse:hidden">{hint}</span>
      <span className="hidden pointer-coarse:inline">{touch}</span>
    </span>
  );
}
