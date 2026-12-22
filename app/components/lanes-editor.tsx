/**
 * A street's strips edited as they're drawn (street-section.tsx): a
 * section's layout, or an intersection's arm. A strip pressed is picked,
 * dragged along the street's width it changes places, and its edges drag it
 * wider or narrower; under the drawing, the strip picked gets its kind,
 * width, way and what else it has, and "Nytt felt" unfolds a row of strips
 * to put in (strip-tiles.tsx).
 */
import { type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, useId, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Copy, Plus, SquareSplitHorizontal, Trash2 } from "lucide-react";
import { cx } from "../lib/cn";
import { type NewStrip, evened, isEven, movedLane, pulledEdge, withKind, withNew, withNewAt } from "../lib/lanes-edit";
import { type Lane, type LaneKind, cleanLane, kindInfo, kindLabel, laneKinds, totalWidth, widthText } from "../lib/street";
import { checkChip, addChip, edgeTool, smallTool, smallToolDanger, stripCell, stripHandle } from "../lib/ui";
import { CheckBox } from "./check-box";
import ChoiceSelect from "./choice-select";
import { SegmentedChoice } from "./segmented-choice";
import { MetresField } from "./street-fields";
import { type Drawn, type Hold, LayoutDrawing, directionText } from "./street-section";
import { groundSwatch } from "./street-strips";
import { StripTiles } from "./strip-tiles";
import { useLetGo } from "./use-let-go";

/** As many strips as a layout may have (community-rules.ts). */
const mostLanes = 40;

const swatch = (kind: LaneKind) => cx("size-3 rounded-sm ring-1 ring-ink/10 ring-inset", groundSwatch[kind]);
const kindOptions = laneKinds.map((kind) => ({
  value: kind,
  label: kindLabel({ kind }),
  mark: swatch(kind),
}));

/** What the drawing shows in place of the street's strips: one carried in among them, or what a tool would make, faint. */
type Shown = { lanes: Lane[]; index?: number; faint?: boolean };

