/**
 * What's taken hold of on an intersection's drawing as it's edited, laid
 * over it: a knob on each arm to pick it or turn it round the middle, a
 * dashed one where another arm could go, each crossing to paint or take
 * off, and its corners' radius or its island's as a measure to pull.
 */
import { type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, useId, useMemo, useRef, useState } from "react";
import { ChevronsLeftRight, Plus } from "lucide-react";
import { type JunctionArm, type JunctionLayout, islandRange, mostArms, radiusRange, sideOf } from "../lib/junction";
import { newArm, openings, steppedTo, turnedTo } from "../lib/junction-edit";
import { type Handles, directionOf, handlesOf, zebraDepth } from "../lib/junction-geometry";
import { cx } from "../lib/cn";
import { metres } from "../lib/street";
import { type W, bearingsApart } from "../lib/street-line";
import { armKnob, armOpening, crossingSpot, drawnMeasure, drawnMeasureHeld, measureHandle } from "../lib/ui";
import { type Laid, armEdge } from "./junction-drawing";
import { useLetGo } from "./use-let-go";

/** An arm as it's called: "Toftes gate, nord". */
export const called = (arm: Pick<JunctionArm, "name" | "bearing">) => (arm.name ? `${arm.name}, ${sideOf(arm.bearing).toLowerCase()}` : sideOf(arm.bearing));

/** How far the pointer goes before a press is a drag, and how far in from the edge knobs stand, in pixels. */
const slop = 4;
const inset = 24;
const degrees = 180 / Math.PI;

/** What's held as it's pulled: an arm, or the corners' or the island's measure. */
type Part = "radius" | "island" | { arm: string };
type Hold = { part: Part; x: number; y: number; middle: W; moved: boolean };

