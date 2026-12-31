/**
 * The hand on the map (gl-map.ts): dragging, with a throw; the wheel, half
 * a zoom step a notch, settling on the steps; pinching; double taps, and a
 * finger's tap and drag up or down; Shift and a drag, a box to zoom to; and
 * the keyboard. As MapLibre has them, so far as it does.
 *
 * What moves the map is followed once a frame (`follow`), however many
 * events came before it.
 */
import { pointOf } from "../map-view";
import { worldAt } from "./camera";
import { inertiaEase, type Spot } from "./flight";
import type { GlMap, GlMapOptions, PointEvent } from "./gl-map";

/** How many lines a mouse's notch is, as Firefox tells of it: the fewest seen, as it adds up quick turns' lines in one event, but not their `wheelDeltaY`. */
let notchLines = Infinity;
/**
 * How far the wheel turned, in pixels, a mouse's notch being 100. Firefox
 * tells of a mouse in lines, but only if `deltaMode` is read before the
 * deltas: after, it's in pixels, as many as the lines are tall on the page
 * (some 50 or 115 a notch), which was taken for a trackpad, or zoomed past
 * the step and back. A notch is 3 lines or 6, by system and page, and 120
 * of `wheelDeltaY`.
 */
function turnOf(event: WheelEvent, height: number) {
  const mode = event.deltaMode;
  if (mode === 2) return event.deltaY * height;
  if (mode === 0) return event.deltaY;
  const { wheelDeltaY } = event as { wheelDeltaY?: number };
  if (wheelDeltaY && event.deltaY) notchLines = Math.min(notchLines, Math.abs((event.deltaY * 120) / wheelDeltaY));
  return (event.deltaY / (notchLines === Infinity ? 3 : notchLines)) * 100;
}

/** How far a press may wander and still be a press, not a drag: a finger's more than a mouse's. */
const slopOf = (event: PointerEvent) => (event.pointerType === "touch" ? 10 : 3);
/** A wheel's turn this far at once is a mouse's notch, eased into; less, a trackpad's, followed as it comes. */
const notch = 50;
/**
 * How far a trackpad's pinch turns the wheel (with Ctrl) for a zoom step:
 * browsers tell of it as 100 times the logarithm of its spread, so with
 * this the map spreads as far as the fingers do.
 */
const pinchStep = 100 * Math.LN2;
/** How soon a wheel's zoom is most of the way (1 − 1/e) to where a notch sends it, in milliseconds. */
const wheelEase = 45;
/** How long after its last turn the wheel's zoom settles on a step. */
const wheelRest = 200;
/** A drag's throw goes by its moves this long before it was let go, in milliseconds, as MapLibre's does. */
const throwFrom = 160;
/** Two fingers down and up again this soon, in milliseconds, having moved no farther than this, in pixels, are a tap. */
const tapWithin = 300;
const tapSlop = 10;
/** A second press this soon after a tap, in milliseconds, and this near it, in pixels, may drag the zoom, as MapLibre has it. */
const tapDragWithin = 500;
const tapDragNear = 30;

/** A drag, from where, and whether that's on the map itself (not a marker on it). */
type DragStart = Spot & { onMap: boolean };
/** Two fingers: how far apart they began, at what zoom, and the place on the world between them. */
type Pinch = { distance: number; zoom: number; world: Spot };
/** A finger dragging the zoom: from where and what zoom, and whether it has moved yet. */
type TapDrag = Spot & { zoom: number; moved: boolean };
/** A box being drawn, from this corner; its element once it's moved. */
type Marquee = Spot & { element: HTMLElement | null };

const apart = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y);

/** Takes the click the browser sends right after a press ends, if it sends one. */
function swallowClick() {
  const swallow = (event: Event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 50);
}

/**
 * A tap the map has acted on presses nothing else: what it opened may stand
 * under the finger already as the browser sends the tap's click, and a
 * project's sheet took it as a press on its photo. Until the next press, as
 * the click waits for all that the tap set off.
 */
