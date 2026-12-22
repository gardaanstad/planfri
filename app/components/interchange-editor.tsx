/**
 * An interchange as it's edited, on its drawing: a road pressed is picked
 * and shows its points, to pull where it's to run; one let go near another
 * road meets it there, and roads that end in one place move together. Under it
 * what's picked: the road's name, the plane it runs in and its strips. A new
 * ramp is two presses, on the road it leaves and the one it meets. The
 * drawing comes closer (interchange-roads.tsx), or takes the whole screen.
 */
import { type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeftRight, ChevronLeft, Maximize2, Minimize2, Plus, Scan, Trash2, X } from "lucide-react";
import { cx } from "../lib/cn";
import { type JunctionLayout, type JunctionRoad, type Place, levelNames, mostPoints, mostRoads } from "../lib/junction";
import { type RampEnd, apart, bentRoad, endsAt, joinedAt, meets, movedPoint, newRoad, withRamp } from "../lib/interchange-edit";
import type { W } from "../lib/street-line";
import { button, checkChip, closeDrawing, addChip, edgeTool, roadBetween, roadPoint, smallTool, smallToolDanger, underCloseDrawing } from "../lib/ui";
import { CheckBox } from "./check-box";
import { InterchangeRoads, viewOfRoad } from "./interchange-roads";
import { JunctionDrawing, type Laid, type View, drawingHeight } from "./junction-drawing";
import { LanesEditor } from "./lanes-editor";
import { bareField } from "./project-edit";
import { SegmentedChoice } from "./segmented-choice";
import { useCloseDrawing } from "./street-tools";
import { useLetGo } from "./use-let-go";

/** A ramp being laid: the road it leaves, and the one under the pointer it would meet. */
type Joining = { from?: RampEnd; to?: RampEnd };

