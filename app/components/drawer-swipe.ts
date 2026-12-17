/*
 * The phone drawers' swipe (drawer.tsx): a finger or a mouse drags a
 * drawer between its snap points or, past the lowest, away. Below a
 * drawer's full height its content swipes it; a scroller in it scrolls,
 * and only a pull down from the scroller's top moves the drawer. A
 * horizontal scroller keeps its own sideways swipes. Ported from Base UI's
 * drawer, whose thresholds and release rules it keeps.
 *
 * It moves the drawer by `--drawer-swipe-movement-y` on the popup, marked
 * `data-swiping` from the gesture's first movement (a tap leaves it be), and
 * lets go to a snap point by `letGo` or away by `onOpenChange`,
 * the release's speed setting how fast it leaves (`--drawer-swipe-strength`,
 * from 0.1 to 1). Let go to a point, it slides on at the finger's speed
 * (`glide`). Caught as it slides, it stops where it is (`caught`).
 */

export type DrawerSnapPoint = number | string;

export type DrawerChangeDetails = {
  reason: "swipe" | "escape-key";
  event?: Event;
  cancel(): void;
  readonly isCanceled: boolean;
};

export function changeDetails(
  reason: DrawerChangeDetails["reason"],
  event?: Event,
): DrawerChangeDetails {
  let canceled = false;
  return {
    reason,
    event,
    cancel: () => {
      canceled = true;
    },
    get isCanceled() {
      return canceled;
    },
  };
}

export type ResolvedPoint = { value: DrawerSnapPoint; height: number; offset: number };

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);

function pointHeight(point: DrawerSnapPoint, viewportHeight: number) {
  if (typeof point === "number")
    return point <= 1 ? clamp(point, 0, 1) * viewportHeight : point;
  const value = Number.parseFloat(point);
  return point.trim().endsWith("px") && Number.isFinite(value) ? value : null;
}

/**
 * Each snap point as the height that shows and the offset that puts it
 * there, from the top of the popup's height; fractions are of the
 * viewport's height. Points within a pixel of a later one are dropped.
 */
export function resolveSnapPoints(
  points: readonly DrawerSnapPoint[] | undefined,
  popupHeight: number,
  viewportHeight: number,
): ResolvedPoint[] {
  if (!points?.length || popupHeight <= 0 || viewportHeight <= 0) return [];
  const max = Math.min(popupHeight, viewportHeight);
  const resolved: ResolvedPoint[] = [];
  for (const value of points) {
    const height = pointHeight(value, viewportHeight);
    if (height === null) continue;
    const clamped = clamp(height, 0, max);
    resolved.push({ value, height: clamped, offset: Math.max(0, popupHeight - clamped) });
  }
  const kept: ResolvedPoint[] = [];
  for (let index = resolved.length - 1; index >= 0; index--) {
    const point = resolved[index];
    if (!kept.some((other) => Math.abs(other.height - point.height) <= 1)) kept.unshift(point);
  }
  return kept;
}

function closestIndex(values: number[], target: number) {
  let best = -1;
  let distance = Infinity;
  values.forEach((value, index) => {
    if (Math.abs(value - target) < distance) {
      distance = Math.abs(value - target);
      best = index;
    }
  });
  return best;
}

/** The offset `point` puts the drawer at, matched exactly or by height. */
export function snapOffset(
  points: ResolvedPoint[],
  point: DrawerSnapPoint | null,
  popupHeight: number,
  viewportHeight: number,
) {
  if (point === null) return null;
  const exact = points.find((other) => Object.is(other.value, point));
  if (exact) return exact.offset;
  const height = pointHeight(point, viewportHeight);
  if (height === null || !points.length) return null;
  const clamped = clamp(height, 0, Math.min(popupHeight, viewportHeight));
  return points[closestIndex(points.map((other) => other.height), clamped)].offset;
}

/** Dragged up past full height, it gives less and less. */
function dampPastTop(base: number, movement: number) {
  return base + movement >= 0 ? movement : -Math.sqrt(-(base + movement)) - base;
}

