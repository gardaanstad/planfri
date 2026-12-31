"use client";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { CircleAlert, Check, X } from "lucide-react";
import { cx } from "../lib/cn";
import { mobileQuery, useMediaQuery } from "../lib/media";
import { attachToasts } from "./toast";

/*
 * The toasts themselves, loaded apart from the page (see `Toaster` in
 * toast.tsx). They stack with the newest in front, at most three showing,
 * the others peeking out behind; hovered or focused, they fan out and their
 * timers wait, as they do while the window is in the background. A toast
 * swipes away to its edge or to either side, closes on Escape, and F6 takes
 * focus to them. globals.css draws them from the `--toast-*` variables set
 * here.
 */

type Swipe = "up" | "down" | "left" | "right";

type Toast = {
  id: string;
  title: string;
  type: string;
  timeout: number;
  actionProps?: { children: string; onClick: () => void };
  /** Its natural height, once measured. */
  height: number;
  ending: boolean;
  /** Past the newest three: hidden, and out of reach. */
  limited: boolean;
  /** Swiped away, the way it went. */
  swiped?: Swipe;
};

const limit = 3;

let toasts: Toast[] = [];
const listeners = new Set<() => void>();
function set(next: Toast[]) {
  let active = 0;
  toasts = next.map((toast) => {
    if (toast.ending) return toast;
    const limited = active++ >= limit;
    return toast.limited === limited ? toast : { ...toast, limited };
  });
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const none: Toast[] = [];

/** Each toast's timer, waiting while anything holds them (`hold`). */
const timers = new Map<string, { left: number; since: number; handle: number }>();
const holds = new Set<string>();
function startTimer(id: string, ms: number) {
  const timer = { left: ms, since: performance.now(), handle: 0 };
  timers.set(id, timer);
  if (!holds.size) timer.handle = window.setTimeout(() => manager.close(id), ms);
}
function hold(reason: string, on: boolean) {
  const was = holds.size > 0;
  if (on) holds.add(reason);
  else holds.delete(reason);
  const now = performance.now();
  if (!was && holds.size)
    for (const timer of timers.values()) {
      window.clearTimeout(timer.handle);
      timer.left -= now - timer.since;
    }
  else if (was && !holds.size)
    for (const [id, timer] of timers) {
      timer.since = now;
      timer.handle = window.setTimeout(() => manager.close(id), Math.max(0, timer.left));
    }
}

const manager = {
  add(options: Omit<Toast, "height" | "ending" | "limited">) {
    set([{ ...options, height: 0, ending: false, limited: false }, ...toasts]);
    if (options.timeout > 0) startTimer(options.id, options.timeout);
    return options.id;
  },
  close(id: string, swiped?: Swipe) {
    const timer = timers.get(id);
    if (timer) window.clearTimeout(timer.handle);
    timers.delete(id);
    if (!toasts.some((toast) => toast.id === id && !toast.ending)) return;
    set(toasts.map((toast) => (toast.id === id ? { ...toast, ending: true, swiped } : toast)));
  },
};
function remove(id: string) {
  set(toasts.filter((toast) => toast.id !== id));
}
function measured(id: string, height: number) {
  if (toasts.some((toast) => toast.id === id && toast.height !== height))
    set(toasts.map((toast) => (toast.id === id ? { ...toast, height } : toast)));
}

/**
 * The open modal dialogs, last opened last. Content outside a modal dialog
 * is inert, so toasts move into the top one to stay above it and clickable.
 */
let modals: HTMLDialogElement[] = [];

function subscribeModals(onChange: () => void) {
  modals = Array.from(document.querySelectorAll("dialog")).filter((dialog) =>
    dialog.matches(":modal"),
  );
  const observer = new MutationObserver((records) => {
    for (const { target } of records) {
      if (!(target instanceof HTMLDialogElement)) continue;
      modals = modals.filter((dialog) => dialog !== target);
      if (target.isConnected && target.matches(":modal")) modals.push(target);
    }
    onChange();
  });
  observer.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ["open"],
  });
  return () => observer.disconnect();
}

/** The toasts' view; see `Toaster`. */
export default function ToastView() {
  useEffect(() => attachToasts(manager), []);
  const list = useSyncExternalStore(subscribe, () => toasts, () => none);
  const host = useSyncExternalStore(
    subscribeModals,
    () => modals.at(-1) ?? null,
    () => null,
  );
  // Phones get toasts at the top, clear of the drawer and bottom sheets.
  const top = useMediaQuery(mobileQuery);
  // Only while there are toasts, so dialogs don't carry an empty viewport.
  if (!list.length) return null;
  // A new host re-mounts the viewport, re-opening it on top.
  return createPortal(
    <Viewport key={host ? "dialog" : "body"} list={list} top={top} />,
    host ?? document.body,
  );
}