function keepTap(canvas: HTMLElement) {
  const swallow = (event: MouseEvent) => {
    stop();
    // One of the keyboard's, or a script's, is another press.
    if (event.target === canvas || !event.detail) return;
    event.stopPropagation();
    event.preventDefault();
  };
  const stop = () => {
    window.clearTimeout(timer);
    window.removeEventListener("click", swallow, { capture: true });
    window.removeEventListener("pointerdown", stop, { capture: true });
  };
  const timer = window.setTimeout(stop, 1000);
  window.addEventListener("click", swallow, { capture: true });
  window.addEventListener("pointerdown", stop, { capture: true });
}

export class Hand {
  /** The hand drags the map along. */
  dragging = false;
  /**
   * The wheel zooming: to where, around which point of the view, and
   * whether eased into (a mouse's notches) or followed as it turns (a
   * trackpad's small steps). Followed on the frame, like the hand: with an
   * ease begun at each turn, a trackpad's, one a frame, never got anywhere.
   */
  wheel: { target: number; at: Spot; eased: boolean } | null = null;
  private wheelSettle = 0;

  private canvas: HTMLCanvasElement;
  /** Whether a double tap zooms, or is two presses. */
  private doubleTaps: boolean;
  private pointers = new Map<number, Spot>();
  /** Where the hand went down. */
  private dragStart: DragStart | null = null;
  /** Where a drag was last followed to. */
  private dragAt: Spot | null = null;
  /** The drag's moves over the last moments, for its throw (MapLibre's inertia). */
  private trail: { dx: number; dy: number; t: number }[] = [];
  private pinch: Pinch | null = null;
  /** Two fingers put down that haven't moved: when and where, for lifting them at once to zoom out, as MapLibre has it. */
  private pinchTap: (Spot & { time: number }) | null = null;
  /** A mouse held with Shift draws a box, which the map zooms to. */
  private marquee: Marquee | null = null;
  /** The last tap's time and place, for a second close after it to make a double tap. */
  private lastTap = 0;
  private lastTapAt: Spot = { x: 0, y: 0 };
  /**
   * A finger's second press soon after a tap, held: dragged down it zooms
   * in, up out, a step for every 128 pixels, as MapLibre's tap-drag zoom
   * does. It zooms around the map's middle, as MapLibre's does, so what's
   * in view stays in view whichever way the finger goes. Unmoved, it's half
   * a double tap.
   */
  private tapDrag: TapDrag | null = null;
  /** The hand has the map between two zoom steps, where a pinch or the wheel left it. */
  private betweenSteps = false;
  /** The hand moved since the last frame. */
  private moved = false;
  /**
   * Where the canvas lies on the page, read as a hand goes down and kept
   * while it's down: read at each move, after the frame before had moved
   * the markers, it made the browser work out the page's styles again.
   */
  private box: DOMRect | null = null;

  /**
   * On what holds the canvas and the markers over it (`surface`), as
   * MapLibre listens: a drag or a pinch may start on a group's pill, and
   * the keys work there too. Moves and ends are followed on the window,
   * wherever the pointer goes.
   */
  constructor(
    private map: GlMap,
    private surface: HTMLElement,
    private options: GlMapOptions,
    signal: AbortSignal,
  ) {
    this.canvas = map.canvas;
    this.doubleTaps = options.doubleClickZoom !== false;
    surface.addEventListener("pointerdown", (event) => this.down(event), { signal });
    surface.addEventListener("wheel", (event) => this.turn(event), { passive: false, signal });
    surface.addEventListener("keydown", (event) => this.key(event), { signal });
    window.addEventListener("pointermove", (event) => this.move(event), { signal });
    window.addEventListener("pointerup", (event) => this.lift(event), { signal });
    window.addEventListener("pointercancel", (event) => this.lift(event), { signal });
    // A press elsewhere on the page comes between two taps: a project opened
    // and closed again, then pressed anew, isn't tapped twice.
    const elsewhere = (event: PointerEvent) => {
      if (!surface.contains(event.target as Node)) this.lastTap = 0;
    };
    window.addEventListener("pointerdown", elsewhere, { capture: true, signal });
    this.takeGestures(signal);
  }