export type SwipeHost = {
  popup(): HTMLElement | null;
  viewport(): HTMLElement | null;
  open(): boolean;
  snapPoints(): readonly DrawerSnapPoint[] | undefined;
  /** The point it rests at, or null. */
  snapPoint(): DrawerSnapPoint | null;
  points(): ResolvedPoint[];
  activeOffset(): number | null;
  popupHeight(): number;
  /** How long its slide to a point takes, in ms: 0 when it moves at once. */
  slideDuration(): number;
  onSnapPointChange(point: DrawerSnapPoint | null, details: DrawerChangeDetails): void;
  /**
   * Let go to a point: it is placed there at once, for its slide to set off
   * this frame, and `onSnapPointChange` follows once it is under way.
   */
  letGo(point: DrawerSnapPoint, details: DrawerChangeDetails): void;
  onOpenChange(open: boolean, details: DrawerChangeDetails): void;
  /** The keyboard's watch, while there is one, told of each touch. */
  keyboard(): {
    touchStart(event: TouchEvent): void;
    touchMove(event: TouchEvent): void;
    touchEnd(event: TouchEvent): void;
    touchCancel(): void;
  } | null;
};

const swipeIgnore = "[data-base-ui-swipe-ignore]";
const contentSelector = "[data-drawer-content]";
/** What a mouse can't drag the drawer by. */
const interactive = 'button,a,input,select,textarea,label,[role="button"]';
const minSwipe = 10;
const fastSwipe = 0.5;
const snapVelocity = 0.5;
/**
 * A touch on a drawer sliding to a point stops it there, over its scroller
 * too, while it has this far still to go (px); closer, the slide is all but
 * over, and the touch is the content's.
 */
const catchDistance = 12;

/**
 * Let go, a drawer settles as a critically damped spring would, set off at
 * the finger's speed: position 1 − (1 + (k − u)s)·e^(−ks) over its slide's
 * time s, u its start speed over the slide's average. As a cubic-bézier
 * (fitted offline, within 2%), so the compositor runs it in every browser,
 * as it does the popup's own curve: `cubic-bezier(x1, u·x1, x2, 1)`, by u.
 * Over three quarters of the drawer's own time it is as quick as that curve
 * (90% of the way in 160–190 ms) from any speed, a held finger's too.
 */
const springStiffness = 7;
const springCurves: readonly (readonly [u: number, x1: number, x2: number])[] = [
  [0, 0.17, 0.12],
  [0.5, 0.18, 0.13],
  [1, 0.19, 0.14],
  [1.5, 0.2, 0.16],
  [2, 0.21, 0.19],
  [2.5, 0.22, 0.23],
  [3, 0.22, 0.28],
  [3.5, 0.22, 0.34],
  [4, 0.2, 0.35],
  [4.5, 0.19, 0.37],
  [5, 0.18, 0.38],
  [5.5, 0.17, 0.38],
  [6, 0.16, 0.37],
  [6.5, 0.15, 0.35],
  [7, 0.15, 0.38],
];
const springLength = 0.75;

/** The spring's curve set off at `u` times its average speed (0 to `springStiffness`). */
function springCurve(u: number) {
  const step = springCurves[1][0];
  const at = Math.min(springCurves.length - 1, Math.max(0, u / step));
  const [, a1, a2] = springCurves[Math.floor(at)];
  const [, b1, b2] = springCurves[Math.ceil(at)];
  const share = at - Math.floor(at);
  const x1 = a1 + (b1 - a1) * share;
  const x2 = a2 + (b2 - a2) * share;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return `cubic-bezier(${round(x1)},${round(u * x1)},${round(x2)},1)`;
}

/** The popup's slide to a point, a CSS transition of its transform. */
export function slideOf(popup: HTMLElement) {
  return popup
    .getAnimations()
    .find(
      (animation): animation is CSSTransition =>
        animation instanceof CSSTransition &&
        animation.transitionProperty === "transform" &&
        animation.playState === "running",
    );
}

