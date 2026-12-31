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
 * lets go to a snap point by `letGo` or away by `onOpenChange`. Either way
 * it goes on at the finger's speed (`glide`, `startRelease`), marked
 * `data-let-go` until it has arrived, which lets it in Lesemodus too, where
 * nothing else moves (globals.css). Caught as it slides, it stops where it is
 * (`caught`); on its way up to full height, a swipe on up scrolls its content
 * at once (`rising`). Without snap points it goes away by the modal sheets' rule
 * (`letGoAway`), or back. One that's `fixed` stays put: a page, not a sheet.
 */

import { goesOn, markLetGo } from "../lib/media";
import { fingerSpeed, leaveTiming, letGoAway, springTiming } from "../lib/sheet-spring";
import { headerPoint, slideOf, startSlide } from "./drawer-follow";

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

function pointHeight(point: DrawerSnapPoint, viewportHeight: number, headerHeight: number) {
  if (typeof point === "number")
    return point <= 1 ? clamp(point, 0, 1) * viewportHeight : point;
  if (point === headerPoint) return headerHeight;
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
  headerHeight = 0,
): ResolvedPoint[] {
  if (!points?.length || popupHeight <= 0 || viewportHeight <= 0) return [];
  const max = Math.min(popupHeight, viewportHeight);
  const resolved: ResolvedPoint[] = [];
  for (const value of points) {
    const height = pointHeight(value, viewportHeight, headerHeight);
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
  headerHeight = 0,
) {
  if (point === null) return null;
  const exact = points.find((other) => Object.is(other.value, point));
  if (exact) return exact.offset;
  const height = pointHeight(point, viewportHeight, headerHeight);
  if (height === null || !points.length) return null;
  const clamped = clamp(height, 0, Math.min(popupHeight, viewportHeight));
  return points[closestIndex(points.map((other) => other.height), clamped)].offset;
}

const minSwipe = 10;
const snapVelocity = 0.5;
/**
 * Folded to its header, a drawer is out of the way, not gone: a swipe down
 * from the height over it stops there. Flung (this fast, in px/ms, some twice
 * an ordinary swipe), it goes on past it and away, where that speed would
 * take it off the screen within `flingCarry` ms: the faster, the shorter it
 * need be.
 */
const flingVelocity = 2;
const flingCarry = 150;

/**
 * Where a drawer let go settles: at one of its `points`, or past the lowest
 * (`away`). Dragged `dy` from the offset `from`, let go at `velocity` px/ms,
 * down positive: at the point nearest to where it is, or the next one on from
 * a flick. One step at a time, but for a fling past its header.
 */
export function landing({
  points,
  height,
  from,
  dy,
  velocity,
}: {
  points: readonly ResolvedPoint[];
  /** The popup's: past it, it is gone. */
  height: number;
  from: number;
  dy: number;
  velocity: number;
}): { point: ResolvedPoint; away: boolean } {
  const target = clamp(from + dy, 0, height);
  const direction = Math.sign(dy);
  const ordered = [...points].sort((a, b) => a.offset - b.offset);
  const offsets = ordered.map((point) => point.offset);
  const current = closestIndex(offsets, from);
  let point = ordered[closestIndex(offsets, target)];
  let effective = target;
  if (direction !== 0 && Math.sign(velocity) === direction && Math.abs(velocity) >= snapVelocity) {
    const next = clamp(current + direction, 0, ordered.length - 1);
    if (next === current) {
      if (direction > 0) return { point, away: true };
    } else {
      const adjacent = ordered[next];
      if (
        adjacent.value === headerPoint &&
        // From where it floats over what is behind it, not from its full height.
        offsets[current] > 0.5 &&
        velocity >= flingVelocity &&
        target + velocity * flingCarry >= height
      )
        return { point: adjacent, away: true };
      if (direction > 0 ? target < adjacent.offset : target > adjacent.offset) {
        point = adjacent;
        effective = adjacent.offset;
      }
    }
  }
  return { point, away: Math.abs(effective - height) < Math.abs(effective - point.offset) };
}

/** Dragged up past full height, it gives less and less. */
function dampPastTop(base: number, movement: number) {
  return base + movement >= 0 ? movement : -Math.sqrt(-(base + movement)) - base;
}

export type SwipeHost = {
  popup(): HTMLElement | null;
  viewport(): HTMLElement | null;
  open(): boolean;
  /** Nothing drags it: what it holds scrolls, and no more. */
  fixed(): boolean;
  snapPoints(): readonly DrawerSnapPoint[] | undefined;
  /** The point it rests at, or null. */
  snapPoint(): DrawerSnapPoint | null;
  points(): ResolvedPoint[];
  activeOffset(): number | null;
  popupHeight(): number;
  /** About to be dragged: what its points are measured by is measured anew. */
  measure(): void;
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
/** What stands on the screen over the drawer and drags it as its own content does (the list's dock). */
const dockSelector = "[data-drawer-dock]";
/** What a mouse can't drag the drawer by. */
const interactive = 'button,a,input,select,textarea,label,[role="button"]';
/** But for the grip, a button that a press steps the drawer by. */
const gripSelector = "[data-drawer-grip]";
/**
 * A pull begun this near its scroller's top, in px, goes on to move the
 * drawer once the scroller is there; from farther down it only scrolls.
 */
const handOver = 120;
/** How far a finger goes before its first move is told, about (iOS some 10px). */
const slop = 12;
/**
 * A touch on a drawer sliding to a point stops it there, over its scroller
 * too, while it has this far still to go (px); closer, the slide is all but
 * over, and the touch is the content's.
 */
const catchDistance = 12;

/** Swiped away and still open after this long (ms, of frames drawn), its parent keeps it: it comes back. */
const refusedAfter = 250;

/**
 * Of a drawer's own time to a point, what it takes let go: as quick then as
 * its own curve (90% of the way in 160–190 ms) from any speed, a held
 * finger's too.
 */
const springLength = 0.75;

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
  /** What has a mouse's or a pen's moves: the grip pressed, so a press that doesn't drag clicks it, or the popup. */
  captor: Element | null;
  x: number;
  y: number;
  time: number | null;
  /** Its origin moves to the first move, which iOS sends late. */
  first: boolean;
  /** How far that first move had come already, while it's the only one. */
  late: number;
  direction: "up" | "down" | null;
  dy: number;
  /** How far from its point the drawer was as it began: a slide caught. */
  base: number;
  /** Moving the drawer (`data-swiping`), from its first movement. */
  engaged: boolean;
  /** Begun on the drawer as it slid, stopping it. */
  caught: boolean;
};

type TouchState = {
  startX: number;
  startY: number;
  startTime: number;
  lastX: number;
  lastY: number;
  scroller: HTMLElement | null;
  crossScroller: boolean;
  allowSwipe: boolean | null;
  keepCrossScroll: boolean;
  attributed: boolean;
  /** The drawer's scroller, and how far it was scrolled as the touch began, to tell whether it is still going. */
  list: HTMLElement | null;
  listTop: number;
  /** Begun on its scroller as the drawer slid up to full height. */
  rising: boolean;
};

export function createDrawerSwipe(host: SwipeHost) {
  let gesture: Gesture | null = null;
  let pending: { x: number; y: number } | null = null;
  let touch: TouchState | null = null;
  const speed = fingerSpeed();
  let ignoreTouch = false;
  let lastPointer = "";
  /** Lets the scroller held still for a swipe go (`holdStill`). */
  let letScroll = () => {};
  /**
   * Its scroller held still while the drawer moves. Still going from a flick,
   * it would scroll on within the moving drawer; and of a touch the browser
   * already scrolls by (iOS, caught mid-flick, gives none of its moves back),
   * it would follow the finger too.
   */
  function holdStill(list: HTMLElement | null) {
    letScroll();
    if (!list) return;
    const own = list.style.overflowY;
    list.style.overflowY = "hidden";
    letScroll = () => {
      list.style.overflowY = own;
      letScroll = () => {};
    };
  }
  /** Takes back what `unlock` gave. */
  let relock = () => {};
  /**
   * Let go to full height, its scroller scrolls from then on, not once its
   * parent has heard and drawn it so: locked till then, it had nothing for a
   * swipe right after to scroll. Until it is dragged, or touched lower down:
   * nothing of its scroller's changes while a flick may be going.
   */
  function unlock(popup: HTMLElement) {
    relock();
    const list = popup.querySelector<HTMLElement>("[data-drawer-scroll]");
    if (!list) return;
    list.style.overflowY = "auto";
    relock = () => {
      list.style.removeProperty("overflow-y");
      relock = () => {};
    };
  }
  /** Where it rested before a swipe away, to go back to if it stays. */
  let pendingClose: DrawerSnapPoint | null | undefined;
  /** Let go to leave, until it has closed or come back (`dismiss`): no touch takes hold of it. */
  let leaving = false;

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
    if (!popup || !at) return false;
    return popup.contains(at) || (!!at.closest(dockSelector) && !!host.viewport()?.contains(at));
  }

  /**
   * Sliding to a point as a gesture begins: how far from the point it is
   * now, to stop it there rather than at the point (which taking its
   * transition away would do). Closer than `near`, it is let finish.
   */
  function caught(popup: HTMLElement, near = 0) {
    if (
      !host.open() ||
      popup.hasAttribute("data-starting-style") ||
      popup.hasAttribute("data-ending-style") ||
      !slideOf(popup)
    )
      return 0;
    const distance = drawnOffset(popup) - (host.activeOffset() ?? 0);
    return Math.abs(distance) < near ? 0 : distance;
  }

  /** Rests, or is sliding to rest, at its full height. */
  const toFull = () => {
    const top = host.points().reduce((least, point) => Math.min(least, point.offset), Infinity);
    return host.activeOffset() === top;
  };

  /** Ends the last let-go's own pace (`glide`). */
  let stopGlide = () => {};

  /** The let-go's own pace, its speed and length (`glide`), set aside. */
  function clearGlide(popup: HTMLElement | null) {
    stopGlide();
    if (!popup) return;
    releases.delete(popup);
    markLetGo(popup, false);
    popup.style.removeProperty("transition-timing-function");
    popup.style.removeProperty("transition-duration");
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
    const { duration: length, easing } = springTiming(
      distance,
      velocity * Math.sign(to - from),
      duration,
    );
    popup.style.transitionTimingFunction = easing;
    popup.style.transitionDuration = `${length}ms`;
    markLetGo(popup, true);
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

  function start(
    x: number,
    y: number,
    time: number,
    pointerId: number | null,
    { grip = null, docked = false }: { grip?: Element | null; docked?: boolean } = {},
  ) {
    const popup = host.popup();
    if (!popup) return null;
    host.measure();
    const captor = pointerId === null ? null : (grip ?? popup);
    const started: Gesture = {
      pointerId,
      captor,
      x,
      y,
      time,
      first: true,
      late: 0,
      direction: null,
      dy: 0,
      // The dock stands still as the drawer slides under it: a tap there is
      // its own, and only a drag catches the drawer (`engage`).
      base: docked ? 0 : caught(popup, catchDistance),
      engaged: false,
      caught: false,
    };
    gesture = started;
    speed.start(y, time);
    if (captor && pointerId !== null) {
      try {
        captor.setPointerCapture(pointerId);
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
   * stopped the drawer, as on a native sheet, and pressed nothing. (A
   * finger's drag ends in none; a mouse's by the grip in one.)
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
    relock();
    if (touch?.list && Math.abs(touch.list.scrollTop - touch.listTop) > 0.5) holdStill(touch.list);
    popup.style.transition = "none";
    popup.setAttribute("data-swiping", "");
    writeMovement(current.base + current.dy);
  }

  function move(x: number, y: number, time: number) {
    const current = gesture;
    if (!current) return;
    if (current.first) {
      // The drawer sets off from where it stands, as a native sheet does:
      // sent at once to where the finger had got to, it jumped.
      current.first = false;
      current.late = y - current.y;
      current.x = x;
      current.y = y;
      current.time = time;
    } else current.late = 0;
    speed.move(y, time);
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
    clearGlide(popup);
  }

  /** Off below the screen from where it was let go, on at the finger's speed. */
  function startRelease(average: number, released: number) {
    const popup = host.popup();
    if (!popup) return;
    clearGlide(popup);
    // Every read before the writes: one between them styled it as gone while
    // it still had no transition, and it was, in one frame.
    const moves = goesOn();
    const drawn = (host.activeOffset() ?? 0) + movement;
    const { duration, easing } = leaveTiming(
      Math.max(0, popup.offsetHeight - drawn),
      Math.max(released, average * 0.5),
    );
    restoreTransition();
    if (moves) {
      popup.style.transitionTimingFunction = easing;
      popup.style.transitionDuration = `${duration}ms`;
      markLetGo(popup, true);
    }
    popup.setAttribute("data-swipe-dismiss", "");
    popup.setAttribute("data-ending-style", "");
  }

  /** Let go: "away" when it goes away, or the point it settles at. */
  function release(
    current: Gesture,
    average: number,
    released: number,
    time: number,
    event: Event,
  ): ResolvedPoint | "away" | null {
    const { dy, direction } = current;
    if (!snapped()) {
      const height = host.popup()?.offsetHeight ?? 0;
      const offset = current.base + dy;
      if (
        !direction ||
        offset <= 0 ||
        !letGoAway({ offset, moved: dy, height, time, velocity: released })
      )
        return { value: 1, height, offset: 0 };
      startRelease(average, released);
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
    const { point, away } = landing({ points, height, from, dy, velocity });
    // A gesture never taken as vertical may settle, but not close.
    if (!away || !direction) {
      host.letGo(point.value, changeDetails("swipe", event));
      return point;
    }
    const details = changeDetails("swipe", event);
    host.onSnapPointChange(null, details);
    if (details.isCanceled) return null;
    pendingClose = host.snapPoint();
    startRelease(average, released);
    return "away";
  }

  /**
   * Swiped away: closes, or comes back if that's refused. The parent hears
   * of it once the compositor draws it leaving, as `letGo`'s does: told at
   * once, its render (all the explorer, and what the drawer covered live
   * again) held the drawer under the lifted finger, a fifth of a second on a
   * slow phone, and then it was gone.
   */
  function dismiss(event: Event) {
    leaving = true;
    requestAnimationFrame(() => window.setTimeout(() => {
      // Closed some other way meanwhile, or opened anew (`reset`).
      if (!host.popup() || !host.open()) leaving = false;
      if (leaving) close(event);
    }));
  }

  function close(event: Event) {
    const details = changeDetails("swipe", event);
    host.onOpenChange(false, details);
    const back = () => {
      leaving = false;
      // Unless its parent has moved it meanwhile, as up to ask what refused it.
      if (pendingClose !== undefined && !moved())
        host.onSnapPointChange(pendingClose, changeDetails("swipe", event));
      pendingClose = undefined;
      clearRelease();
      writeMovement(0);
    };
    const points = host.snapPoints();
    let told = false;
    const moved = () => told && !Object.is(host.snapPoint(), points?.[0]);
    if (details.isCanceled) return back();
    if (points?.length) host.onSnapPointChange(points[0], changeDetails("swipe", event));
    // Controlled: whether it closed shows once its parent has rendered, and
    // one that closes by a step back in the history hears of that some frames
    // on. Asked a frame on, it came back up first and was gone again. A page
    // held up meanwhile hasn't had the time that passed.
    let last = performance.now();
    let waited = 0;
    const look = () => {
      if (!leaving) return;
      const now = performance.now();
      waited += Math.min(now - last, releaseLag);
      last = now;
      if (!host.popup() || !host.open()) {
        leaving = false;
        pendingClose = undefined;
      } else if (points?.length && Object.is(host.snapPoint(), points[0])) {
        told = true;
        if (waited < refusedAfter) requestAnimationFrame(look);
        else back();
      } else if (waited < refusedAfter && !moved()) requestAnimationFrame(look);
      else back();
    };
    requestAnimationFrame(look);
  }

  function end(event: Event, time: number) {
    const current = gesture;
    pending = null;
    letScroll();
    if (!current) return;
    gesture = null;
    // Over within one move, as a busy page tells a flick, it is one still.
    const past = Math.abs(current.late) - slop;
    if (past > 0 && !current.engaged && (snapped() || current.late > 0)) {
      current.direction = current.late > 0 ? "down" : "up";
      current.dy = Math.sign(current.late) * past;
      engage(current);
    }
    const popup = host.popup();
    if (current.captor && current.pointerId !== null) {
      try {
        current.captor.releasePointerCapture(current.pointerId);
      } catch {
        /* gone already */
      }
    }
    const duration = current.time !== null && time > current.time ? time - current.time : 0;
    const average = duration > 0 ? current.dy / Math.max(duration, 50) : 0;
    const released = speed.at(time);
    const dragged = Math.abs(current.dy) >= minSwipe;
    if (dragged ? current.captor?.matches(gripSelector) : current.caught) swallowClick();
    // Where it is drawn as it's let go, from its point as it was.
    const drawn = (host.activeOffset() ?? 0) + movement;
    const settled = release(current, average, released, duration, event);
    if (settled === "away") {
      if (popup) setOff(popup, time);
      return dismiss(event);
    }
    restoreTransition();
    writeMovement(0);
    if (!settled || !popup || !current.engaged) return;
    glide(popup, drawn, settled.offset, released, time);
    if (toFull()) unlock(popup);
    // One that floats is set off with its shape (`takeRelease`, drawer.tsx).
    if (!snapped()) setOff(popup, time);
  }

  /** Its slide starts as the finger left it (see `takeRelease`), never ahead of the timeline. */
  function setOff(popup: HTMLElement, time: number) {
    const slide = slideOf(popup);
    if (slide)
      startSlide(slide, Math.min(Math.max(time, performance.now() - releaseLag), Number(document.timeline.currentTime)));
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
    return start(x, y, time, null, { docked: !!target?.closest(dockSelector) });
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
          // From the scroller's edge, the whole pull counts in how fast it
          // went, so a flick can close it; the drawer sets off from where it
          // stands, as anywhere else (see `move`).
          if (fromEdge) {
            started.x = from.x;
            started.y = from.y;
            speed.start(from.y, touch?.startTime ?? event.timeStamp);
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
      if (!host.open() || host.fixed() || leaving || event.pointerType === "touch") return;
      if (event.defaultPrevented || event.button !== 0) return;
      const popup = host.popup();
      const at = document.elementFromPoint(event.clientX, event.clientY);
      if (!popup || !at || !canStart(at)) return;
      const grip = at.closest(gripSelector);
      if (at.closest(swipeIgnore) || at.closest(contentSelector) || (!grip && at.closest(interactive)))
        return;
      if (hasScrollerIn(at, popup)) return;
      start(event.clientX, event.clientY, event.timeStamp, event.pointerId, { grip });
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
      if (!host.open() || leaving || !first || !viewport || !popup) return;
      if (!toFull()) relock();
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
      // But on its way up to full height, what it holds can scroll already:
      // the drawer goes on up under the finger, and which way that moves says
      // whose it is, as at rest there. Caught, a swipe on up right after the
      // one that raised it only pressed it against its top.
      const left = canStart(at) ? caught(popup, catchDistance) : 0;
      const under = scrollerOf(target, viewport, "y");
      const rising = left > 0 && toFull() && !!under && popup.contains(under);
      const sliding = left !== 0 && !rising;
      const scroller = sliding ? null : under;
      touch = {
        startX: first.clientX,
        startY: first.clientY,
        startTime: event.timeStamp,
        lastX: first.clientX,
        lastY: first.clientY,
        scroller,
        crossScroller: scrollerOf(target, viewport, "x") !== null,
        allowSwipe: scroller ? (scroller.scrollTop <= 0 ? null : false) : null,
        keepCrossScroll: false,
        attributed: false,
        list: popup.querySelector<HTMLElement>("[data-drawer-scroll]"),
        listTop: 0,
        rising,
      };
      touch.listTop = touch.list?.scrollTop ?? 0;
      if (event.defaultPrevented || host.fixed()) return;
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
        if (!host.fixed()) touchMove(event, x, y);
        return;
      }
      if (scroller.scrollHeight - scroller.clientHeight <= 0) {
        if (event.cancelable) event.preventDefault();
        event.stopPropagation();
        return;
      }
      // The scroller's own, past its top too.
      if (host.fixed()) return;
      if (delta !== 0) {
        const fromTop = delta > 0 && scroller.scrollTop <= 0;
        if (!state.allowSwipe) {
          // Its scroller doesn't bounce (globals.css): at its top there is
          // nothing for the browser to do with a pull down, whether or not it
          // gives the move back.
          const begunAtTop = state.allowSwipe === null;
          const near = state.scroller === state.list && state.listTop <= handOver;
          if (fromTop && (begunAtTop || near)) {
            state.allowSwipe = true;
            if (event.cancelable) event.preventDefault();
            else holdStill(scroller);
            // Come to the top on the way: the drawer goes from here, not by
            // all the finger has scrolled.
            if (!begunAtTop) {
              pending = { x, y };
              state.startTime = event.timeStamp;
              return;
            }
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
      // A tap on it as it slid presses nothing, as one that caught it.
      if (touch?.rising && Math.hypot(touch.lastX - touch.startX, touch.lastY - touch.startY) < minSwipe) swallowClick();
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
      letScroll();
      relock();
      leaving = false;
      gesture = null;
      pending = null;
      restoreTransition();
      writeMovement(0);
      clearRelease();
      clearGlide(host.popup());
    },
  };
}
