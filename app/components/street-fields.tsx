/**
 * What the editors of a street's sections and of its intersections share:
 * the row that names one, where along the street it is, and its source.
 */
import { type CSSProperties, type ReactNode, useId, useMemo, useState } from "react";
import { Link2, Minus, Plus, Redo2, Trash2, Undo2 } from "lucide-react";
import type { Point, Project } from "../lib/data";
import { cx } from "../lib/cn";
import { bearingOf, distinct, groundLine, lengthOf, nearest, placeAt, pointOf, worldOf } from "../lib/street-line";
import { metres } from "../lib/street";
import { edgeTool, fieldFrame, fieldTone, fieldWrong, smallTool, smallToolDanger } from "../lib/ui";
import { bareField } from "./project-edit";
import styles from "./slider.module.css";
import type { useUndo } from "./use-undo";

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

/** The project's line, for what's placed along it; none where it's an area. */
export function useStreetLine({ geometryType, geometry }: Pick<Project, "geometryType" | "geometry">) {
  return useMemo(() => {
    const points = geometryType === "line" ? distinct(geometry) : [];
    return points.length > 1 ? points : [];
  }, [geometryType, geometry]);
}

/** A place `share` of the way along a line, and the way the line heads there. */
export function alongLine(line: readonly Point[], share: number): { at: Point; bearing: number } {
  const ground = groundLine(line);
  const { at, dir } = placeAt(ground, lengthOf(ground) * share);
  const [lat, lng] = pointOf(at);
  return { at: [round(lat, 6), round(lng, 6)], bearing: round(bearingOf(dir), 1) };
}
/** How far along the line a point lies, 0–1. */
function shareOf(line: readonly Point[], at: Point) {
  const ground = groundLine(line);
  return nearest(ground, worldOf(at)).along / (lengthOf(ground) || 1);
}