/** When each popup was last let go to glide, until its slide takes it. */
const releases = new WeakMap<HTMLElement, number>();
/**
 * The most a slide is set back to its release: a page held up longer jumps
 * no further ahead, as if the finger had been let go that much later.
 */
const releaseLag = 34;

/**
 * When `popup` was let go to glide, on the document's timeline (as
 * `event.timeStamp`), for its slide to have started then, once: started as
 * the browser gets to it, two frames on, its first frame showed the drawer
 * where the finger left it, and it went on from there, late.
 */
export function takeRelease(popup: HTMLElement) {
  const time = releases.get(popup);
  releases.delete(popup);
  return time ?? null;
}

/** How far down the popup is drawn now, its transform's own. */
function drawnOffset(popup: HTMLElement) {
  return new DOMMatrixReadOnly(getComputedStyle(popup).transform).m42;
}

type Axis = "x" | "y";

function scrollable(element: Element, axis: Axis) {
  if (!(element instanceof HTMLElement)) return false;
  const style = getComputedStyle(element);
  const overflow = axis === "y" ? style.overflowY : style.overflowX;
  if (overflow !== "auto" && overflow !== "scroll") return false;
  return axis === "y"
    ? element.scrollHeight > element.clientHeight
    : element.scrollWidth > element.clientWidth;
}

/** The nearest scroller on `axis` from `target` up to `root`, `root` included. */
function scrollerOf(target: Element | null, root: Element, axis: Axis) {
  for (let node = target; node && node !== root; node = node.parentElement)
    if (scrollable(node, axis)) return node as HTMLElement;
  return scrollable(root, axis) ? (root as HTMLElement) : null;
}

/** A text selection in `root`, which a drag would otherwise undo. */
function selectingText(root: Element) {
  const active = document.activeElement;
  if (
    (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) &&
    root.contains(active) &&
    active.selectionStart !== null &&
    active.selectionEnd !== null &&
    active.selectionStart < active.selectionEnd
  )
    return true;
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed) return false;
  const element = (node: Node | null) =>
    node instanceof Element ? node : (node?.parentElement ?? null);
  return (
    selection.containsNode(root, true) ||
    root.contains(element(selection.anchorNode)) ||
    root.contains(element(selection.focusNode))
  );
}

type Gesture = {
  pointerId: number | null;
  x: number;
  y: number;
  time: number | null;
  /** Its origin moves to the first move, which iOS sends late. */
  first: boolean;
  direction: "up" | "down" | null;
  dy: number;
  /** How far from its point the drawer was as it began: a slide caught. */
  base: number;
  /** Moving the drawer (`data-swiping`), from its first movement. */
  engaged: boolean;
  /** Begun on the drawer as it slid, stopping it. */
  caught: boolean;
  sample: { y: number; time: number } | null;
  velocity: number;
};

type TouchState = {
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  scroller: HTMLElement | null;
  crossScroller: boolean;
  allowSwipe: boolean | null;
  keepCrossScroll: boolean;
  attributed: boolean;
};