  /** Whether it has the map, which isn't at rest then. */
  get holds() {
    return this.dragging || this.pinch !== null || this.tapDrag !== null || this.wheel !== null;
  }

  /** The map brought to where the hand has gone since the last frame, and the zoom a frame's worth (`passed`, in milliseconds) toward where the wheel has turned it. */
  follow(passed: number) {
    this.followPointers();
    if (!this.wheel) return;
    const { map } = this;
    const { target, at, eased } = this.wheel;
    const zoom = map.getZoom();
    const left = target - zoom;
    if (!left) return;
    map.put(map.holding(map.under(at), eased && Math.abs(left) > 0.004 ? zoom + left * (1 - Math.exp(-passed / wheelEase)) : target));
    map.request();
  }

  /** The wheel lets go of the zoom. */
  stopWheel() {
    this.wheel = null;
    window.clearTimeout(this.wheelSettle);
  }

  private followPointers() {
    if (!this.moved) return;
    this.moved = false;
    if (this.pinch) return this.movePinch(this.pinch);
    const [at] = this.pointers.values();
    if (!at) return;
    if (this.tapDrag) return this.moveTapDrag(this.tapDrag, at);
    if (!this.dragging || !this.dragAt) return;
    const { x, y, zoom } = this.map.getCamera();
    const scale = 2 ** zoom;
    this.map.put({ x: x - (at.x - this.dragAt.x) / scale, y: y - (at.y - this.dragAt.y) / scale, zoom });
    this.dragAt = at;
  }