export function InterchangeEditor({ layout, reach, undo, onLayout }: { layout: JunctionLayout; reach: number; /** The editor's undo, where the drawing has the screen. */ undo: ReactNode; onLayout: (layout: JunctionLayout, kind?: string) => void }) {
  const roads = layout.roads ?? [];
  const [picked, setPicked] = useState<string>();
  // The point of it picked, by its place among them.
  const [point, setPoint] = useState<number>();
  const [joining, setJoining] = useState<Joining>();
  // As a hand holds a point, before it's let go.
  const [live, setLive] = useState<JunctionRoad[]>();
  // What of it shows, and the view to go back to as a road is let go of.
  const [seen, setSeen] = useState<View>();
  const [still, setStill] = useState(false);
  const before = useRef<View>(undefined);
  const size = useRef<Pick<Laid, "width" | "height">>(null);
  const [large, setLarge] = useState(false);
  const shown = live ? { ...layout, roads: live } : layout;
  const road = shown.roads?.find(({ id }) => id === picked);
  const { ref, height } = useCloseDrawing(Boolean(road) && !large);

  const set = (next: JunctionRoad[], kind?: string) => onLayout({ ...layout, roads: next }, kind);
  const setRoad = (id: string, patch: Partial<JunctionRoad>, kind?: string) => set(roads.map((one) => (one.id === id ? { ...one, ...patch } : one)), kind);
  const pick = (id: string | undefined, all = roads) => {
    setPicked(id);
    setPoint(undefined);
    setStill(false);
    if (picked === undefined) before.current = seen;
    const next = all.find((one) => one.id === id);
    const now = size.current;
    setSeen(next && now ? viewOfRoad(next, reach, { width: now.width, height: large ? now.height : Math.min(drawingHeight(now.width), height) }) : before.current);
  };
  const stopJoining = () => setJoining(undefined);
  useLetGo(Boolean(road), () => pick(undefined));
  useLetGo(Boolean(joining), stopJoining);
  /** Escape, where the drawing has the screen and the dialog hears it first. */
  const letGo = () => {
    if (joining) stopJoining();
    else if (point !== undefined) setPoint(undefined);
    else if (picked !== undefined) pick(undefined);
    else setLarge(false);
  };
  const press = (id: string | undefined, at?: Place) => {
    if (!joining) return pick(id === picked ? undefined : id);
    if (!id) return;
    if (!joining.from) return setJoining({ from: { road: id, at } });
    const made = withRamp(roads, joining.from, { road: id, at });
    if (!made) return;
    set(made.roads);
    stopJoining();
    pick(made.id, made.roads);
  };
  const preview = joining?.from && joining.to && withRamp(roads, joining.from, joining.to);
  const removePoint = (index: number) => {
    if (!road || road.line.length <= 2) return;
    setRoad(road.id, { line: road.line.filter((_, i) => i !== index) });
    setPoint(undefined);
  };
  const remove = (id: string) => {
    if (roads.length < 2) return;
    set(roads.filter((one) => one.id !== id));
    pick(undefined);
  };
  const add = () => {
    const made = newRoad(roads, reach);
    set([...roads, made]);
    pick(made.id, [...roads, made]);
  };

  const drawing = (tall?: number) => (
    <JunctionDrawing
      layout={shown}
      reach={reach}
      view={(width) => ({ ...(seen ?? { at: middle, reach }), height: tall ?? (road ? Math.min(drawingHeight(width), height) : drawingHeight(width)) })}
      still={Boolean(live) || still}
      over={(laid) => (
        <>
          <Sized laid={laid} onSize={(now) => void (size.current = now)} />
          <InterchangeRoads
            roads={shown.roads ?? []}
            laid={laid}
            whole={reach}
            large={large}
            picked={picked}
            joining={joining && { from: joining.from?.road }}
            preview={preview ? preview.roads.at(-1) : undefined}
            onPress={press}
            onPoint={(id, at) => joining?.from && setJoining({ from: joining.from, to: id && id !== joining.from.road ? { road: id, at } : undefined })}
            onRemove={remove}
            onView={(view, now) => {
              setSeen(view);
              setStill(now);
            }}
          />
          {road && <RoadPoints key={road.id} roads={roads} road={road} laid={laid} picked={point} onPick={setPoint} onLive={setLive} onRoads={set} onRemove={removePoint} />}
          <div className="absolute top-1 right-1 z-3 flex rounded-lg bg-surface/85">
            {seen && !road && (
              <button type="button" className={smallTool} onClick={() => setSeen(undefined)} aria-label="Vis hele" data-tooltip="Vis hele">
                <Scan size={16} aria-hidden="true" />
              </button>
            )}
            {!large && (
              <button type="button" className={smallTool} onClick={() => setLarge(true)} aria-label="Forstørr tegningen" data-tooltip="Forstørr tegningen" data-enlarge>
                <Maximize2 size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        </>
      )}
    />
  );
  const fields = road ? (
    <RoadFields
      key={road.id}
      road={road}
      point={point}
      strips={!large}
      onRoad={(patch, kind) => setRoad(road.id, patch, kind)}
      onRemovePoint={road.line.length > 2 && point !== undefined ? () => removePoint(point) : undefined}
      onRemove={roads.length > 1 ? () => remove(road.id) : undefined}
      onClose={() => pick(undefined)}
    />
  ) : (
    roads.length < mostRoads && (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className="flex gap-1.5">
          <button type="button" className={addChip} onClick={() => setJoining(joining ? undefined : {})} aria-pressed={Boolean(joining)} data-add-road="ramp">
            {joining ? <X size={12} aria-hidden="true" /> : <Plus size={12} aria-hidden="true" />}
            Ny rampe
          </button>
          {!joining && (
            <button type="button" className={addChip} onClick={add} data-add-road="road">
              <Plus size={12} aria-hidden="true" />
              Ny vei
            </button>
          )}
        </div>
        <p className="text-xs text-muted" role="status">
          {joining && (joining.from ? "Trykk på veien den går til" : "Trykk på veien den går fra")}
        </p>
      </div>
    )
  );
  if (large)
    return (
      <Large undo={undo} drawing={drawing} onLetGo={letGo} onClose={() => setLarge(false)}>
        {fields}
      </Large>
    );
  return (
    <div className="space-y-3" data-interchange-editor>
      <div ref={ref} className={cx(road && closeDrawing)}>
        {drawing()}
      </div>
      {fields}
    </div>
  );
}
const middle: W = [0, 0];

/** The drawing's size as it's laid out, for the views worked out as something's pressed. */
function Sized({ laid: { width, height }, onSize }: { laid: Laid; onSize: (size: Pick<Laid, "width" | "height">) => void }) {
  const tell = useEffectEvent(onSize);
  useEffect(() => tell({ width, height }), [width, height]);
  return null;
}

/** The drawing over the whole screen, as the map it's drawn on goes: its tools over it, what's picked under it. */
function Large({ undo, drawing, onLetGo, onClose, children }: { undo: ReactNode; drawing: (height: number) => ReactNode; onLetGo: () => void; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const room = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(0);
  useLayoutEffect(() => {
    const element = room.current;
    if (!element) return;
    if (!dialog.current?.open) dialog.current?.showModal();
    const measure = () => setTall(element.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <>
      <div className="flex h-44 items-center justify-center rounded-xl border border-dashed border-border-strong text-ui text-muted">Tegningen er forstørret</div>
      <dialog
        ref={dialog}
        aria-label="Tegn krysset"
        className={cx(
          "fixed inset-0 m-0 h-dvh max-h-none w-dvw max-w-none border-0 bg-surface text-ink",
          "open:flex open:flex-col open:gap-2",
          "px-[max(12px,env(safe-area-inset-left))] pt-[max(8px,env(safe-area-inset-top))] pb-[max(8px,env(safe-area-inset-bottom))]",
          "backdrop:bg-scrim/33",
        )}
        data-base-ui-swipe-ignore
        data-interchange-editor
        data-interchange-large
        onCancel={(event) => {
          event.preventDefault();
          onLetGo();
        }}
      >
        <div className="flex min-h-10 items-center justify-end gap-3">
          {undo}
          <button type="button" className={button("border border-border-strong bg-surface text-ink hover:bg-surface-muted", "min-h-8 rounded-lg px-3 text-xs pointer-coarse:min-h-10")} onClick={onClose}>
            <Minimize2 size={14} aria-hidden="true" />
            Ferdig
          </button>
        </div>
        <div ref={room} className="min-h-0 flex-1 overflow-hidden">
          {tall > 0 && drawing(tall)}
        </div>
        <div className="mx-auto w-full max-w-xl">{children}</div>
      </dialog>
    </>
  );
}

/** How far the pointer goes before a press is a drag, and how near another road a point is let go to meet it, in pixels. */
const slop = 3;
const near = 9;

/** The picked road's points, and a fainter one between each two where there's room for one more. */
function RoadPoints({
  roads,
  road,
  laid,
  picked,
  onPick,
  onLive,
  onRoads,
  onRemove,
}: {
  roads: readonly JunctionRoad[];
  road: JunctionRoad;
  laid: Laid;
  picked?: number;
  onPick: (index: number | undefined) => void;
  /** The roads as a hand holds a point of one; none as it's let go. */
  onLive: (roads: JunctionRoad[] | undefined) => void;
  onRoads: (roads: JunctionRoad[]) => void;
  onRemove: (index: number) => void;
}) {
  /** A point held: the roads with it in, where it was, and the points on each side that hold still. */
  const drag = useRef<{ from: JunctionRoad[]; start: Place; x: number; y: number; index: number; between: [number, number] }>(null);
  const [held, setHeld] = useState<{ roads: JunctionRoad[]; at: Place; index: number }>();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const at = ([east, north]: Place) => {
    const [left, top] = laid.place([east, -north]);
    return { left, top };
  };
  // Of a curve's many points, those far enough apart to take hold of; the rest follow them.
  const shown = road.line.reduce<number[]>((all, point, i) => {
    const last = all[all.length - 1];
    if (i === road.line.length - 1) return last > 0 && apart(road.line[last], point) * laid.scale < 14 ? [...all.slice(0, -1), i] : [...all, i];
    return i === 0 || i === picked || apart(road.line[last], point) * laid.scale >= 24 ? [...all, i] : all;
  }, []);
  const begin = (event: ReactPointerEvent<HTMLElement>, from: JunctionRoad[], start: Place, index: number, between: [number, number]) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { from, start, x: event.clientX, y: event.clientY, index, between };
  };
  const follow = (event: ReactPointerEvent) => {
    const now = drag.current;
    if (!now) return;
    const [dx, dy] = [event.clientX - now.x, event.clientY - now.y];
    if (!held && Math.hypot(dx, dy) < slop) return;
    const pulled: Place = [now.start[0] + dx / laid.scale, now.start[1] - dy / laid.scale];
    const own = now.from.find(({ id }) => id === road.id)!;
    // Only its ends meet other roads: between them it goes over or under.
    const end = now.index === 0 || now.index === own.line.length - 1;
    const to = (end && meets(now.from.filter((road) => !endsAt(road, now.start)), own, pulled, near / laid.scale)) || pulled;
    const next = bentRoad(now.from, road.id, now.index, now.between, to);
    setHeld({ roads: next, at: to, index: now.index });
    onLive(next);
  };
  const drop = (keep: boolean) => {
    drag.current = null;
    if (held && keep) {
      const own = held.roads.find(({ id }) => id === road.id)!;
      onRoads(joinedAt(held.roads, road.id, own.line[held.index]));
      onPick(held.index);
    }
    setHeld(undefined);
    onLive(undefined);
  };
  useLetGo(picked !== undefined, () => {
    if (picked !== undefined) buttons.current[picked]?.focus();
    onPick(undefined);
  });
  useLetGo(Boolean(held), () => drop(false));
  const holds = { onPointerMove: follow, onPointerUp: () => drop(true), onPointerCancel: () => drop(false) };
  return (
    <div role="group" aria-label="Veiens punkter">
      {shown.map((i, place) => {
        const point = road.line[i];
        const beside = (step: number) => shown[place + step];
        return (
        <button
          key={i}
          ref={(element) => {
            buttons.current[i] = element;
          }}
          type="button"
          className={roadPoint}
          style={at(point)}
          aria-pressed={i === picked}
          aria-label={`Punkt ${i + 1}`}
          data-road-point
          tabIndex={i === (picked ?? 0) ? 0 : -1}
          onPointerDown={(event) => begin(event, [...roads], point, i, [beside(-1) ?? 0, beside(1) ?? road.line.length - 1])}
          {...holds}
          onClick={() => !held && onPick(i === picked ? undefined : i)}
          onKeyDown={(event) => {
            const step = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
            if (event.key === "Delete" || event.key === "Backspace") onRemove(i);
            else if (!step) return;
            // Alone the arrows go along the road; with Alt they move the point by a metre, with Shift by ten.
            else if (event.altKey) onRoads(movedPoint(roads, point, [point[0] + step[0] * (event.shiftKey ? 10 : 1), point[1] + step[1] * (event.shiftKey ? 10 : 1)]));
            else {
              const next = beside(step[0] || -step[1]);
              if (next === undefined) return event.preventDefault();
              onPick(next);
              buttons.current[next]?.focus();
            }
            event.preventDefault();
          }}
        />
        );
      })}
      {!held &&
        road.line.length < mostPoints &&
        road.line.slice(1).map((to, i) => {
          const from = road.line[i];
          if (apart(from, to) * laid.scale < 26) return null;
          const middle: Place = [Math.round((from[0] + to[0]) * 5) / 10, Math.round((from[1] + to[1]) * 5) / 10];
          const wider = roads.map((one) => (one.id === road.id ? { ...one, line: [...one.line.slice(0, i + 1), middle, ...one.line.slice(i + 1)] } : one));
          return (
            <span
              key={`${i} between`}
              className={roadBetween}
              style={at(middle)}
              data-road-between
              onPointerDown={(event) => begin(event, wider, middle, i + 1, [i, i + 2])}
              {...holds}
              onClick={() => {
                onRoads(wider);
                onPick(i + 1);
              }}
              aria-hidden="true"
            />
          );
        })}
    </div>
  );
}

function RoadFields({
  road,
  point,
  strips,
  onRoad,
  onRemovePoint,
  onRemove,
  onClose,
}: {
  road: JunctionRoad;
  point?: number;
  /** Its strips too; not where the drawing has the screen. */
  strips: boolean;
  onRoad: (patch: Partial<JunctionRoad>, kind?: string) => void;
  onRemovePoint?: () => void;
  onRemove?: () => void;
  onClose: () => void;
}) {
  const [from, to] = [road.line[0], road.line[road.line.length - 1]];
  const bearing = (Math.atan2(to[0] - from[0], to[1] - from[1]) * 180) / Math.PI;
  return (
    <div className={cx("space-y-2.5 rounded-xl bg-surface-subtle p-3 ring-1 ring-border ring-inset", strips && underCloseDrawing)} data-road-fields>
      <div className="-mt-1 flex items-center gap-1">
        <button type="button" className={cx(smallTool, "-ml-2 pointer-coarse:-ml-3")} onClick={onClose} aria-label="Hele krysset" data-tooltip="Hele krysset">
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <input
          className={cx(bareField, "min-h-11 text-ui font-medium max-md:text-base")}
          aria-label="Veiens navn"
          placeholder={road.ramp ? "Rampe" : "Vei"}
          maxLength={120}
          value={road.name ?? ""}
          onChange={(event) => onRoad({ name: event.target.value || undefined }, `${road.id} name`)}
        />
        <button
          type="button"
          className={smallTool}
          onClick={() => onRoad({ line: [...road.line].reverse() })}
          aria-label="Snu kjøreretningen"
          data-tooltip="Snu kjøreretningen"
        >
          <ArrowLeftRight size={16} aria-hidden="true" />
        </button>
        <button type="button" className={cx(smallToolDanger, edgeTool)} onClick={onRemove} disabled={!onRemove} aria-label="Fjern veien" data-tooltip="Fjern veien">
          <Trash2 size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="flex flex-col">
        <SegmentedChoice
          label="Plan"
          options={levelNames.map(({ level, name }) => ({ value: level as number, text: name }))}
          value={Math.max(-1, road.level)}
          onChange={(level) => onRoad({ level, ...(level >= 0 && { tunnel: undefined }) })}
          className="flex-1 px-1.5 text-ui"
        />
      </div>
      <div className="-ml-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <button type="button" role="checkbox" aria-checked={Boolean(road.ramp)} className={checkChip} onClick={() => onRoad({ ramp: road.ramp ? undefined : true })}>
          <CheckBox checked={Boolean(road.ramp)} />
          Rampe
        </button>
        {road.level < 0 && (
          <button type="button" role="checkbox" aria-checked={Boolean(road.tunnel)} className={checkChip} onClick={() => onRoad({ tunnel: road.tunnel ? undefined : true })}>
            <CheckBox checked={Boolean(road.tunnel)} />I tunnel
          </button>
        )}
        {point !== undefined && (
          <button type="button" className={cx(addChip, "ml-auto")} onClick={onRemovePoint} disabled={!onRemovePoint}>
            <Trash2 size={12} aria-hidden="true" />
            Punktet
          </button>
        )}
      </div>
      {strips && <LanesEditor lanes={road.lanes} bearing={bearing} onLanes={(lanes, kind) => lanes.length && onRoad({ lanes }, kind && `${road.id} ${kind}`)} />}
    </div>
  );
}