function Viewport({ list, top }: { list: Toast[]; top: boolean }) {
  const [hovering, setHovering] = useState(false);
  const [focused, setFocused] = useState(false);
  const expanded = hovering || focused;
  const viewport = useRef<HTMLDivElement>(null);
  // Where focus was before it came to the toasts, to go back to.
  const before = useRef<HTMLElement | null>(null);
  // The top layer, so it shows above dialogs, sheets and the map.
  const open = useCallback((element: HTMLDivElement | null) => {
    viewport.current = element;
    if (element?.isConnected && !element.matches(":popover-open")) element.showPopover();
  }, []);
  useEffect(() => hold("hover", hovering), [hovering]);
  useEffect(() => hold("focus", focused), [focused]);
  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      const element = viewport.current;
      if (event.key !== "F6" || !element || event.target === element) return;
      event.preventDefault();
      before.current = document.activeElement as HTMLElement | null;
      element.focus({ preventScroll: true });
      setFocused(true);
    };
    const blur = (event: FocusEvent) => event.target === window && hold("window", true);
    const focus = (event: FocusEvent) => event.target === window && hold("window", false);
    window.addEventListener("keydown", keyDown);
    window.addEventListener("blur", blur, true);
    window.addEventListener("focus", focus, true);
    return () => {
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("blur", blur, true);
      window.removeEventListener("focus", focus, true);
      hold("window", false);
      hold("hover", false);
      hold("focus", false);
    };
  }, []);
  const frontmost = list.find((toast) => !toast.ending)?.height;
  // Each toast's place in the stack, counting those still showing, and the
  // heights of those in front of it.
  const places: { index: number; offset: number }[] = [];
  for (let i = 0, showing = 0, offset = 0; i < list.length; i++) {
    places.push({ index: list[i].ending ? -1 : showing, offset });
    if (!list[i].ending) showing++;
    offset += list[i].height;
  }
  return (
    <div
      ref={open}
      popover="manual"
      role="region"
      aria-live="polite"
      aria-atomic="false"
      aria-relevant="additions text"
      aria-label="Varsler"
      tabIndex={-1}
      className="toast-viewport"
      data-side={top ? "top" : "bottom"}
      style={{ "--toast-frontmost-height": frontmost ? `${frontmost}px` : undefined } as CSSProperties}
      onMouseEnter={() => setHovering(true)}
      onMouseMove={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      onFocus={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          before.current = (event.relatedTarget as HTMLElement | null) ?? before.current;
        // Only the keyboard's focus fans them out, not a click.
        if (event.target.matches(":focus-visible") || event.target === viewport.current)
          setFocused(true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Tab" && event.shiftKey && event.target === viewport.current) {
          event.preventDefault();
          before.current?.focus({ preventScroll: true });
        }
      }}
    >
      {list.map((toast, i) => {
        const { index, offset } = places[i];
        return (
          <ToastItem
            key={toast.id}
            toast={toast}
            index={toast.ending ? i : index}
            offset={offset}
            expanded={expanded}
            behind={index !== 0}
            top={top}
            onLeave={() => before.current?.focus({ preventScroll: true })}
          />
        );
      })}
    </div>
  );
}