/** `bearing` is the way they're looked along, for their ways by the compass; `more` goes beside "Nytt felt", while none is picked. */
export function LanesEditor({
  lanes,
  bearing,
  today,
  building = false,
  onLanes,
  more,
}: {
  lanes: Lane[];
  bearing?: number;
  /** How wide the street is today, in metres, where it's known. */
  today?: number;
  /** The street's built from nothing: the row of new strips is open. */
  building?: boolean;
  /** `kind` names a change that goes on, as typing does. */
  onLanes: (lanes: Lane[], kind?: string) => void;
  more?: ReactNode;
}) {
  const [pick, setPicked] = useState<number>();
  // A layout put back as it was may have fewer.
  const picked = pick === undefined || pick >= lanes.length ? undefined : pick;
  // As a strip is dragged, before it's let go.
  const [live, setLive] = useState<{ lanes: Lane[]; index: number }>();
  const [shown, setShown] = useState<Shown>();
  // The street's width as the row of new strips was opened.
  const [addingTo, setAddingTo] = useState<number | undefined>(() => (building ? totalWidth(lanes) : undefined));
  const adding = addingTo !== undefined;
  const root = useRef<HTMLDivElement>(null);
  /** Where a strip carried from the row may be put: the drawing, and the middles of the strips in it. */
  const places = useRef<{ box: DOMRect; middles: number[] }>(null);
  const lane = live ? live.lanes[live.index] : picked === undefined ? undefined : lanes[picked];
  const full = lanes.length >= mostLanes;
  useLetGo(adding, () => setAddingTo(undefined));

  const set = (next: Lane[], pick?: number, kind?: string) => {
    setShown(undefined);
    onLanes(next, kind);
    setPicked(pick === undefined || !next.length ? undefined : Math.min(pick, next.length - 1));
  };
  const change = (patch: Partial<Lane>, kind?: string) => {
    if (!lane || picked === undefined) return;
    const dir = patch.dir ?? lane.dir ?? (picked < (lanes.length - 1) / 2 ? "backward" : "forward");
    set(
      patch.kind && patch.kind !== lane.kind ? withKind(lanes, picked, patch.kind, dir) : lanes.map((one, i) => (i === picked ? cleanLane({ ...one, ...patch, dir }) : one)),
      picked,
      kind && `${kind} ${picked}`,
    );
  };
  const move = (from: number, to: number) => {
    if (to >= 0 && to < lanes.length) set(movedLane(lanes, from, to), to);
  };
  const remove = (at: number) =>
    set(
      lanes.filter((_, i) => i !== at),
      Math.max(0, at - 1),
    );
  const put = (strip: NewStrip) => {
    const made = withNew(lanes, strip);
    set(made.lanes, made.at);
  };
  const carry = (strip: NewStrip, x: number, y: number) => {
    if (!places.current) {
      const drawn = root.current!.querySelector("[data-strips]");
      if (!drawn) return;
      places.current = {
        box: drawn.getBoundingClientRect(),
        middles: [...drawn.querySelectorAll("button[data-strip]")].map((one) => one.getBoundingClientRect()).map(({ left, width }) => left + width / 2),
      };
    }
    const { box, middles } = places.current;
    const at = middles.filter((middle) => middle < x).length;
    setShown(y > box.top - 24 && y < box.bottom && x > box.left - 24 && x < box.right + 24 ? { lanes: withNewAt(lanes, strip, at), index: at } : undefined);
  };
  const letGo = (keep: boolean) => {
    places.current = null;
    if (keep && shown) set(shown.lanes, shown.index);
    else setShown(undefined);
  };
  const openRow = () => setAddingTo(adding ? undefined : totalWidth(lanes));
  const even = !isEven(lanes) && (
    <EvenTool
      onOver={(over) => setShown(over ? { lanes: evened(lanes, picked).lanes, faint: true } : undefined)}
      onPress={() => {
        const made = evened(lanes, picked);
        set(made.lanes, picked === undefined ? undefined : made.picked);
      }}
    />
  );

  return (
    <div ref={root} className="space-y-3">
      {lanes.length > 0 && (
        <StripEditor lanes={lanes} bearing={bearing} today={today} roomFrom={addingTo} picked={picked} shown={shown} onPick={setPicked} onLive={setLive} onLanes={set} onMove={move} onRemove={remove} />
      )}
      {adding && <StripTiles full={full} onPut={put} onCarry={carry} onDrop={letGo} />}
      {lane && picked !== undefined ? (
        <LaneFields
          lane={lane}
          bearing={bearing}
          first={picked === 0}
          last={picked === lanes.length - 1}
          full={full}
          adding={adding}
          even={even}
          onChange={change}
          onMove={(step) => move(picked, picked + step)}
          onAdd={openRow}
          onCopy={() => set([...lanes.slice(0, picked + 1), { ...lane }, ...lanes.slice(picked + 1)], picked + 1)}
          onRemove={() => remove(picked)}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className={addChip} disabled={full} aria-expanded={adding} onClick={openRow} data-add-strip>
            <Plus size={12} aria-hidden="true" />
            Nytt felt
          </button>
          {more}
          {even && <span className={cx("ml-auto", edgeTool)}>{even}</span>}
        </div>
      )}
    </div>
  );
}

/** Both sides made alike, what it would make shown while it's pointed at. */
const EvenTool = ({ onOver, onPress }: { onOver: (over: boolean) => void; onPress: () => void }) => (
  <button
    type="button"
    className={smallTool}
    aria-label="Lik på begge sider"
    data-tooltip="Lik på begge sider"
    data-even-sides
    onPointerEnter={(event) => event.pointerType === "mouse" && onOver(true)}
    onPointerLeave={() => onOver(false)}
    onFocus={(event) => event.currentTarget.matches(":focus-visible") && onOver(true)}
    onBlur={() => onOver(false)}
    onClick={onPress}
  >
    <SquareSplitHorizontal size={16} aria-hidden="true" />
  </button>
);