/** "Snitt A", or the ones to choose between where there are several, its name written in place, and its trash. */
export function PartHead({
  title,
  choice,
  name,
  placeholder,
  onName,
  onRemove,
}: {
  title: string;
  choice: ReactNode;
  name?: string;
  placeholder: string;
  onName: (name: string | undefined) => void;
  onRemove: () => void;
}) {
  // "Snitt A", mid-sentence.
  const lower = title[0].toLowerCase() + title.slice(1);
  return (
    <div className="flex items-center gap-2 border-b border-border pb-1">
      {choice || <span className="shrink-0 text-sm font-medium text-ink">{title}</span>}
      <input
        className={cx(bareField, "min-h-11 text-ui max-md:text-base")}
        aria-label={`Navn på ${lower}`}
        placeholder={placeholder}
        maxLength={120}
        value={name ?? ""}
        onChange={(event) => onName(event.target.value || undefined)}
      />
      <button
        type="button"
        className={cx(smallToolDanger, edgeTool)}
        onClick={onRemove}
        aria-label={`Fjern ${lower}`}
        data-tooltip={`Fjern ${lower}`}
      >
        <Trash2 size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

/** The editor's last step back, and on again (`useUndo`), at the end of its head: both always there, faded with nothing to do. */
export function UndoTool({ undo: { undo, redo, canUndo, canRedo } }: { undo: Pick<ReturnType<typeof useUndo>, "undo" | "redo" | "canUndo" | "canRedo"> }) {
  return (
    <div className={cx("flex items-center gap-0.5", edgeTool)}>
      <button type="button" className={smallTool} disabled={!canUndo} onClick={undo} aria-label="Angre" data-tooltip="Angre" data-undo>
        <Undo2 size={16} aria-hidden="true" />
      </button>
      <button type="button" className={smallTool} disabled={!canRedo} onClick={redo} aria-label="Gjør om" data-tooltip="Gjør om" data-redo>
        <Redo2 size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

/** Where along the project's line it is, on a slider, `note` said at the line's end. */
export function PlaceSlider({ id, label, note, line, at, onMove }: { id: string; label: string; note?: string; line: readonly Point[]; at?: Point; onMove: (share: number) => void }) {
  // By the metre, and in a thousand steps along one longer than that.
  const steps = useMemo(() => Math.max(1, Math.min(1000, Math.round(lengthOf(groundLine(line))))), [line]);
  return (
    <div className="-mb-2 border-t border-border pt-3">
      <div className="flex items-baseline justify-between gap-3 text-xs text-muted">
        <label htmlFor={id}>{label}</label>
        {note && <span className="shrink-0">{note}</span>}
      </div>
      <input
        id={id}
        type="range"
        min={0}
        max={1}
        step={1 / steps}
        className={styles.range}
        // Where along, not how much: the track is quiet on both sides, and the page scrolls past it.
        style={{ "--fill": "0%", touchAction: "pan-y" } as CSSProperties}
        value={at ? shareOf(line, at) : 0.5}
        onChange={(event) => onMove(Number(event.target.value))}
      />
    </div>
  );
}

/** The page the plan's own drawing is on. */
export function SourceField({ label, placeholder, source, onSource }: { label: string; placeholder: string; source?: string; onSource: (source: string | undefined) => void }) {
  return (
    <label className="flex items-center gap-2 border-t border-border text-muted">
      <Link2 size={14} aria-hidden="true" className="shrink-0" />
      <input
        className={cx(bareField, "min-h-11 text-ui max-md:text-base")}
        aria-label={label}
        type="url"
        inputMode="url"
        maxLength={2000}
        placeholder={placeholder}
        value={source ?? ""}
        onChange={(event) => onSource(event.target.value || undefined)}
      />
    </label>
  );
}

/** A length in metres, typed or stepped, between a − and a +. */
export function MetresField({
  label,
  value,
  step,
  min,
  max,
  less,
  more,
  onChange,
}: {
  /** What a screen reader calls it: "Bredde i meter". */
  label: string;
  value: number;
  step: number;
  min: number;
  max: number;
  /** The steps by name, with what each does. */
  less: { name: string; tooltip?: string };
  more: { name: string; tooltip?: string };
  onChange: (value: number) => void;
}) {
  const id = useId();
  // What's typed stands until it's left, whether or not it's a length yet.
  const [typed, setTyped] = useState<string>();
  const read = (text: string) => (text.trim() ? Number(text.replace(",", ".").replace(/\s*m$/, "")) : Number.NaN);
  const next = typed === undefined ? value : read(typed);
  const wrong = !(next >= min && next <= max);
  const type = (text: string) => {
    setTyped(text);
    const next = read(text);
    if (next >= min && next <= max) onChange(next);
  };
  // Left with one that can't be, it takes the nearest that can; what's no length, the one it had.
  const leave = () => {
    if (wrong && !Number.isNaN(next)) onChange(Math.min(max, Math.max(min, next)));
    setTyped(undefined);
  };
  const by = (change: number) => {
    setTyped(undefined);
    onChange(round(Math.min(max, Math.max(min, value + change)), 2));
  };
  return (
    <div className={cx("flex items-center gap-0.5", edgeTool)}>
      <button type="button" className={smallTool} onClick={() => by(-step)} disabled={value <= min} aria-label={less.name} data-tooltip={less.tooltip ?? less.name}>
        <Minus size={16} aria-hidden="true" />
      </button>
      <label className="relative" htmlFor={id}>
        <input
          id={id}
          className={cx(fieldFrame, wrong ? fieldWrong : fieldTone, "h-11 max-w-20 rounded-xl pr-7 pl-2 text-right text-ui tabular-nums max-md:text-base")}
          aria-label={label}
          inputMode="decimal"
          aria-invalid={wrong || undefined}
          value={typed ?? metres(value)}
          onChange={(event) => type(event.target.value)}
          onBlur={leave}
        />
        <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-ui text-muted">m</span>
      </label>
      <button type="button" className={smallTool} onClick={() => by(step)} disabled={value >= max} aria-label={more.name} data-tooltip={more.tooltip ?? more.name}>
        <Plus size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