export function JunctionTools({
  layout,
  shown,
  laid,
  ways,
  close,
  picked,
  onPick,
  onLayout,
  onLive,
}: {
  layout: JunctionLayout;
  /** As the drawing shows it, on its way to the layout or in a hand. */
  shown: JunctionLayout;
  laid: Laid;
  /** The ways a street runs from here that an arm settles on as it's turned to it: the project's line, and the arm itself today. */
  ways: (arm: string) => readonly number[];
  /** It shows one arm, close: what's the whole junction's is away. */
  close: boolean;
  picked?: string;
  onPick: (arm: string | undefined) => void;
  onLayout: (layout: JunctionLayout) => void;
  /** The layout as a hand holds a part of it; none as it's let go. */
  onLive: (layout: JunctionLayout | undefined) => void;
}) {
  const [held, setHeld] = useState<{ part: Part; layout: JunctionLayout }>();
  const drag = useRef<Hold>(null);
  // A press that ended a drag isn't one on what was dragged.
  const dragged = useRef(false);
  const handles = useMemo(() => handlesOf(shown), [shown]);

  const turned = (id: string, bearing: number): JunctionLayout => ({ ...layout, arms: layout.arms.map((arm) => (arm.id === id ? { ...arm, bearing: turnedTo(layout.arms, id, bearing, ways(id)) } : arm)) });
  /** The layout with a part pulled to a place, in metres from the middle. */
  const pulled = (part: Part, [x, y]: W): JunctionLayout => {
    // Too near the middle to tell the way.
    if (typeof part === "object") return Math.hypot(x, y) * laid.scale < 12 ? (held?.layout ?? layout) : turned(part.arm, Math.atan2(x, -y) * degrees);
    if (part === "island") return { ...layout, island: within(Math.hypot(x, y), islandRange) };
    const { corner } = handlesOf(layout);
    return corner ? { ...layout, radius: within(((x - corner.at[0]) * corner.dir[0] + (y - corner.at[1]) * corner.dir[1]) / corner.perRadius, radiusRange) } : layout;
  };
  const begin = (event: ReactPointerEvent<HTMLElement>, part: Part) => {
    if (event.button !== 0) return;
    dragged.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    const box = event.currentTarget.closest("[data-junction-tools]")!.getBoundingClientRect();
    const [left, top] = laid.place([0, 0]);
    drag.current = { part, x: event.clientX, y: event.clientY, middle: [box.left + left, box.top + top], moved: false };
  };
  const follow = (event: ReactPointerEvent) => {
    const at = drag.current;
    if (!at || (!at.moved && Math.hypot(event.clientX - at.x, event.clientY - at.y) < slop)) return;
    if (!at.moved && typeof at.part === "object") onPick(at.part.arm);
    at.moved = true;
    const next = pulled(at.part, [(event.clientX - at.middle[0]) / laid.scale, (event.clientY - at.middle[1]) / laid.scale]);
    setHeld({ part: at.part, layout: next });
    onLive(next);
  };
  const drop = (keep: boolean) => {
    const moved = drag.current?.moved;
    drag.current = null;
    if (!moved) return;
    dragged.current = true;
    setHeld(undefined);
    onLive(undefined);
    if (keep && held) onLayout(held.layout);
  };

  const root = useRef<HTMLDivElement>(null);
  useLetGo(picked !== undefined, () => {
    root.current?.querySelector<HTMLElement>('[data-arm-knob][aria-pressed="true"]')?.focus();
    onPick(undefined);
  });
  useLetGo(Boolean(held), () => drop(false));

  const measured = typeof held?.part === "string";
  const arm = typeof held?.part === "object" ? held.part.arm : undefined;
  const turning = shown.arms.find(({ id }) => id === arm);
  return (
    <div className="pointer-events-none absolute inset-0 [&_button]:pointer-events-auto [&_[data-measure]]:pointer-events-auto" ref={root} data-junction-tools>
      {turning && <Straight layout={shown} arm={turning} ways={ways(turning.id)} laid={laid} />}
      {!held && handles.crossings.map((spot) => <CrossingSpot key={spot.arm} spot={spot} layout={layout} shown={shown} laid={laid} onLayout={onLayout} />)}
      {!held && !close && layout.arms.length < mostArms && <Openings layout={layout} laid={laid} onPick={onPick} onLayout={onLayout} />}
      {!close && (!held || measured) && (
        <Measure
          handles={handles}
          layout={shown}
          laid={laid}
          held={measured}
          onPointerDown={(event) => begin(event, layout.form === "roundabout" ? "island" : "radius")}
          onPointerMove={follow}
          onPointerUp={() => drop(true)}
          onPointerCancel={() => drop(false)}
        />
      )}
      <Knobs
        arms={shown.arms}
        laid={laid}
        picked={picked}
        turning={turning}
        onPointerDown={(event, id) => begin(event, { arm: id })}
        onPointerMove={follow}
        onPointerUp={() => drop(true)}
        onPointerCancel={() => drop(false)}
        onPress={(id) => {
          if (!dragged.current) onPick(id === picked ? undefined : id);
          dragged.current = false;
        }}
        onPick={onPick}
        // From where it's to be, not where it shows on its way there.
        onTurn={(id, by) => onLayout({ ...layout, arms: layout.arms.map((arm) => (arm.id === id ? { ...arm, bearing: steppedTo(layout.arms, id, by, ways(id)) } : arm)) })}
        onRemove={layout.arms.length > 2 ? (id) => onLayout({ ...layout, arms: layout.arms.filter((arm) => arm.id !== id) }) : undefined}
      />
    </div>
  );
}

/** A length by half metres, in its range. */
const within = (value: number, { min, max }: { min: number; max: number }) => Math.min(max, Math.max(min, Math.round(value * 2) / 2));
const px = ([left, top]: W) => ({ left, top });

/** While an arm lies as a street already runs, that way out; straight across from another, the line the two make. */
function Straight({ layout, arm, ways, laid }: { layout: JunctionLayout; arm: JunctionArm; ways: readonly number[]; laid: Laid }) {
  const straight = layout.arms.some((other) => other.id !== arm.id && bearingsApart(other.bearing, arm.bearing) > 179.5);
  if (!straight && !ways.some((way) => bearingsApart(way, arm.bearing) < 0.5)) return null;
  const [x, y] = directionOf(arm.bearing);
  const [left, top] = laid.place([0, 0]);
  const far = 2 * (laid.width + laid.height);
  const back = straight ? far : 0;
  return (
    <svg className="absolute inset-0 size-full" aria-hidden="true">
      <line
        className="stroke-accent"
        strokeWidth={1.5}
        strokeDasharray="5 4"
        x1={left - x * back}
        y1={top - y * back}
        x2={left + x * far}
        y2={top + y * far}
      />
    </svg>
  );
}

