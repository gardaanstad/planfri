"use client";
import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { CloseIcon, DraggableIcon } from "./icons";
import { type Project, statuses } from "../lib/data";
import { cx } from "../lib/cn";
import { statusMarkSized } from "../lib/ui";
import { useCommunity } from "./community-provider";
import ProjectPicker from "./project-picker";
import { factInput } from "./project-edit";

/** `list` with the item at `from` moved to `to`. */
function moved<T>(list: T[], from: number, to: number) {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

type Drag = {
  id: string;
  from: number;
  to: number;
  /** How far the row has been dragged, in pixels. */
  offset: number;
  startY: number;
  /** Each row's middle and the dragged row's height, as laid out at the start. */
  middles: number[];
  height: number;
};

/**
 * A programme's sections, in order: each a row with a grip to drag it by
 * (a finger or the mouse; the arrow keys on the grip move it a step), its
 * title and status, and ✕ to take it out. Under them, a search adds
 * several at once; one in another programme moves here.
 */
export default function SectionsInput({
  value,
  onChange,
  programmeId,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  programmeId: string;
}) {
  const { projects } = useCommunity();
  const list = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [said, setSaid] = useState("");
  const byId = new Map(projects.map((project) => [project.id, project]));
  const sections = value
    .map((id) => byId.get(id))
    .filter((project): project is Project => Boolean(project));

  const move = (from: number, to: number) => {
    if (to < 0 || to >= value.length || from === to) return;
    onChange(moved(value, from, to));
    const title = byId.get(value[from])?.title ?? "";
    setSaid(`${title} flyttet til plass ${to + 1} av ${value.length}`);
    // Focus stays on the grip of the row that moved.
    requestAnimationFrame(() =>
      list.current
        ?.querySelector<HTMLElement>(`[data-section="${CSS.escape(value[from])}"] [data-grip]`)
        ?.focus({ preventScroll: true }),
    );
  };

  const start = (event: ReactPointerEvent<HTMLButtonElement>, id: string, from: number) => {
    if (event.button !== 0) return;
    const rows = [...(list.current?.children ?? [])].map((row) =>
      row.getBoundingClientRect(),
    );
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({
      id,
      from,
      to: from,
      offset: 0,
      startY: event.clientY,
      middles: rows.map((rect) => rect.top + rect.height / 2),
      height: rows[from]?.height ?? 0,
    });
  };
  const follow = (event: ReactPointerEvent) => {
    if (!drag) return;
    const offset = event.clientY - drag.startY;
    const middle = drag.middles[drag.from] + offset;
    // Its place: past every other row whose middle it has crossed.
    const to = drag.middles.filter(
      (other, index) => index !== drag.from && other < middle,
    ).length;
    setDrag({ ...drag, offset, to });
  };
  const drop = () => {
    if (!drag) return;
    setDrag(null);
    move(drag.from, drag.to);
  };
  /** How far a row steps aside for the one being dragged. */
  const shift = (index: number) => {
    if (!drag || index === drag.from) return 0;
    if (drag.from < index && index <= drag.to) return -drag.height;
    if (drag.to <= index && index < drag.from) return drag.height;
    return 0;
  };

  return (
    <div data-sections-input="">
      {sections.length > 0 && (
        <ol ref={list} className="isolate" aria-label="Delstrekninger">
          {sections.map((section, index) => {
            const dragged = drag?.id === section.id;
            return (
              <li
                key={section.id}
                className={cx(
                  "relative flex items-center gap-1.5 border-b bg-surface py-1",
                  !dragged &&
                    drag &&
                    "transition-transform duration-150 ease-out-soft motion-reduce:transition-none",
                  dragged ? "z-10 rounded-lg border-transparent shadow-popover" : "border-border",
                )}
                style={{
                  transform: `translateY(${dragged ? drag.offset : shift(index)}px)`,
                }}
                data-section={section.id}
              >
                <button
                  type="button"
                  className={cx(
                    "inline-flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted",
                    "hover:bg-ink/[0.05] hover:text-ink active:cursor-grabbing pointer-coarse:size-10",
                  )}
                  aria-label={`Flytt ${section.title}`}
                  aria-describedby={`${programmeId}-grip-hint`}
                  data-tooltip="Dra, eller bruk piltastene"
                  data-grip=""
                  onPointerDown={(event) => start(event, section.id, index)}
                  onPointerMove={follow}
                  onPointerUp={drop}
                  onPointerCancel={() => setDrag(null)}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                    event.preventDefault();
                    move(index, index + (event.key === "ArrowUp" ? -1 : 1));
                  }}
                >
                  <DraggableIcon size={16} aria-hidden="true" />
                </button>
                <span className="w-5 shrink-0 text-right text-xs text-muted tabular-nums">
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1 py-1">
                  <span className="block truncate text-ui text-ink">{section.title}</span>
                  <span className="flex items-center gap-1.5 text-xs text-muted">
                    <i
                      className={statusMarkSized(section.status, "size-2 border")}
                    />
                    {statuses[section.status].label}
                  </span>
                </span>
                <button
                  type="button"
                  className="relative inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted hover:bg-ink/[0.05] hover:text-ink pointer-coarse:size-10"
                  aria-label={`Fjern ${section.title}`}
                  data-tooltip="Fjern"
                  onClick={() => {
                    onChange(value.filter((id) => id !== section.id));
                    setSaid(`${section.title} fjernet`);
                  }}
                >
                  <CloseIcon size={16} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ol>
      )}
      <p id={`${programmeId}-grip-hint`} className="sr-only">
        Piltastene flytter delstrekningen opp eller ned.
      </p>
      <p className="sr-only" role="status">
        {said}
      </p>
      <ProjectPicker
        multiple
        chips={false}
        className={factInput}
        label="Legg til delstrekninger"
        placeholder="Søk etter prosjekter å legge til"
        value={value}
        onChange={onChange}
        candidates={(project) => !project.programme && project.id !== programmeId}
      />
    </div>
  );
}