function ToastItem({
  toast,
  index,
  offset,
  expanded,
  behind,
  top,
  onLeave,
}: {
  toast: Toast;
  index: number;
  offset: number;
  expanded: boolean;
  behind: boolean;
  top: boolean;
  /** Focus leaves a closing toast for where it was before. */
  onLeave: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [starting, setStarting] = useState(true);
  const [swiping, setSwiping] = useState(false);
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    first: boolean;
    axis: "x" | "y" | null;
    dx: number;
    dy: number;
  } | null>(null);
  const directions: Swipe[] = top ? ["up", "left", "right"] : ["down", "left", "right"];

  // Measured at its natural height, which reads its first style (with
  // `data-starting-style`); that dropped a frame on, it eases in.
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const measure = () => {
      const height = element.style.height;
      element.style.height = "auto";
      measured(toast.id, element.offsetHeight);
      element.style.height = height;
    };
    measure();
    const frame = requestAnimationFrame(() => setStarting(false));
    const observer = new ResizeObserver(() => {
      if (!element.hasAttribute("data-ending-style")) measure();
    });
    const content = element.firstElementChild;
    if (content) observer.observe(content);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [toast.id]);

  // Gone once its exit has run.
  useEffect(() => {
    const element = root.current;
    if (!toast.ending || !element) return;
    if (element.contains(document.activeElement)) onLeave();
    let live = true;
    const frame = requestAnimationFrame(() => {
      void Promise.allSettled(element.getAnimations().map((animation) => animation.finished)).then(
        () => live && remove(toast.id),
      );
    });
    return () => {
      live = false;
      cancelAnimationFrame(frame);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast.ending, toast.id]);

  // A finger's drag mustn't scroll what's under it.
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const block = (event: TouchEvent) => {
      if (drag.current) event.preventDefault();
    };
    element.addEventListener("touchmove", block, { passive: false });
    return () => element.removeEventListener("touchmove", block);
  }, []);

  const move = (dx: number, dy: number) => {
    root.current?.style.setProperty("--toast-swipe-movement-x", `${dx}px`);
    root.current?.style.setProperty("--toast-swipe-movement-y", `${dy}px`);
  };
  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    drag.current = null;
    setSwiping(false);
    hold("press", false);
    const displacement = (direction: Swipe) =>
      direction === "up"
        ? -current.dy
        : direction === "down"
          ? current.dy
          : direction === "left"
            ? -current.dx
            : current.dx;
    const away =
      event.type === "pointercancel"
        ? undefined
        : directions.find((direction) => displacement(direction) > 40);
    if (away) manager.close(toast.id, away);
    else move(0, 0);
  };

  return (
    <div
      ref={root}
      className="toast"
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      tabIndex={0}
      inert={toast.limited}
      data-expanded={expanded ? "" : undefined}
      data-limited={toast.limited ? "" : undefined}
      data-starting-style={starting && !toast.ending ? "" : undefined}
      data-ending-style={toast.ending ? "" : undefined}
      data-swipe-direction={toast.swiped}
      // Lesemodus lets it go on out (globals.css).
      data-let-go={toast.swiped ? "" : undefined}
      data-swiping={swiping ? "" : undefined}
      style={
        {
          "--toast-index": index,
          "--toast-offset-y": `${offset}px`,
          "--toast-height": toast.height ? `${toast.height}px` : undefined,
          "--toast-swipe-movement-x": "0px",
          "--toast-swipe-movement-y": "0px",
          transition: swiping ? "none" : undefined,
        } as CSSProperties
      }
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.target !== event.currentTarget) return;
        event.preventDefault();
        manager.close(toast.id);
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || toast.ending) return;
        if ((event.target as Element).closest("button,a,input,textarea,[role=button]")) return;
        drag.current = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          first: true,
          axis: null,
          dx: 0,
          dy: 0,
        };
        hold("press", true);
        setSwiping(true);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current || current.id !== event.pointerId) return;
        // No text selection on Safari.
        event.preventDefault();
        // From the first move, as iOS sends it late.
        if (current.first) {
          current.first = false;
          current.x = event.clientX;
          current.y = event.clientY;
        }
        const dx = event.clientX - current.x;
        const dy = event.clientY - current.y;
        current.axis ??= Math.hypot(dx, dy) >= 1 ? (Math.abs(dx) > Math.abs(dy) ? "x" : "y") : null;
        // Along the axis it took; the other way, held back.
        const damp = (value: number) => Math.sign(value) * Math.sqrt(Math.abs(value));
        const allowedY = top ? dy < 0 : dy > 0;
        current.dx = current.axis === "x" ? dx : 0;
        current.dy = current.axis === "y" ? (allowedY ? dy : damp(dy)) : 0;
        move(current.dx, current.dy);
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <div
        className={cx(
          "flex min-h-13 items-center gap-3 overflow-hidden py-1.5 pr-2 pl-4",
          "transition-opacity duration-200 data-behind:opacity-0 data-expanded:opacity-100",
        )}
        data-behind={behind ? "" : undefined}
        data-expanded={expanded ? "" : undefined}
      >
        {toast.type === "error" ? (
          <CircleAlert size={18} className="shrink-0 text-on-inverse/75" />
        ) : toast.type === "info" ? null : (
          <span className="grid size-5 shrink-0 place-items-center rounded-full bg-on-inverse text-inverse">
            <Check size={13} strokeWidth={3} />
          </span>
        )}
        <h2
          id={titleId}
          className="min-w-0 flex-1 py-2 text-ui leading-snug font-medium text-pretty"
        >
          {toast.title}
        </h2>
        {toast.actionProps && (
          <button
            type="button"
            className={cx(
              "inline-flex min-h-10 shrink-0 items-center rounded-lg px-3 text-ui font-medium text-on-inverse",
              "hover:bg-on-inverse/12 active:bg-on-inverse/18",
              "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-on-inverse",
              "motion-reduce:transition-none",
            )}
            onClick={toast.actionProps.onClick}
          >
            {toast.actionProps.children}
          </button>
        )}
        <button
          type="button"
          aria-label="Lukk melding"
          className={cx(
            "relative -ml-1 inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-on-inverse/65",
            // A finger's reach, inside the toast's height.
            "pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5",
            "hover:bg-on-inverse/12 hover:text-on-inverse",
            "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-on-inverse",
            "motion-reduce:transition-none",
          )}
          onClick={() => manager.close(toast.id)}
        >
          <X size={16} />
        </button>
      </div>
    </div>
  );
}