/** An arm's crossing, or where it would be. The same is a checkbox among the arm's fields, for the keyboard. */
function CrossingSpot({ spot: { arm: id, from, left, right }, layout, shown, laid, onLayout }: { spot: Handles["crossings"][number]; layout: JunctionLayout; shown: JunctionLayout; laid: Laid; onLayout: (layout: JunctionLayout) => void }) {
  const arm = shown.arms.find((one) => one.id === id);
  if (!arm) return null;
  const [dx, dy] = directionOf(arm.bearing);
  const out = from + zebraDepth / 2;
  const on = Boolean(layout.arms.find((one) => one.id === id)?.crossing);
  return (
    <button
      type="button"
      className={crossingSpot}
      style={{ ...px(laid.place([dx * out, dy * out])), width: (left + right) * laid.scale, height: zebraDepth * laid.scale, transform: `rotate(${arm.bearing}deg)` }}
      tabIndex={-1}
      aria-hidden="true"
      aria-pressed={on}
      data-tooltip={on ? "Fjern gangfeltet" : "Gangfelt"}
      data-crossing-spot={sideOf(arm.bearing)}
      onClick={() => onLayout({ ...layout, arms: layout.arms.map((one) => (one.id === id ? { ...one, crossing: on ? undefined : true } : one)) })}
    />
  );
}

/** Where one more arm could go: its street shown faintly under the pointer, there as it's pressed. */
function Openings({ layout, laid, onPick, onLayout }: { layout: JunctionLayout; laid: Laid; onPick: (arm: string) => void; onLayout: (layout: JunctionLayout) => void }) {
  return openings(layout).map(({ bearing, lanes, name }) => {
    const dir = directionOf(bearing);
    const edge = armEdge(dir, laid);
    const out = edge - inset / laid.scale;
    const width = newArmWidth(lanes) * laid.scale;
    // From where it would leave the middle to the edge.
    const length = Math.max(0, edge * laid.scale * 0.62);
    const mid = edge - length / laid.scale / 2;
    return (
      <div key={bearing} className="contents">
        <button
          type="button"
          className={armOpening}
          style={px(laid.place([dir[0] * out, dir[1] * out]))}
          aria-label={`Ny arm mot ${sideOf(bearing).toLowerCase()}`}
          data-tooltip="Ny arm"
          data-add-arm
          onClick={() => {
            const arm = newArm(bearing, lanes, name);
            onLayout({ ...layout, arms: [...layout.arms, arm] });
            onPick(arm.id);
          }}
        >
          <Plus size={14} aria-hidden="true" />
        </button>
        <span
          className="absolute -translate-1/2 rounded-sm border border-dashed border-transparent peer-hover:border-accent/50 peer-hover:bg-accent/10 peer-focus-visible:border-accent/50 peer-focus-visible:bg-accent/10"
          style={{ ...px(laid.place([dir[0] * mid, dir[1] * mid])), width, height: length, transform: `rotate(${bearing}deg)` }}
          aria-hidden="true"
        />
      </div>
    );
  });
}
const newArmWidth = (lanes: JunctionArm["lanes"] = newArm(0).lanes) => lanes.reduce((sum, { width }) => sum + width, 0);

/**
 * The corners' radius as a plan writes it, from where a corner is rounded
 * about to its kerb, or the island's from the middle: "R 6", its dot pulled
 * in or out. The fields have the same as a number, for the keyboard.
 */
function Measure({
  handles: { corner },
  layout,
  laid,
  held,
  ...dragging
}: {
  handles: Handles;
  layout: JunctionLayout;
  laid: Laid;
  held: boolean;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
}) {
  const round = layout.form === "roundabout";
  if (!round && !corner) return null;
  const radius = round ? (layout.island ?? 8) : layout.radius;
  // From the kerb to the dot: outward from the middle to the island's edge, else in to where the corner turns about.
  const dir = round ? directionOf(135) : corner!.dir;
  const centre: W = round ? [0, 0] : [corner!.at[0] + dir[0] * radius * corner!.perRadius, corner!.at[1] + dir[1] * radius * corner!.perRadius];
  const kerb: W = round ? [dir[0] * radius, dir[1] * radius] : [centre[0] - dir[0] * radius, centre[1] - dir[1] * radius];
  const [from, to] = [laid.place(round ? centre : kerb), laid.place(round ? kerb : centre)];
  const cursor = ["ns-resize", "nesw-resize", "ew-resize", "nwse-resize"][Math.round(((((Math.atan2(dir[0], -dir[1]) * degrees) % 180) + 180) % 180) / 45) % 4];
  return (
    <>
      <svg className="absolute inset-0 size-full" aria-hidden="true">
        <line className="stroke-ink" strokeWidth={1} x1={from[0]} y1={from[1]} x2={to[0]} y2={to[1]} />
      </svg>
      <span className={held ? drawnMeasureHeld : drawnMeasure} style={{ left: to[0] + 9, top: to[1] - 8 }} aria-hidden="true">
        R {metres(radius, 1)}
      </span>
      <span className={measureHandle} style={{ ...px(to), cursor }} data-measure={round ? "island" : "radius"} {...dragging} />
    </>
  );
}