/** A strip under the pointer: its edge dragged, or the strip itself. */
type Drag = { kind: "left" | "right" | "move"; index: number; x: number; lanes: Lane[]; drawn: Drawn; hold: Hold; moved: boolean };
/** How far the pointer goes before a press on a strip is a drag. */
const slop = 6;
/** How far under the ground a strip's width stands in its pill, in pixels. */
const pillsFoot = 24;
/** The least a strip too narrow to press reaches, in pixels. */
const leastReach = 24;
/** Past the drawing's side, with less than so many pixels left of the screen for a hand, the street grows twice as fast. */
const littleRoom = 120;

/**
 * The drawing with its strips as buttons over it. Dragged, a strip's edge
 * makes it wider or narrower by 10 cm steps, the one beside it giving or
 * taking as much; the street's own edges, or any with Alt, change how wide
 * it all is. A strip changes places with the one it's pulled past. The
 * drawing holds its scale and the side away from the edge meanwhile, and
 * what comes of it is the draft's as the pointer lets go. From the keyboard,
 * the arrows go from strip to strip, with Alt they move the one in focus,
 * and Delete takes it out.
 */
function StripEditor({
  lanes,
  bearing,
  today,
  roomFrom,
  picked,
  shown: instead,
  onPick,
  onLive,
  onLanes,
  onMove,
  onRemove,
}: {
  lanes: Lane[];
  bearing?: number;
  today?: number;
  roomFrom?: number;
  picked?: number;
  shown?: Shown;
  onPick: (index: number | undefined) => void;
  /** The layout as it's dragged, and the strip that is; none as it's let go. */
  onLive: (live: { lanes: Lane[]; index: number } | undefined) => void;
  onLanes: (lanes: Lane[], pick: number) => void;
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
}) {
  const hint = useId();
  const [drag, setDrag] = useState<Drag>();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  // A press that ended a drag isn't one on the strip.
  const dragged = useRef(false);
  // Once it's drawn as picked, which has no tooltip: its fields name it.
  const focusStrip = (index: number) => requestAnimationFrame(() => buttons.current[index]?.focus());
  const shown = drag?.lanes ?? instead?.lanes ?? lanes;
  const at = drag ? drag.index : instead ? instead.index : picked;

  const begin = (event: ReactPointerEvent<HTMLElement>, kind: Drag["kind"], index: number, drawn: Drawn) => {
    if (event.button !== 0) return;
    dragged.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    const { scale, base, left, right } = drawn;
    const middle = (right - left) / 2 / scale;
    setDrag({ kind, index, x: event.clientX, lanes, drawn, hold: { scale, base, middle, ...(kind === "left" ? { right } : { left }) }, moved: false });
  };
  const show = (next: Drag) => {
    setDrag(next);
    onLive({ lanes: next.lanes, index: next.index });
  };
  const stop = () => {
    setDrag(undefined);
    onLive(undefined);
  };
  useLetGo(picked !== undefined, () => {
    if (picked !== undefined) focusStrip(picked);
    onPick(undefined);
  });
  // Put back as it was, the press that began it is over.
  useLetGo(Boolean(drag), () => {
    dragged.current = true;
    stop();
  });
  const follow = (event: ReactPointerEvent<HTMLElement>) => {
    if (!drag) return;
    const by = event.clientX - drag.x;
    if (!drag.moved && Math.abs(by) < (drag.kind === "move" ? slop : 1)) return;
    if (drag.kind !== "move") {
      const { drawn, index, kind } = drag;
      const box = event.currentTarget.closest("[data-strips]")!.getBoundingClientRect();
      const past = kind === "right" ? Math.max(0, event.clientX - box.right) : Math.min(0, event.clientX - box.left);
      const outer = event.altKey || !lanes[kind === "right" ? index + 1 : index - 1];
      const tight = (kind === "right" ? window.innerWidth - box.right : box.left) < littleRoom;
      const metres = (by + (outer && tight ? past : 0)) / drawn.scale;
      return show({ ...drag, moved: true, lanes: pulledEdge(lanes, index, kind, metres, event.altKey) });
    }
    // Past the middle of the one beside it, the two change places; the pointer's origin follows the strip.
    const step = by > 0 ? 1 : -1;
    const beside = drag.lanes[drag.index + step];
    if (!beside || Math.abs(by) < (beside.width * drag.hold.scale) / 2) return drag.moved ? undefined : show({ ...drag, moved: true });
    show({ ...drag, moved: true, index: drag.index + step, x: drag.x + step * beside.width * drag.hold.scale, lanes: movedLane(drag.lanes, drag.index, drag.index + step) });
  };
  const drop = () => {
    if (!drag) return;
    stop();
    if (!drag.moved) return;
    dragged.current = true;
    if (JSON.stringify(drag.lanes) !== JSON.stringify(lanes)) onLanes(drag.lanes, drag.index);
  };
  const dragging = { onPointerMove: follow, onPointerUp: drop, onPointerCancel: stop };

  return (
    <div
      role="group"
      aria-label="Felt fra venstre mot høyre"
      aria-describedby={hint}
      className={cx(instead?.faint && "opacity-60")}
      data-strips
      // A press beside them all lets go of the one picked.
      onClick={(event) => !(event.target as Element).closest("button, [data-strip-edge]") && onPick(undefined)}
    >
      <LayoutDrawing
        lanes={shown}
        bearing={bearing}
        today={today}
        roomFrom={roomFrom}
        hold={drag?.moved ? drag.hold : undefined}
        like={instead?.faint ? lanes : undefined}
        picked={at}
        over={(drawn) => (
          <>
            {!instead?.faint && drawn.strips.map(({ index, lane, x, width }) => (
              <button
                key={index}
                ref={(element) => {
                  buttons.current[index] = element;
                }}
                type="button"
                className={cx(stripCell, width < leastReach && "z-1", drag?.moved ? "cursor-grabbing" : "cursor-grab")}
                style={{ left: x, width, height: drawn.base + pillsFoot, "--reach": `${Math.max(0, leastReach - width) / 2}px` } as CSSProperties}
                aria-pressed={index === at}
                aria-label={`${kindLabel(lane)}, ${widthText(lane)}`}
                data-tooltip={drag || index === picked ? undefined : [kindLabel(lane), directionText(lane.dir, bearing)].filter(Boolean).join(" · ")}
                data-strip={lane.kind}
                tabIndex={index === (at ?? 0) ? 0 : -1}
                onPointerDown={(event) => begin(event, "move", index, drawn)}
                {...dragging}
                onClick={() => {
                  if (!dragged.current) onPick(index === picked ? undefined : index);
                  dragged.current = false;
                }}
                onKeyDown={(event) => {
                  const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
                  const next = index + step;
                  if (event.key === "Delete" || event.key === "Backspace") {
                    onRemove(index);
                    // Focus stays among the strips: on the one before, or the new first.
                    focusStrip(Math.max(0, index - 1));
                  } else if (!step) return;
                  else if (next < 0 || next >= lanes.length) return event.preventDefault();
                  else {
                    if (event.altKey) onMove(index, next);
                    else if (picked !== undefined) onPick(next);
                    focusStrip(next);
                  }
                  event.preventDefault();
                }}
              />
            ))}
            {at !== undefined && !instead &&
              drawn.strips
                .filter(({ index }) => index === at)
                .flatMap(({ index, x, width }) =>
                  (["left", "right"] as const).map((edge) => (
                    <span
                      key={edge}
                      className={stripHandle}
                      style={{ left: edge === "left" ? x : x + width, top: drawn.base - 58, height: 60 }}
                      data-strip-edge={edge}
                      onPointerDown={(event) => begin(event, edge, index, drawn)}
                      {...dragging}
                      aria-hidden="true"
                    />
                  )),
                )}
          </>
        )}
      />
      <p id={hint} className="sr-only">
        Piltastene går fra felt til felt. Med Alt flytter de feltet, og Delete fjerner det.
      </p>
    </div>
  );
}

