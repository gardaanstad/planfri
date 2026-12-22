/**
 * An interchange's roads over its drawing, to press, and the drawing moved
 * under them: closer by two fingers, Ctrl and the wheel or a double press
 * beside the roads, aside by a drag. In the form one finger scrolls the page
 * past it; `large`, it has the screen, and one finger and the wheel are its
 * own.
 */
import { type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { cx } from "../lib/cn";
import { roadEdges } from "../lib/interchange-geometry";
import { type JunctionRoad, type Place, roadSummary } from "../lib/junction";
import type { W } from "../lib/street-line";
import { roadHit, roadHitFrom, roadHitJoin } from "../lib/ui";
import type { Laid, View } from "./junction-drawing";

/** How many times closer than the whole it comes. */
const closest = 4;
/** How far the pointer goes before a press is a drag, in pixels, and how soon and near a second press doubles the first. */
const slop = 4;
const twice = { within: 320, near: 24 };

/** A view kept on the drawing: no closer or further out than it goes, nothing past its edges. */
export function within({ at: [x, y], reach }: View, whole: number, { width, height }: Pick<Laid, "width" | "height">): View {
  const near = Math.min(whole, Math.max(whole / closest, reach));
  const [far, tall] = [Math.max(0, ((whole - near) * width) / height), whole - near];
  return { at: [Math.min(far, Math.max(-far, x)), Math.min(tall, Math.max(-tall, y))], reach: near };
}
/** How much of the drawing's top right corner its tools take, in pixels. */
const corner = 48;
/** The view that has a road whole, with room round it, its points clear of the tools in the corner. */
export function viewOfRoad({ line }: JunctionRoad, whole: number, size: Pick<Laid, "width" | "height">): View {
  const [xs, ys] = [line.map(([x]) => x), line.map(([, y]) => -y)];
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let reach = Math.max((bottom - top) / 2, (((right - left) / 2) * size.height) / size.width) * 1.25;
  for (;;) {
    const view = within({ at: [(left + right) / 2, (top + bottom) / 2], reach }, whole, size);
    const scale = size.height / 2 / view.reach;
    const covered = line.some(([x, y]) => (x - view.at[0]) * scale > size.width / 2 - corner && (-y - view.at[1]) * scale < corner - size.height / 2);
    if (!covered || view.reach >= whole) return view;
    reach = view.reach * 1.1;
  }
}

export function InterchangeRoads({
  roads,
  laid,
  whole,
  large,
  picked,
  joining,
  preview,
  onPress,
  onPoint,
  onRemove,
  onView,
}: {
  roads: readonly JunctionRoad[];
  laid: Laid;
  /** How far up and down all of it is, in metres. */
  whole: number;
  large: boolean;
  picked?: string;
  /** A ramp is being laid from one road to another: the one it leaves, once pressed. */
  joining?: { from?: string };
  /** The ramp as it would be, to the road under the pointer. */
  preview?: JunctionRoad;
  /** A road pressed, and where; none beside them all, or from the keyboard no place. */
  onPress: (road: string | undefined, at?: Place) => void;
  onPoint: (road: string | undefined, at?: Place) => void;
  onRemove: (road: string) => void;
  /** Another view of it: `still` while a hand or the wheel moves it, at once then; none for the whole. */
  onView: (view: View | undefined, still: boolean) => void;
}) {
  const frame = useRef<SVGSVGElement>(null);
  const path = ({ line }: JunctionRoad) => `M${line.map(([x, y]) => laid.place([x, -y]).map((one) => one.toFixed(1)).join(" ")).join("L")}`;
  const local = (event: { clientX: number; clientY: number }): W => {
    const box = frame.current!.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };
  /** The place under a point of the drawing, in metres east and south of the middle. */
  const under = ([x, y]: W, { width, height, scale, view } = laid): W => [view.at[0] + (x - width / 2) / scale, view.at[1] + (y - height / 2) / scale];
  const placeAt = (event: { clientX: number; clientY: number }): Place => {
    const [x, y] = under(local(event));
    return [x, -y];
  };
  /** The view with a place of the drawing under a point, so many metres up and down. */
  const about = ([x, y]: W, [px, py]: W, reach: number): View => {
    const near = Math.min(whole, Math.max(whole / closest, reach));
    const scale = laid.height / 2 / near;
    return within({ at: [x - (px - laid.width / 2) / scale, y - (py - laid.height / 2) / scale], reach: near }, whole, laid);
  };

  // A hand on it: one that drags it aside, or two that pinch it, from where they took hold.
  const hands = useRef(new Map<number, W>());
  const hold = useRef<{ at: W; from: W; gap: number; reach: number; moved: boolean } | null>(null);
  const moved = useRef(false);
  const [held, setHeld] = useState(false);
  const grip = () => {
    const points = [...hands.current.values()];
    const [a, b = a] = points;
    const at: W = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return { at, gap: Math.hypot(a[0] - b[0], a[1] - b[1]) };
  };
  const take = () => {
    if (!hands.current.size) return (hold.current = null);
    const { at, gap } = grip();
    hold.current = { at: under(at), from: at, gap, reach: laid.view.reach, moved: hold.current?.moved ?? false };
  };
  const down = (event: ReactPointerEvent) => {
    if (event.button !== 0) return;
    if (!hands.current.size) {
      moved.current = false;
      hold.current = null;
    }
    // In the form one finger is the page's.
    hands.current.set(event.pointerId, local(event));
    take();
  };
  const move = (event: ReactPointerEvent) => {
    if (!hands.current.has(event.pointerId) || !hold.current) return;
    hands.current.set(event.pointerId, local(event));
    if (hands.current.size < 2 && event.pointerType !== "mouse" && !large) return;
    const { at, gap } = grip();
    const now = hold.current;
    if (!now.moved && Math.hypot(at[0] - now.from[0], at[1] - now.from[1]) < slop && Math.abs(gap - now.gap) < slop) return;
    if (!now.moved) {
      now.moved = moved.current = true;
      setHeld(true);
    }
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.setPointerCapture(event.pointerId);
    onView(about(now.at, at, now.gap > 20 && gap > 20 ? (now.reach * now.gap) / gap : now.reach), true);
  };
  const up = (event: ReactPointerEvent) => {
    if (!hands.current.delete(event.pointerId)) return;
    take();
    if (hands.current.size) return;
    setHeld(false);
    if (moved.current) onView(laid.view.reach < whole ? laid.view : undefined, false);
  };

  // A second press beside the roads soon after the first comes closer there, or all the way out again.
  const last = useRef<{ at: number; place: W }>(null);
  const press = (event: ReactMouseEvent) => {
    if (moved.current) return;
    const point = local(event);
    const before = last.current;
    last.current = { at: event.timeStamp, place: point };
    if (before && event.timeStamp - before.at < twice.within && Math.hypot(point[0] - before.place[0], point[1] - before.place[1]) < twice.near) {
      last.current = null;
      const near = laid.view.reach <= whole / closest + 0.5;
      return onView(near ? undefined : about(under(point), point, laid.view.reach / 2), false);
    }
    onPress(undefined);
  };

  // The browser's own hold of two fingers and of Ctrl and the wheel is let go only by listeners that say so ahead.
  const wheel = useRef<(event: WheelEvent) => void>(() => {});
  const settle = useRef(() => {});
  const rest = useRef(0);
  useEffect(() => {
    settle.current = () => onView(laid.view.reach < whole ? laid.view : undefined, false);
    wheel.current = (event) => {
      if (!(event.ctrlKey || event.metaKey || large)) return;
      event.preventDefault();
      const point = local(event);
      onView(about(under(point), point, laid.view.reach * Math.exp(Math.max(-60, Math.min(60, event.deltaY)) * (event.ctrlKey ? 0.01 : 0.004))), true);
      window.clearTimeout(rest.current);
      rest.current = window.setTimeout(() => settle.current(), 200);
    };
  });
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const spin = (event: WheelEvent) => wheel.current(event);
    const pinch = (event: TouchEvent) => {
      if (event.touches.length < 2 || !event.cancelable) return;
      event.preventDefault();
      // Nor the sheet's, to be dragged by.
      event.stopPropagation();
    };
    element.addEventListener("wheel", spin, { passive: false });
    element.addEventListener("touchstart", pinch, { passive: false });
    element.addEventListener("touchmove", pinch, { passive: false });
    return () => {
      element.removeEventListener("wheel", spin);
      element.removeEventListener("touchstart", pinch);
      element.removeEventListener("touchmove", pinch);
      window.clearTimeout(rest.current);
    };
  }, []);

  const paths = useRef(new Map<string, SVGPathElement>());
  // One made or picked from the keyboard has the focus the last one pressed had.
  useEffect(() => {
    if (picked && [...paths.current.values()].some((one) => one === document.activeElement)) paths.current.get(picked)?.focus({ preventScroll: true });
  }, [picked]);
  const first = roads.find(({ id }) => id === (picked ?? joining?.from))?.id ?? roads[0]?.id;
  const key = (event: KeyboardEvent, { id }: JunctionRoad) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (event.key === "Enter" || event.key === " ") onPress(id);
    else if (event.key === "Delete" || event.key === "Backspace") onRemove(id);
    else if (step) {
      const next = roads[(roads.findIndex((road) => road.id === id) + step + roads.length) % roads.length];
      paths.current.get(next.id)?.focus();
      if (picked !== undefined) onPress(next.id);
      else onPoint(next.id);
    } else return;
    event.preventDefault();
  };
  const zoom = (event: KeyboardEvent) => {
    const by = { "+": 1.5, "=": 1.5, "-": 1 / 1.5 }[event.key];
    if (event.altKey || event.ctrlKey || event.metaKey || (!by && event.key !== "0")) return;
    event.preventDefault();
    const next = by && within({ at: laid.view.at, reach: laid.view.reach / by }, whole, laid);
    onView(next && next.reach < whole ? next : undefined, false);
  };
  return (
    <svg
      ref={frame}
      className={cx("absolute inset-0 size-full select-none", held && "cursor-grabbing", large ? "touch-none" : "touch-pan-y", !held && laid.view.reach < whole && "cursor-grab")}
      role="group"
      aria-label="Veiene"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onPointerLeave={() => onPoint(undefined)}
      onClick={(event) => event.target === event.currentTarget && press(event)}
      onKeyDown={zoom}
      data-interchange-roads
    >
      {roads.map((road) => {
        const [left, right] = roadEdges(road);
        return (
          <path
            key={road.id}
            ref={(element) => {
              if (element) paths.current.set(road.id, element);
              else paths.current.delete(road.id);
            }}
            className={road.id === joining?.from ? roadHitFrom : joining ? roadHitJoin : roadHit}
            // Reached a little past its edges: one is a few pixels wide.
            strokeWidth={Math.max((right - left) * laid.scale, 14)}
            d={path(road)}
            role="button"
            tabIndex={road.id === first ? 0 : -1}
            aria-pressed={road.id === picked || road.id === joining?.from}
            aria-label={roadSummary(road)}
            onPointerMove={joining && ((event) => event.pointerType === "mouse" && onPoint(road.id, placeAt(event)))}
            onPointerLeave={joining && (() => onPoint(undefined))}
            onClick={(event) => !moved.current && onPress(road.id, event.detail ? placeAt(event) : undefined)}
            onKeyDown={(event) => key(event, road)}
            data-road={road.ramp ? "ramp" : "road"}
          />
        );
      })}
      {preview && <path className="pointer-events-none fill-none stroke-accent" strokeWidth={2} strokeDasharray="6 4" d={path(preview)} data-ramp-preview />}
    </svg>
  );
}