export function createDrawerSwipe(host: SwipeHost) {
  let gesture: Gesture | null = null;
  let pending: { x: number; y: number } | null = null;
  let touch: TouchState | null = null;
  let ignoreTouch = false;
  let lastPointer = "";
  /** Where it rested before a swipe away, to go back to if it stays. */
  let pendingClose: DrawerSnapPoint | null | undefined;

  const snapped = () => (host.snapPoints()?.length ?? 0) > 0;
  /** The movement last written, as drawn. */
  let movement = 0;

  function writeMovement(dy: number) {
    const popup = host.popup();
    if (!popup) return;
    movement = snapped() ? dampPastTop(host.activeOffset() ?? 0, dy) : dy;
    popup.style.setProperty("--drawer-swipe-movement-y", `${movement}px`);
  }

  function canStart(at: Element | null) {
    const popup = host.popup();
    return !!popup && !!at && popup.contains(at);
  }

  /**
   * Sliding to a point as a gesture begins: how far from the point it is
   * now, to stop it there rather than at the point (which taking its
   * transition away would do). Closer than `near`, it is let finish.
   */
  function caught(popup: HTMLElement, near = 0) {
    if (
      !snapped() ||
      !host.open() ||
      popup.hasAttribute("data-starting-style") ||
      popup.hasAttribute("data-ending-style") ||
      !slideOf(popup)
    )
      return 0;
    const distance = drawnOffset(popup) - (host.activeOffset() ?? 0);
    return Math.abs(distance) < near ? 0 : distance;
  }

  /** Ends the last let-go's own pace (`glide`). */
  let stopGlide = () => {};

  /** The let-go's own pace, its speed and length (`glide`), set aside. */
  function clearGlide(popup: HTMLElement | null) {
    stopGlide();
    if (popup) releases.delete(popup);
    popup?.style.removeProperty("transition-timing-function");
    popup?.style.removeProperty("transition-duration");
  }

  /**
   * Let go, it springs on to its point from the finger's speed (see
   * `springCurves`), a flick faster than the spring's own start in less
   * time. Native sheets settle so. At one pace for all it lurched off after
   * a slow drag and braked a fast one; eased from the finger's speed alone,
   * it crawled after a slow one.
   */
  function glide(popup: HTMLElement, from: number, to: number, velocity: number, time: number) {
    clearGlide(popup);
    const duration = host.slideDuration() * springLength;
    const distance = Math.abs(to - from);
    if (!(duration > 0) || distance < 2) return;
    // The release's speed towards the point, in px/ms.
    const toward = velocity * Math.sign(to - from);
    // As the slide's speed over its average.
    const start = (toward * duration) / distance;
    const length =
      start > springStiffness
        ? Math.max(duration / 2, (springStiffness * distance) / toward)
        : duration;
    popup.style.transitionTimingFunction = springCurve(
      Math.min(springStiffness, Math.max(0, start)),
    );
    popup.style.transitionDuration = `${Math.round(length)}ms`;
    releases.set(popup, Math.max(time, performance.now() - releaseLag));
    // Its own pace for this slide alone.
    const done = (event: TransitionEvent) => {
      if (event.target === popup && event.propertyName === "transform") clearGlide(popup);
    };
    const timer = window.setTimeout(() => clearGlide(popup), length + 100);
    popup.addEventListener("transitionend", done);
    popup.addEventListener("transitioncancel", done);
    stopGlide = () => {
      stopGlide = () => {};
      window.clearTimeout(timer);
      popup.removeEventListener("transitionend", done);
      popup.removeEventListener("transitioncancel", done);
    };
  }

  function start(x: number, y: number, time: number, pointerId: number | null) {
    const popup = host.popup();
    if (!popup) return null;
    const started: Gesture = {
      pointerId,
      x,
      y,
      time,
      first: true,
      direction: null,
      dy: 0,
      base: caught(popup, catchDistance),
      engaged: false,
      caught: false,
      sample: { y: 0, time },
      velocity: 0,
    };
    gesture = started;
    if (pointerId !== null) {
      try {
        popup.setPointerCapture(pointerId);
      } catch {
        /* gone already */
      }
      // A mouse drag doesn't select, and drops what it had selected.
      const selection = document.getSelection();
      if (selection && !selection.isCollapsed && selectingText(popup)) selection.removeAllRanges();
    }
    clearGlide(popup);
    // Caught sliding, it stops at once, and the touch is only that: not a
    // tap on what it landed on. Otherwise it is left be until the gesture
    // moves, so a tap costs it nothing.
    if (started.base !== 0) {
      engage(started);
      started.caught = true;
    }
    return started;
  }

  /**
   * The click a tap that caught the drawer ends in, dropped: the touch
   * stopped the drawer, as on a native sheet, and pressed nothing. (A drag
   * ends in none.)
   */
  function swallowClick() {
    const swallow = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      stop();
    };
    const stop = () => {
      window.clearTimeout(timer);
      document.removeEventListener("click", swallow, { capture: true });
    };
    const timer = window.setTimeout(stop, 600);
    document.addEventListener("click", swallow, { capture: true });
  }

  /** The drawer follows the gesture from here, where it was. */
  function engage(current: Gesture) {
    const popup = host.popup();
    if (!popup) return;
    // Still sliding as it begins to move: from where it is drawn.
    const left = current.base === 0 ? caught(popup) : 0;
    if (left !== 0) current.base = left - current.dy;
    current.engaged = true;
    popup.style.transition = "none";
    popup.setAttribute("data-swiping", "");
    writeMovement(current.base + current.dy);
  }

  function move(x: number, y: number, time: number) {
    const current = gesture;
    if (!current) return;
    if (current.first) {
      current.first = false;
      current.x = x;
      current.y = y;
      current.time = time;
    }
    const rawX = x - current.x;
    const rawY = y - current.y;
    if (!current.direction && Math.abs(rawY) > Math.abs(rawX)) {
      const candidate = rawY > 0 ? "down" : "up";
      if (candidate === "down" || snapped()) current.direction = candidate;
    }
    // Without snap points it only goes down; up, it gives less and less.
    const dy = snapped() || rawY >= 0 ? rawY : -Math.sqrt(-rawY);
    if (dy !== current.dy) {
      current.dy = dy;
      if (current.engaged) writeMovement(current.base + dy);
      else engage(current);
    }
    const sample = current.sample;
    if (sample && time > sample.time)
      current.velocity = (dy - sample.y) / Math.max(time - sample.time, 16);
    current.sample = { y: dy, time };
  }

  function restoreTransition() {
    const popup = host.popup();
    popup?.style.removeProperty("transition");
    popup?.removeAttribute("data-swiping");
  }

  function clearRelease() {
    const popup = host.popup();
    if (!popup) return;
    popup.removeAttribute("data-swipe-dismiss");
    popup.removeAttribute("data-ending-style");
    popup.style.setProperty("--drawer-swipe-strength", "1");
  }

  /** How fast it leaves, by how fast it was let go and how far it has to go. */
  function strength(dy: number, average: number, release: number) {
    const popup = host.popup();
    const size = popup?.offsetHeight ?? 0;
    if (size <= 0) return 1;
    const remaining = Math.max(0, size - ((snapped() ? host.activeOffset() : 0) ?? 0) - dy);
    if (remaining <= 0) return 1;
    const velocity = release !== 0 ? release : average;
    if (velocity <= 0.2) return 1;
    const duration = clamp(remaining / clamp(velocity, 0.2, 4), 80, 360);
    return 0.1 + ((duration - 80) / 280) * 0.9;
  }

  function startRelease(dy: number, average: number, release: number) {
    const popup = host.popup();
    if (!popup) return;
    popup.setAttribute("data-swipe-dismiss", "");
    popup.style.removeProperty("transition");
    popup.setAttribute("data-ending-style", "");
    popup.style.setProperty("--drawer-swipe-strength", `${strength(dy, average, release)}`);
  }

  /** Let go: "away" when it goes away, or the point it settles at. */
  function release(
    current: Gesture,
    average: number,
    released: number,
    event: Event,
  ): ResolvedPoint | "away" | null {
    const { dy, direction } = current;
    if (!snapped()) {
      if (!direction || dy <= 0) return null;
      const height = host.popup()?.offsetHeight ?? 0;
      if (average < fastSwipe && dy <= Math.max(height * 0.5, minSwipe)) return null;
      startRelease(dy, average, released);
      return "away";
    }
    const height = host.popupHeight();
    const points = host.points();
    if (!height || !points.length) return null;
    const dragDirection = Math.sign(dy);
    let velocity = released;
    // A finger turning back at the end doesn't flip the decision.
    if (
      dragDirection !== 0 &&
      Math.abs(dy) >= minSwipe &&
      Math.sign(velocity) !== 0 &&
      Math.sign(velocity) !== dragDirection
    )
      velocity = average;
    // Where the gesture took it from: its point, or where a slide was caught.
    const from = (host.activeOffset() ?? 0) + current.base;
    const target = clamp(from + dy, 0, height);
    const settle = (point: ResolvedPoint) => {
      host.letGo(point.value, changeDetails("swipe", event));
      return point;
    };
    const away = (fallback: ResolvedPoint) => {
      // A gesture never taken as vertical may settle, but not close.
      if (!direction) return settle(fallback);
      const details = changeDetails("swipe", event);
      host.onSnapPointChange(null, details);
      if (details.isCanceled) return null;
      pendingClose = host.snapPoint();
      startRelease(current.base + dy, average, released);
      return "away";
    };
    // Snap points in order, one step at a time.
    const ordered = [...points].sort((a, b) => a.offset - b.offset);
    const offsets = ordered.map((point) => point.offset);
    const currentIndex = closestIndex(offsets, from);
    let point = ordered[closestIndex(offsets, target)];
    let effective = target;
    if (
      dragDirection !== 0 &&
      Math.sign(velocity) === dragDirection &&
      Math.abs(velocity) >= snapVelocity
    ) {
      const next = clamp(currentIndex + dragDirection, 0, ordered.length - 1);
      if (next !== currentIndex) {
        const adjacent = ordered[next];
        if (dragDirection > 0 ? target < adjacent.offset : target > adjacent.offset) {
          point = adjacent;
          effective = adjacent.offset;
        }
      } else if (dragDirection > 0) return away(point);
    }
    if (Math.abs(effective - height) < Math.abs(effective - point.offset)) return away(point);
    return settle(point);
  }

  /** Swiped away: closes, or comes back if that's refused. */
  function dismiss(event: Event) {
    const details = changeDetails("swipe", event);
    host.onOpenChange(false, details);
    const back = () => {
      if (pendingClose !== undefined)
        host.onSnapPointChange(pendingClose, changeDetails("swipe", event));
      pendingClose = undefined;
      clearRelease();
      writeMovement(0);
    };
    if (details.isCanceled) return back();
    const points = host.snapPoints();
    if (points?.length) host.onSnapPointChange(points[0], changeDetails("swipe", event));
    // Controlled: whether it closed shows a frame on.
    requestAnimationFrame(() => {
      if (host.open()) back();
      else pendingClose = undefined;
    });
  }

  function end(event: Event, time: number) {
    const current = gesture;
    pending = null;
    if (!current) return;
    gesture = null;
    const popup = host.popup();
    if (popup && current.pointerId !== null) {
      try {
        popup.releasePointerCapture(current.pointerId);
      } catch {
        /* gone already */
      }
    }
    const duration = current.time !== null && time > current.time ? time - current.time : 0;
    const average = duration > 0 ? current.dy / Math.max(duration, 50) : 0;
    let released = current.velocity;
    if (current.sample && time >= current.sample.time) {
      const age = time - current.sample.time;
      if (age <= 80) {
        const sampled = (current.dy - current.sample.y) / Math.max(age, 16);
        if (sampled !== 0) released = sampled;
      } else released = 0;
    }
    if (current.caught && Math.abs(current.dy) < minSwipe) swallowClick();
    // Where it is drawn as it's let go, from its point as it was.
    const drawn = (host.activeOffset() ?? 0) + movement;
    const landing = release(current, average, released, event);
    restoreTransition();
    if (landing === "away") return dismiss(event);
    writeMovement(0);
    if (landing && popup && current.engaged) glide(popup, drawn, landing.offset, released, time);
  }

  /** A press of another button mid-drag drops it where it began. */
  function cancel() {
    const current = gesture;
    gesture = null;
    pending = null;
    if (!current) return;
    restoreTransition();
    writeMovement(0);
  }

  function startTouch(target: Element | null, x: number, y: number, time: number, fromEdge: boolean) {
    const popup = host.popup();
    const viewport = host.viewport();
    if (!popup || !viewport) return null;
    if (!fromEdge && (scrollerOf(target, viewport, "y") || hasScrollerIn(target, popup)))
      return null;
    return start(x, y, time, null);
  }

  function hasScrollerIn(target: Element | null, root: Element) {
    for (let node = target; node && node !== root; node = node.parentElement)
      if (scrollable(node, "y")) return true;
    return false;
  }

  /** A touch move the drawer takes, past the scrollers' say. */
  function touchMove(event: TouchEvent, x: number, y: number) {
    const viewport = host.viewport();
    const popup = host.popup();
    if (!viewport || !popup) return;
    if (!gesture && pending) {
      const at = document.elementFromPoint(x, y);
      if (canStart(at) && !selectingText(popup)) {
        const from = pending;
        const target = at ?? (event.target as Element | null);
        const scroller = scrollerOf(target, viewport, "y");
        let fromEdge = false;
        if (scroller && (popup.contains(scroller) || scroller.contains(popup))) {
          const dy = y - from.y;
          if (dy === 0) return;
          const max = scroller.scrollHeight - scroller.clientHeight;
          const edge =
            (dy > 0 && scroller.scrollTop <= 0) ||
            (dy < 0 && snapped() && scroller.scrollTop >= Math.max(0, max));
          if (!edge) return;
          fromEdge = true;
        }
        const started = startTouch(target, x, y, event.timeStamp, fromEdge);
        if (started) {
          // From the scroller's edge, the whole pull counts, so a flick
          // can close it.
          if (fromEdge) {
            started.x = from.x;
            started.y = from.y;
            started.first = false;
          }
          pending = null;
        }
      }
    }
    move(x, y, event.timeStamp);
  }

  /**
   * Whether a native sideways scroll has this move: decided once a gesture
   * passes 6px either way, and only where there is one to scroll.
   */
  function yieldToCrossScroll(state: TouchState, event: TouchEvent, x: number, y: number) {
    if (state.keepCrossScroll) return true;
    if (state.attributed || state.allowSwipe === true || !state.crossScroller) return false;
    if (!event.cancelable) {
      state.keepCrossScroll = true;
      return true;
    }
    const along = Math.abs(y - state.startY);
    const across = Math.abs(x - state.startX);
    if (across >= 6 && across > along + 2) {
      state.keepCrossScroll = true;
      return true;
    }
    if (along >= 6) {
      state.attributed = true;
      return false;
    }
    return true;
  }

  return {
    /** On the viewport: a mouse or pen drags from outside the content. */
    pointerDown(event: PointerEvent) {
      lastPointer = event.pointerType;
      if (!host.open() || event.pointerType === "touch") return;
      if (event.defaultPrevented || event.button !== 0) return;
      const popup = host.popup();
      const at = document.elementFromPoint(event.clientX, event.clientY);
      if (!popup || !at || !canStart(at)) return;
      if (at.closest(swipeIgnore) || at.closest(contentSelector) || at.closest(interactive))
        return;
      if (hasScrollerIn(at, popup)) return;
      start(event.clientX, event.clientY, event.timeStamp, event.pointerId);
    },
    pointerMove(event: PointerEvent) {
      if (event.pointerType === "touch" || !gesture || gesture.pointerId === null) return;
      const primary = event.buttons % 2 === 1;
      if (event.buttons !== 0 && !primary) return cancel();
      event.preventDefault();
      move(event.clientX, event.clientY, event.timeStamp);
      // Released already (a fast trackpad flick): this is the release.
      if (event.buttons === 0) end(event, event.timeStamp);
    },
    pointerUp(event: PointerEvent) {
      lastPointer = "";
      if (event.pointerType === "touch") return;
      end(event, event.timeStamp);
    },
    touchStart(event: TouchEvent) {
      if (lastPointer === "pen") {
        lastPointer = "";
        touch = null;
        ignoreTouch = false;
        return;
      }
      const first = event.touches[0];
      const viewport = host.viewport();
      const popup = host.popup();
      touch = null;
      ignoreTouch = false;
      if (!host.open() || !first || !viewport || !popup) return;
      if (
        event
          .composedPath()
          .some((node) => node instanceof HTMLInputElement && node.type === "range")
      )
        return;
      const target = event.target as Element | null;
      if (!target || !viewport.contains(target)) {
        ignoreTouch = true;
        return;
      }
      host.keyboard()?.touchStart(event);
      const at = document.elementFromPoint(first.clientX, first.clientY);
      if (at?.closest(swipeIgnore)) {
        ignoreTouch = true;
        return;
      }
      // A drawer still sliding is caught by a touch anywhere on it, its
      // scroller's too: the touch moves the drawer, as a native sheet's does.
      const sliding = canStart(at) && caught(popup, catchDistance) !== 0;
      const scroller = sliding ? null : scrollerOf(target, viewport, "y");
      touch = {
        startX: first.clientX,
        startY: first.clientY,
        lastX: first.clientX,
        lastY: first.clientY,
        scroller,
        crossScroller: scrollerOf(target, viewport, "x") !== null,
        allowSwipe: scroller ? (scroller.scrollTop <= 0 ? null : false) : null,
        keepCrossScroll: false,
        attributed: false,
      };
      if (event.defaultPrevented) return;
      pending = { x: first.clientX, y: first.clientY };
      if (!canStart(at) || selectingText(popup)) return;
      if (startTouch(at ?? target, first.clientX, first.clientY, event.timeStamp, sliding))
        pending = null;
    },
    /** On the document, capturing, not passive: it may claim the move. */
    nativeTouchMove(event: TouchEvent) {
      host.keyboard()?.touchMove(event);
      const state = touch;
      const first = event.touches[0];
      const viewport = host.viewport();
      if (ignoreTouch || !state || !first || !viewport) return;
      const x = first.clientX;
      const y = first.clientY;
      const delta = y - state.lastY;
      state.lastX = x;
      state.lastY = y;
      // Pinching, or adjusting a selection, is left alone.
      if (event.touches.length === 2 || selectingText(viewport) || !host.open()) return;
      if (yieldToCrossScroll(state, event, x, y)) return;
      const scroller = state.scroller;
      if (!scroller) {
        if (event.cancelable) event.preventDefault();
        // Claimed before React's handlers see it: dispatching each move
        // through React redrew the drawer's content every frame.
        event.stopPropagation();
        touchMove(event, x, y);
        return;
      }
      if (scroller.scrollHeight - scroller.clientHeight <= 0) {
        if (event.cancelable) event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (delta !== 0) {
        const fromTop = delta > 0 && scroller.scrollTop <= 0;
        if (!state.allowSwipe) {
          if (event.cancelable && fromTop) {
            state.allowSwipe = true;
            event.preventDefault();
          } else state.allowSwipe = false;
        } else if (event.cancelable) event.preventDefault();
      }
      if (state.allowSwipe === true) {
        event.stopPropagation();
        touchMove(event, x, y);
      }
    },
    touchEnd(event: TouchEvent) {
      host.keyboard()?.touchEnd(event);
      touch = null;
      ignoreTouch = false;
      lastPointer = "";
      end(event, event.timeStamp);
    },
    touchCancel(event: TouchEvent) {
      host.keyboard()?.touchCancel();
      touch = null;
      ignoreTouch = false;
      lastPointer = "";
      end(event, event.timeStamp);
    },
    /** Opened again: at rest, and not leaving. */
    reset() {
      gesture = null;
      pending = null;
      restoreTransition();
      writeMovement(0);
      clearRelease();
      clearGlide(host.popup());
    },
  };
}