/** Each kind's swatch, on the closed menu as in it. */
const swatches = Object.fromEntries(laneKinds.map((kind) => [kind, <span key={kind} className={cx(swatch(kind), "shrink-0")} aria-hidden="true" />])) as Record<LaneKind, ReactNode>;

function LaneFields({
  lane,
  bearing,
  first,
  last,
  full,
  adding,
  even,
  onChange,
  onMove,
  onAdd,
  onCopy,
  onRemove,
}: {
  lane: Lane;
  bearing?: number;
  first: boolean;
  last: boolean;
  /** As many strips as a section takes. */
  full: boolean;
  /** The row of new strips is open. */
  adding: boolean;
  /** The tool that makes both sides alike, where they aren't. */
  even: ReactNode;
  onChange: (patch: Partial<Lane>, kind?: string) => void;
  onMove: (step: -1 | 1) => void;
  onAdd: () => void;
  onCopy: () => void;
  onRemove: () => void;
}) {
  const info = kindInfo[lane.kind];
  const flags = [
    { key: "rails", label: "Trikk i feltet", on: lane.kind === "car" || lane.kind === "bus" },
    { key: "trees", label: "Trær", on: lane.kind === "green" },
    { key: "shared", label: "Deles med gående", on: lane.kind === "cycleway" },
  ].filter((flag): flag is { key: "rails" | "trees" | "shared"; label: string; on: true } => flag.on);
  return (
    <div className="space-y-2 rounded-xl bg-surface-subtle p-3 ring-1 ring-border ring-inset" data-lane-fields>
      <div className="flex flex-wrap items-center gap-2">
        <ChoiceSelect label="Felt" className="min-w-40 flex-1" icon={swatches[lane.kind]} options={kindOptions} value={lane.kind} onChange={(kind) => onChange({ kind: kind as LaneKind })} />
        <MetresField
          label="Bredde i meter"
          value={lane.width}
          step={0.1}
          min={0.1}
          max={60}
          less={{ name: "Smalere", tooltip: "10 cm smalere" }}
          more={{ name: "Bredere", tooltip: "10 cm bredere" }}
          onChange={(width) => onChange({ width, about: undefined }, "width")}
        />
      </div>
      {(info.directed || flags.length > 0) && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          {info.directed && (
            <SegmentedChoice
              label="Retning"
              options={(["backward", "forward", "both"] as const).map((dir) => ({ value: dir, text: directionText(dir, bearing)?.replace(/^./, (letter) => letter.toUpperCase()) }))}
              value={lane.dir}
              onChange={(dir) => onChange({ dir })}
              className="text-ui"
            />
          )}
          {flags.map(({ key, label }) => (
            <button key={key} type="button" role="checkbox" aria-checked={Boolean(lane[key])} className={checkChip} onClick={() => onChange({ [key]: lane[key] ? undefined : true })}>
              <CheckBox checked={Boolean(lane[key])} />
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center gap-0.5 border-t border-border pt-2">
        <button type="button" className={cx(smallTool, "-ml-2 pointer-coarse:-ml-3")} disabled={first} onClick={() => onMove(-1)} aria-label="Flytt til venstre" data-tooltip="Flytt til venstre">
          <ArrowLeft size={16} aria-hidden="true" />
        </button>
        <button type="button" className={smallTool} disabled={last} onClick={() => onMove(1)} aria-label="Flytt til høyre" data-tooltip="Flytt til høyre">
          <ArrowRight size={16} aria-hidden="true" />
        </button>
        <button type="button" className={smallTool} disabled={full} onClick={onCopy} aria-label="Lag en kopi ved siden av" data-tooltip="Lag en kopi ved siden av">
          <Copy size={16} aria-hidden="true" />
        </button>
        {even}
        <button type="button" className={smallTool} disabled={full} aria-expanded={adding} onClick={onAdd} aria-label="Nytt felt" data-tooltip="Nytt felt" data-add-strip>
          <Plus size={16} aria-hidden="true" />
        </button>
        <button type="button" className={cx(smallToolDanger, "ml-auto", edgeTool)} onClick={onRemove} aria-label="Fjern feltet" data-tooltip="Fjern feltet">
          <Trash2 size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