/**
 * A knob on each arm: pressed it picks the arm, dragged it turns it round
 * the middle. From the keyboard, the arrows go from arm to arm, clockwise
 * and back; with Alt they turn the one in focus, and Delete takes it out.
 */
function Knobs({
  arms,
  laid,
  picked,
  turning,
  onPointerDown,
  onPress,
  onPick,
  onTurn,
  onRemove,
  ...dragging
}: {
  arms: readonly JunctionArm[];
  laid: Laid;
  picked?: string;
  turning?: JunctionArm;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>, arm: string) => void;
  onPointerMove: (event: ReactPointerEvent) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onPress: (arm: string) => void;
  onPick: (arm: string | undefined) => void;
  onTurn: (arm: string, by: number) => void;
  onRemove?: (arm: string) => void;
}) {
  const hint = useId();
  const knobs = useRef(new Map<string, HTMLButtonElement>());
  const ordered = [...arms].sort((a, b) => a.bearing - b.bearing);
  const first = ordered.find((arm) => arm.id === picked)?.id ?? ordered[0]?.id;
  const press = (event: ReactKeyboardEvent, arm: JunctionArm) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key] ?? 0;
    const beside = ordered[(ordered.indexOf(arm) + (step || -1) + ordered.length) % ordered.length];
    if (event.key === "Delete" || event.key === "Backspace") {
      if (!onRemove) return;
      onRemove(arm.id);
      onPick(undefined);
      requestAnimationFrame(() => knobs.current.get(beside.id)?.focus());
    } else if (!step) return;
    else if (event.altKey) onTurn(arm.id, step * 5);
    else {
      if (picked !== undefined) onPick(beside.id);
      knobs.current.get(beside.id)?.focus();
    }
    event.preventDefault();
  };
  return (
    <div role="group" aria-label="Armer med klokka fra nord" aria-describedby={hint}>
      {ordered.map((arm) => {
        const dir = directionOf(arm.bearing);
        const out = armEdge(dir, laid) - inset / laid.scale;
        const at = laid.place([dir[0] * out, dir[1] * out]);
        return (
          <div key={arm.id} className="contents">
            <button
              ref={(element) => {
                if (element) knobs.current.set(arm.id, element);
                else knobs.current.delete(arm.id);
              }}
              type="button"
              // Out of a close view it's still gone to by the arrows, which brings it in.
              className={cx(armKnob, out * laid.scale < inset && "pointer-events-none opacity-0")}
              style={px(at)}
              aria-pressed={arm.id === picked}
              aria-label={called(arm)}
              data-arm-knob={sideOf(arm.bearing)}
              tabIndex={arm.id === first ? 0 : -1}
              onPointerDown={(event) => onPointerDown(event, arm.id)}
              {...dragging}
              onClick={() => onPress(arm.id)}
              onKeyDown={(event) => press(event, arm)}
            >
              {/* It goes round the middle. */}
              <ChevronsLeftRight size={14} style={{ transform: `rotate(${arm.bearing}deg)` }} aria-hidden="true" />
            </button>
            {turning?.id === arm.id && (
              // Inward from the knob, clear of the hand.
              <span className={drawnMeasureHeld} style={{ ...px([at[0] - dir[0] * 40, at[1] - dir[1] * 40]), transform: "translate(-50%, -50%)" }} aria-hidden="true">
                {Math.round(arm.bearing)}°
              </span>
            )}
          </div>
        );
      })}
      <p id={hint} className="sr-only">
        Piltastene går fra arm til arm. Med Alt dreier de armen, og Delete fjerner den.
      </p>
    </div>
  );
}