  private local(event: { clientX: number; clientY: number }): Spot {
    const box = this.box ?? this.canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  /** The hand begins to move the map. */
  private begin() {
    this.map.emit("gesturestart");
    this.map.emit("usermove");
  }

  // -------------------------------------------------------------------------
  // Pointers.

  private down(event: PointerEvent) {
    if (event.button !== 0) return;
    const onMap = event.target === this.canvas;
    // The canvas keeps the pointer; a marker's own press stays its own.
    if (onMap) this.canvas.setPointerCapture(event.pointerId);
    // A first finger's move not yet followed, before a second's pinch starts.
    this.followPointers();
    this.box = this.canvas.getBoundingClientRect();
    const at = this.local(event);
    this.pointers.set(event.pointerId, at);
    if (this.wheel) this.betweenSteps = true;
    this.map.stop();
    if (this.pointers.size > 1) {
      this.tapDrag = null;
      return this.startPinch();
    }
    this.dragStart = { ...at, onMap };
    this.trail = [];
    const afterTap = event.pointerType === "touch" && onMap && performance.now() - this.lastTap < tapDragWithin && apart(at, this.lastTapAt) < tapDragNear;
    this.tapDrag = afterTap ? { ...at, zoom: this.map.getZoom(), moved: false } : null;
    const boxes = event.shiftKey && event.pointerType === "mouse" && onMap && this.doubleTaps;
    this.marquee = boxes ? { ...at, element: null } : null;
  }

  private move(event: PointerEvent) {
    const before = this.pointers.get(event.pointerId);
    if (!before) return;
    const at = this.local(event);
    this.pointers.set(event.pointerId, at);
    if (!this.pinch && !this.tapDrag) {
      if (!this.dragStart) return;
      if (!this.dragging) {
        const drawn = this.marquee?.element;
        if (!drawn && apart(at, this.dragStart) < slopOf(event)) return;
        if (this.marquee) return this.drawMarquee(this.marquee, at);
        this.dragging = true;
        this.dragAt = before;
        this.begin();
        this.map.emit("dragstart");
      }
      const now = performance.now();
      while (this.trail.length && now - this.trail[0].t > throwFrom) this.trail.shift();
      this.trail.push({ dx: at.x - before.x, dy: at.y - before.y, t: now });
    }
    this.moved = true;
    this.map.request();
  }

  private lift(event: PointerEvent) {
    if (!this.pointers.has(event.pointerId)) return;
    // Where the hand had gone, followed before it lets go.
    this.followPointers();
    const at = this.local(event);
    this.pointers.delete(event.pointerId);
    if (!this.pointers.size) this.box = null;
    if (this.pinch) return this.endPinch();
    const { marquee, tapDrag, dragStart: from } = this;
    this.marquee = this.tapDrag = this.dragStart = null;
    const cancelled = event.type === "pointercancel";
    if (marquee?.element) {
      marquee.element.remove();
      if (!cancelled) this.zoomToBox(marquee, at);
    } else if (tapDrag?.moved) {
      this.lastTap = 0;
      this.toStep(this.center());
    } else if (this.dragging) this.endDrag(from, at, cancelled);
    else {
      // A press on a marker (a vehicle's card, a group's pill) is its own:
      // it's no tap of the map's, nor half a double tap.
      if (from && !from.onMap) this.lastTap = 0;
      else if (from && !cancelled) this.press(event, at);
      // A press that caught a throw or a flight leaves the map where it
      // stopped: still, so it says so.
      this.rest(at);
    }
  }

  private endDrag(from: DragStart | null, at: Spot, cancelled: boolean) {
    this.dragging = false;
    this.dragAt = null;
    this.map.emit("dragend");
    // Let go over the marker it began on, which came along under the
    // pointer: the browser counts that a click on it, which it wasn't.
    if (from && !from.onMap) swallowClick();
    const tap = this.pinchTap;
    this.pinchTap = null;
    if (tap && from && apart(at, from) < tapSlop && performance.now() - tap.time < tapWithin && this.doubleTaps) {
      this.betweenSteps = false;
      this.map.easeTo({ zoom: this.map.snapped(this.map.getZoom()) - 1, around: tap, duration: 250 });
    } else if (cancelled || !this.throwOn()) this.rest(at);
  }

  /** A press on the map itself: a click, or a second one close after it, which zooms in where it was (out with Shift). */
  private press(event: PointerEvent, at: Spot) {
    const now = performance.now();
    // Near the first, as the browser counts a double click (a finger's, as MapLibre counts a double tap).
    const near = apart(at, this.lastTapAt) <= (event.pointerType === "mouse" ? 5 : 30);
    if (now - this.lastTap < 300 && near && this.doubleTaps) {
      this.lastTap = 0;
      this.begin();
      this.map.easeTo({ zoom: this.map.snapped(this.map.getZoom() + (event.shiftKey ? -1 : 1)), around: at, duration: 250 });
      return;
    }
    this.lastTap = now;
    this.lastTapAt = at;
    if (event.pointerType === "touch") keepTap(this.canvas);
    this.map.emit("click", { ...at, original: event } satisfies PointEvent);
  }

  /**
   * A drag let go of moves on as MapLibre's inertia moves it: by its last
   * 160 milliseconds' moves, damped (linearity 0.3) and capped at 1400
   * pixels a second, slowing at 2500 a second squared. Not where motion is
   * reduced. Says whether it threw.
   */
  private throwOn() {
    const now = performance.now();
    const trail = this.trail.filter((move) => now - move.t <= throwFrom);
    this.trail = [];
    if (trail.length < 2 || this.map.stillness.matches) return false;
    const dx = trail.reduce((sum, move) => sum + move.dx, 0);
    const dy = trail.reduce((sum, move) => sum + move.dy, 0);
    const distance = Math.hypot(dx, dy);
    const span = (trail[trail.length - 1].t - trail[0].t) / 1000;
    if (!distance || !span) return false;
    const linearity = 0.3;
    const speed = Math.min(1400, (distance * linearity) / span);
    const duration = speed / (2500 * linearity);
    // Pixels of the way it was dragged, for each it goes on.
    const further = (speed * duration) / 2 / distance;
    const { x, y, zoom } = this.map.getCamera();
    const scale = 2 ** zoom;
    this.map.easeTo({
      center: pointOf([x - (dx * further) / scale, y - (dy * further) / scale]),
      zoom: this.betweenSteps ? this.map.snapped(zoom) : zoom,
      duration: duration * 1000,
      easing: inertiaEase,
    });
    this.betweenSteps = false;
    return true;
  }

  // -------------------------------------------------------------------------
  // Fingers.

  /** Two fingers' middle, and how far apart they are. */
  private fingers() {
    const [a, b] = this.pointers.values();
    return { mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, distance: apart(a, b) };
  }

  private startPinch() {
    const { mid, distance } = this.fingers();
    if (this.dragging) this.map.emit("dragend");
    this.dragging = false;
    this.dragAt = null;
    this.dragStart = null;
    const began = !this.pinch;
    const camera = this.map.getCamera();
    this.pinch = { distance, zoom: camera.zoom, world: worldAt(camera, mid.x, mid.y) };
    this.pinchTap = began ? { ...mid, time: performance.now() } : null;
    if (began) this.begin();
  }

  private movePinch({ zoom, world, distance: before }: Pinch) {
    if (this.pointers.size < 2) return;
    const { mid, distance } = this.fingers();
    if (this.pinchTap && (apart(mid, this.pinchTap) > tapSlop || Math.abs(distance - before) > tapSlop)) this.pinchTap = null;
    // Fingers that began on one spot have no distance to measure by.
    const spread = Math.max(1, distance) / Math.max(1, before);
    // The world point first between the fingers stays between them.
    this.map.put(this.map.holding({ at: mid, world }, this.map.clampZoom(zoom + Math.log2(spread))));
  }

  /**
   * A finger of a pinch's lifted. Two left go on pinching from where they
   * are; one goes on as a drag, as MapLibre has it, the zoom settling on a
   * step once it's lifted too.
   */
  private endPinch() {
    if (this.pointers.size > 1) return this.startPinch();
    this.pinch = null;
    const [rest] = this.pointers.values();
    if (!rest) return this.toStep(this.center());
    this.betweenSteps = true;
    this.dragStart = { ...rest, onMap: true };
    this.dragAt = rest;
    this.trail = [];
    this.dragging = true;
    this.map.emit("dragstart");
  }

  private moveTapDrag(drag: TapDrag, at: Spot) {
    if (!drag.moved) {
      if (apart(at, drag) < 3) return;
      drag.moved = true;
      this.begin();
    }
    // The map's middle stays where it is.
    this.map.put({ ...this.map.getCamera(), zoom: drag.zoom + (at.y - drag.y) / 128 });
  }

  // -------------------------------------------------------------------------
  // Coming to rest.

  private center(): Spot {
    const { width, height } = this.map.getCamera();
    return { x: width / 2, y: height / 2 };
  }

  /** The hand lets go: the map stays where it is, on a step if a pinch or the wheel left it between two. */
  private rest(around: Spot) {
    if (this.betweenSteps && !this.map.isAnimating()) this.toStep(around);
    else this.map.settle();
    this.betweenSteps = false;
  }

  /** Comes to rest on a zoom step: the nearest to where it is, or was going (`zoom`), a point of the view kept still. */
  private toStep(around: Spot, zoom = this.map.getZoom()) {
    const snapped = this.map.snapped(zoom);
    if (Math.abs(snapped - this.map.getZoom()) > 1e-6) this.map.easeTo({ zoom: snapped, around, duration: 150 });
    else this.map.settle();
  }

  // -------------------------------------------------------------------------
  // The wheel, a trackpad and the keyboard.

  private turn(event: WheelEvent) {
    const { map, options } = this;
    if (options.cooperative && !event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const at = this.local(event);
    map.emit("usermove");
    // A mouse's notch (about 100) is half a zoom step; a trackpad's
    // small steps and pinches (ctrl) zoom freely, settling on a step.
    const pixels = turnOf(event, map.getCamera().height);
    // Lines are a mouse's however few: a wheel that turns without notches tells of parts of one.
    const small = event.deltaMode === 0 && Math.abs(pixels) < notch;
    const delta = -pixels / (!event.ctrlKey ? 200 : small ? pinchStep : 100);
    const target = map.clampZoom((this.wheel?.target ?? map.getZoom()) + delta);
    map.stop();
    this.wheel = { target, at, eased: !small && !map.stillness.matches };
    this.wheelSettle = window.setTimeout(() => {
      this.wheel = null;
      this.toStep(at, target);
    }, wheelRest);
    map.request();
  }

  /**
   * Safari tells of a trackpad's pinch in events of its own, and zooms the
   * whole page unless they're taken. A phone's fingers send them too, which
   * the pointers have followed already.
   */
  private takeGestures(signal: AbortSignal) {
    const { map } = this;
    let pinched: { zoom: number; at: Spot } | null = null;
    const gesture = (type: string, handler: (event: { scale: number; clientX: number; clientY: number }) => void) => {
      const taken = (event: Event) => {
        event.preventDefault();
        if (!this.pointers.size) handler(event as never);
      };
      this.surface.addEventListener(type, taken, { signal });
    };
    gesture("gesturestart", (event) => {
      map.stop();
      pinched = { zoom: map.getZoom(), at: this.local(event) };
      this.begin();
    });
    gesture("gesturechange", ({ scale }) => {
      if (!pinched || !(scale > 0)) return;
      this.wheel = { target: map.clampZoom(pinched.zoom + Math.log2(scale)), at: pinched.at, eased: false };
      map.request();
    });
    gesture("gestureend", () => {
      if (!pinched) return;
      const { at } = pinched;
      const target = this.wheel?.target;
      pinched = null;
      this.wheel = null;
      this.toStep(at, target);
    });
  }

  private key(event: KeyboardEvent) {
    const { map } = this;
    const pan = 100;
    const keys: Record<string, () => void> = {
      ArrowLeft: () => map.panBy(-pan, 0),
      ArrowRight: () => map.panBy(pan, 0),
      ArrowUp: () => map.panBy(0, -pan),
      ArrowDown: () => map.panBy(0, pan),
      "+": () => map.zoomIn(),
      "=": () => map.zoomIn(),
      "-": () => map.zoomOut(),
    };
    const action = keys[event.key];
    if (!action || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    map.emit("usermove");
    action();
  }

  // -------------------------------------------------------------------------
  // A box to zoom to.

  /** The box a mouse draws with Shift held, to where it is now. */
  private drawMarquee(marquee: Marquee, at: Spot) {
    if (!marquee.element) {
      const element = (marquee.element = document.createElement("div"));
      element.className = "map-marquee";
      this.surface.append(element);
      // Escape puts it away, and nothing else that listens for it.
      const escape = (event: KeyboardEvent) => {
        if (element.isConnected && event.key !== "Escape") return;
        window.removeEventListener("keydown", escape, true);
        if (!element.isConnected) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        element.remove();
        this.marquee = null;
        this.dragStart = null;
      };
      window.addEventListener("keydown", escape, true);
    }
    Object.assign(marquee.element.style, {
      transform: `translate(${Math.min(at.x, marquee.x)}px, ${Math.min(at.y, marquee.y)}px)`,
      width: `${Math.abs(at.x - marquee.x)}px`,
      height: `${Math.abs(at.y - marquee.y)}px`,
    });
  }

  /** Zooms in to a box drawn on the view, all of it in the part in sight, on a zoom step. */
  private zoomToBox(from: Spot, to: Spot) {
    const { map } = this;
    const [x0, y0, x1, y1] = map.surface.sight();
    const fits = map.getZoom() + Math.log2(Math.min((x1 - x0) / Math.max(1, Math.abs(to.x - from.x)), (y1 - y0) / Math.max(1, Math.abs(to.y - from.y))));
    const step = map.zoomSnap || 1e-3;
    const zoom = map.clampZoom(Math.floor(fits / step + 1e-6) * step);
    const { world } = map.under({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
    const { x, y } = map.holding({ at: map.middle(), world }, zoom);
    this.begin();
    map.flyTo({ center: pointOf([x, y]), zoom, duration: 300 });
  }
}
