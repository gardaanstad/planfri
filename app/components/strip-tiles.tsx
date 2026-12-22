/**
 * The strips a street is built of, in a row under its drawing in the editor:
 * each its figure on its ground, pressed to be put where such ones lie, or
 * carried into the drawing to a place of its own.
 */
import { type PointerEvent as ReactPointerEvent, useRef, useState } from "react";
import { Ellipsis } from "lucide-react";
import type { NewStrip } from "../lib/lanes-edit";
import { kindLabel, newLane } from "../lib/street";
import { stripSwatch, stripSwatchMore, stripTile } from "../lib/ui";
import { ChipScroller } from "./status-key";
import { Occupant, figureHeight } from "./street-figures";
import { groundOf } from "./street-strips";
import { useLetGo } from "./use-let-go";

type Tile = { name: string; strip: NewStrip };
const tile = (strip: NewStrip, name = kindLabel(strip)): Tile => ({ name, strip });
/** The ones a street is mostly made of, from its walls in. */
const usual = [
  tile({ kind: "walk" }),
  tile({ kind: "cycle" }),
  tile({ kind: "cycleway" }),
  tile({ kind: "car" }),
  tile({ kind: "bus" }),
  tile({ kind: "tram" }, "Trikk"),
  tile({ kind: "parking" }),
  tile({ kind: "green", trees: true }, "Trær"),
];
const rest = [
  tile({ kind: "green" }),
  tile({ kind: "edge" }),
  tile({ kind: "plaza" }),
  tile({ kind: "platform" }),
  tile({ kind: "median" }),
  tile({ kind: "buffer" }),
  tile({ kind: "shoulder" }),
  tile({ kind: "noise" }),
  tile({ kind: "unknown" }),
];

/** A strip's figure on its ground, 40px square, as large as it goes there. */
function Swatch({ strip }: { strip: NewStrip }) {
  const lane = { ...newLane(strip.kind), trees: strip.trees };
  const high = Math.max(2.5, figureHeight(lane) + 0.3);
  const across = high * 1.3;
  return (
    <svg className={stripSwatch} viewBox={`${-across / 2} ${-high} ${across} ${across}`} aria-hidden="true">
      <Occupant lane={lane} width={Math.min(across, lane.width)} seed={0} />
      <rect className={groundOf(lane)} x={-across / 2} y={0} width={across} height={across} />
    </svg>
  );
}

/** How far the pointer goes before a press on a tile carries it. */
const slop = 6;

export function StripTiles({
  full,
  onPut,
  onCarry,
  onDrop,
}: {
  /** As many strips as there may be. */
  full: boolean;
  onPut: (strip: NewStrip) => void;
  /** A strip carried, over a place on the screen. */
  onCarry: (strip: NewStrip, x: number, y: number) => void;
  /** Let go where it is, or put back. */
  onDrop: (keep: boolean) => void;
}) {
  const [all, setAll] = useState(false);
  const from = useRef<{ x: number; y: number; strip: NewStrip; frame: DOMRect }>(null);
  // A press that carried a strip isn't one on its tile.
  const carried = useRef(false);
  const [held, setHeld] = useState<{ strip: NewStrip; left: number; top: number }>();
  const row = useRef<HTMLDivElement>(null);
  const stop = (keep: boolean) => {
    from.current = null;
    if (!held) return;
    setHeld(undefined);
    onDrop(keep);
  };
  useLetGo(Boolean(held), () => stop(false));

  const begin = (event: ReactPointerEvent<HTMLElement>, strip: NewStrip) => {
    carried.current = false;
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    from.current = { x: event.clientX, y: event.clientY, strip, frame: row.current!.getBoundingClientRect() };
  };
  const follow = (event: ReactPointerEvent) => {
    const at = from.current;
    if (!at || (!held && Math.hypot(event.clientX - at.x, event.clientY - at.y) < slop)) return;
    carried.current = true;
    setHeld({ strip: at.strip, left: event.clientX - at.frame.left, top: event.clientY - at.frame.top });
    onCarry(at.strip, event.clientX, event.clientY);
  };
  return (
    <div ref={row} className="relative" data-strip-tiles>
      <ChipScroller label="Nytt felt" bleed="-mx-1 px-1 py-0.5">
        {[...usual, ...(all ? rest : [])].map(({ name, strip }) => (
          <button
            key={name}
            type="button"
            className={stripTile}
            disabled={full}
            data-new-strip={strip.kind}
            onPointerDown={(event) => begin(event, strip)}
            onPointerMove={follow}
            onPointerUp={() => stop(true)}
            onPointerCancel={() => stop(false)}
            onClick={() => {
              if (!carried.current) onPut(strip);
              carried.current = false;
            }}
          >
            <Swatch strip={strip} />
            {name}
          </button>
        ))}
        {!all && (
          <button type="button" className={stripTile} onClick={() => setAll(true)} data-more-strips>
            <span className={stripSwatchMore}>
              <Ellipsis size={16} aria-hidden="true" />
            </span>
            Flere
          </button>
        )}
      </ChipScroller>
      {held && (
        <span className="pointer-events-none absolute z-10 -translate-1/2 rounded-lg shadow-popover" style={{ left: held.left, top: held.top }} aria-hidden="true">
          <Swatch strip={held.strip} />
        </span>
      )}
    </div>
  );
}
