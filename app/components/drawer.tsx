"use client";

import * as React from "react";
import { flushSync } from "react-dom";

import { cx } from "@/app/lib/cn";
import type { watchKeyboard } from "./drawer-keyboard";
import {
  changeDetails,
  createDrawerSwipe,
  drawnOffset,
  resolveSnapPoints,
  slideOf,
  snapOffset,
  type DrawerChangeDetails,
  type DrawerSnapPoint,
  type SwipeHost,
} from "./drawer-swipe";

/*
 * Phones' drawers from the screen's bottom: the list's sheet and the
 * panels' over it. Each stands beside the page, not modal: it moves no
 * one's focus, and offers Escape to `onOpenChange`. It rests at one of its
 * `snapPoints` (fractions of the screen's height, or pixels, "66px") and is
 * dragged between them or, past the lowest, away (drawer-swipe.ts). It
 * comes in from below as it opens (`data-starting-style` for its first
 * frame) and goes out as it closes (`data-ending-style`), then unmounts;
 * open as it mounts, it stands where it is, which the server renders.
 *
 * The popup carries where it rests as `--drawer-snap-point-offset` and a
 * drag's movement as `--drawer-swipe-movement-y` (`data-swiping` while it
 * lasts), written to its style; the hooks below follow them there.
 */
/** Where a drawer is, read from the variables that move it. */
type DrawerMotion = {
  /** Pixels of the popup that show above the screen's bottom edge. */
  visible: number;
  /** True while a finger or pointer drags it; otherwise it eases to a stop. */
  swiping: boolean;
};

/**
 * The sheets' shadow, on each sheet. A box shadow is drawn once with the
 * sheet and moves with it; a drop shadow on the layer holding them all was
 * blurred anew on every frame the map moved under it, halving the frame
 * rate of a pan on phones. It falls above the sheet as the drop shadow did,
 * but drawn in from the sides by its spread, so it fades out before the clip
 * that gives a floating sheet its gap would cut it off.
 */
const sheetShadowClasses =
  "shadow-[0_-4px_6px_-3px_rgb(20_28_24/0.05),0_-22px_28px_-16px_rgb(20_28_24/0.09)]";
const SheetLayerContext = React.createContext(false);

/**
 * Phones: the layer the persistent drawers (the list, the panels) stand in,
 * where they cast a shadow. They render in place in it, not through a
 * portal, so the server renders them as the page opens and the browser
 * hydrates them: nothing stands in for them, and
 * nothing is drawn twice. Render it outside the explorer's root, whose
 * reduced-motion classes would stop the sheets' own motion.
 */
function SheetLayer({ children }: { children: React.ReactNode }) {
  return (
    <div
      data-sheet-layer=""
      className="pointer-events-none fixed inset-0 z-50"
    >
      <SheetLayerContext.Provider value>{children}</SheetLayerContext.Provider>
    </div>
  );
}

const subscribeNever = () => () => {};
/**
 * True while the page hydrates (and on the server): a drawer mounted then
 * was rendered by the server, open where it stands.
 */
function useHydrating() {
  return React.useSyncExternalStore(
    subscribeNever,
    () => false,
    () => true,
  );
}

/**
 * Where a drawer has `popup` now: how far down from the top of its height
 * it rests at its snap point, and how far a swipe has moved it.
 */
function drawerMotion(popup: HTMLElement) {
  const style = popup.style;
  const read = (name: string) => Number.parseFloat(style.getPropertyValue(name)) || 0;
  return {
    offset: read("--drawer-snap-point-offset"),
    movement: read("--drawer-swipe-movement-y"),
  };
}

// The popup's own transition time.
const drawerDuration = 450;

/**
 * Follows a drawer's popup without touching layout while it moves. The
 * snap offset and drag movement are written straight onto the popup's
 * style, and a MutationObserver hears each write. `onMotion` reports where it is
 * headed; to move in step with it, put things on the popup via `edge`.
 *
 * With `restOffset`, the content is sized to the settled snap point through
 * `--drawer-rest-offset` (so its end can be scrolled to), rather than to every
 * frame of a drag: full height while dragged or growing, and shrunk only once
 * the drawer has come to rest.
 */
function useDrawerMotion(
  content: HTMLElement | null,
  restOffset: boolean,
  onMotion?: (motion: DrawerMotion) => void,
) {
  const report = React.useEffectEvent((motion: DrawerMotion) =>
    onMotion?.(motion),
  );
  const tracking = restOffset || Boolean(onMotion);
  React.useEffect(() => {
    const popup = content?.closest<HTMLElement>("[data-slot=drawer-popup]");
    if (!content || !popup || !tracking) return;
    let height = popup.offsetHeight;
    let rest = -1;
    let pending = -1;
    let timer = 0;
    const settle = (offset: number) => {
      window.clearTimeout(timer);
      pending = -1;
      if (offset === rest) return;
      rest = offset;
      content.style.setProperty("--drawer-rest-offset", `${offset}px`);
    };
    const read = () => {
      // Hydrating, it isn't placed yet; see `data-unmeasured`.
      if (popup.hasAttribute("data-unmeasured")) return;
      const { offset, movement } = drawerMotion(popup);
      const swiping = popup.hasAttribute("data-swiping");
      report({ visible: height - offset - movement, swiping });
      if (!restOffset) return;
      const target = swiping ? 0 : Math.max(0, offset);
      if (rest < 0 || target <= rest) settle(target);
      else if (target !== pending) {
        // Shrinking early would bare the drawer below the content as it slides.
        window.clearTimeout(timer);
        pending = target;
        timer = window.setTimeout(() => settle(target), drawerDuration + 30);
      }
    };
    const mutations = new MutationObserver(read);
    mutations.observe(popup, {
      attributes: true,
      attributeFilter: ["style", "data-swiping", "data-unmeasured"],
    });
    const resize = new ResizeObserver(() => {
      height = popup.offsetHeight;
      read();
    });
    resize.observe(popup);
    read();
    return () => {
      mutations.disconnect();
      resize.disconnect();
      window.clearTimeout(timer);
    };
  }, [content, tracking, restOffset]);
}

/**
 * How far a floating drawer stands clear of the screen's sides and bottom,
 * at its middle height: it floats as a card, its corners rounded all round.
 */
const floatingGap: number = 8;

/**
 * How long after a floating drawer comes to rest the work its motion put off
 * is done: what of its content was out of sight laid out again, and, resting
 * floating, its lines let go (see `useFloatingGap`). That takes longer than
 * a frame on a phone, so it waits until the motion is well over, and a drag
 * begun before then finds it all still in place.
 */
const settleDelay = 800;

/**
 * A floating drawer stands clear of the screen's edges by `--sheet-gap`:
 * whole resting below full height, none at full height. While it moves, the
 * gap follows it. Dragged, it is whole at the height the drawer last rested
 * floating at and none at full height, in step in between; let go or sent to
 * a point, it goes from the gap it had to the one it will rest at, in step
 * with the drawer's slide there.
 *
 * The gap sets the drawer's width, so each change lays out its content
 * anew, which on a phone takes longer than a frame. So the gap moves by
 * whole pixels: eight layouts between floating and full height, however many
 * frames the way there takes, and every frame between them only moves the
 * drawer. Its slide is a transition of its transform, which the compositor
 * runs at the screen's rate; a frame loop follows the slide and writes the
 * gap only when its pixel changes. (Eased along with the slide, the gap and
 * its clip were laid out and painted on every frame of it, and the slide
 * stuttered on phones.)
 *
 * Moving, the viewport is marked `data-sheet-moving`, and what of the
 * content is out of sight skips its layout (see globals.css); growing from
 * floating, its text keeps the lines it had (`pinLines`). Both are set up a
 * frame into the motion (`prepare`) and undone `settleDelay` after it comes
 * to rest.
 */
function useFloatingGap(content: HTMLElement | null, floating?: boolean) {
  const floatingRef = React.useRef(floating);
  React.useLayoutEffect(() => {
    floatingRef.current = floating;
  });
  const tracking = floating !== undefined && floatingGap > 0;
  React.useEffect(() => {
    const popup = content?.closest<HTMLElement>("[data-slot=drawer-popup]");
    const viewport = popup?.parentElement;
    if (!content || !popup || !viewport || !tracking) return;
    /** The gap it rests at now, which its class gives (`data-floating`). */
    const resting = () => (floatingRef.current ? floatingGap : 0);
    // Its height, kept from its last resize. Asked on each write to its
    // style, it laid the page out mid-frame: the fold a pan starts held up
    // the pan's first frame.
    let height = popup.offsetHeight;
    let offset = drawerMotion(popup).offset;
    // What of it showed when it last rested floating.
    let rest = floatingRef.current ? height - offset : -1;
    // The gap it last rested at, the one written while it moves (or -1),
    // and the one its motion has reached, written once it is set up for it.
    let rested = resting();
    let shown = -1;
    let wanted = -1;
    let pinned = false;
    // Set up to change width (`prepare`), and that setup while it waits.
    let prepared = false;
    let pending: { run(): void; cancel(): void } | null = null;
    let dragging = false;
    // A slide under way: the gap it goes from and to, and the offsets.
    let slide: { from: number; to: number; start: number; end: number } | null =
      null;
    let frame = 0;
    let timer = 0;

    const write = (gap: number) => {
      shown = gap;
      viewport.style.setProperty("--sheet-gap", `${gap}px`);
      viewport.style.setProperty(
        "--sheet-radius",
        `calc(var(--radius-sheet) * ${gap / floatingGap})`,
      );
    };
    const show = (gap: number) => {
      wanted = Math.round(Math.min(floatingGap, Math.max(0, gap)));
      if (prepared && wanted !== shown) write(wanted);
    };
    /**
     * Sets off: its gap held where it is (its class may have moved on
     * already), then, once the frame that sets it moving is drawn, set up to
     * change width: what is out of sight skips its layout, and, grown from
     * resting floating, its lines are pinned, measured as they are. Done in
     * the press or the render that set it off, that work held up its first
     * frame; the gap waits for it.
     */
    const prepare = () => {
      window.clearTimeout(timer);
      if (shown < 0) write(rested);
      const growing = rested === floatingGap;
      if ((prepared && (pinned || !growing)) || pending) return;
      prepared = false;
      let task = 0;
      const request = requestAnimationFrame(() => {
        task = window.setTimeout(run);
      });
      const cancel = () => {
        cancelAnimationFrame(request);
        window.clearTimeout(task);
        pending = null;
      };
      const run = () => {
        cancel();
        if (rested === floatingGap && !pinned) {
          pinLines(content, viewport);
          pinned = true;
        }
        viewport.setAttribute("data-sheet-moving", "");
        prepared = true;
        if (wanted >= 0 && wanted !== shown) write(wanted);
      };
      pending = { run, cancel };
    };
    const settle = () => {
      // Come to rest before its setup ran (moved at once): its lines are
      // pinned now, before its width changes.
      pending?.run();
      slide = null;
      rested = resting();
      if (rested === floatingGap) rest = height - offset;
      shown = -1;
      wanted = -1;
      viewport.style.removeProperty("--sheet-gap");
      viewport.style.removeProperty("--sheet-radius");
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        viewport.removeAttribute("data-sheet-moving");
        prepared = false;
        if (pinned && rested === floatingGap) {
          unpinLines(content);
          pinned = false;
        }
      }, settleDelay);
    };
    const step = () => {
      frame = 0;
      if (!slide) return;
      // How far along its slide it is drawn, from its transform.
      const sliding = slideOf(popup);
      const way = slide.end - slide.start;
      const progress =
        sliding && Math.abs(way) >= 1
          ? Math.min(1, Math.max(0, (drawnOffset(popup) - slide.start) / way))
          : 1;
      show(slide.from + (slide.to - slide.from) * progress);
      if (!sliding) return settle();
      frame = requestAnimationFrame(step);
    };
    /** Sent or let go to a point: the gap follows its slide there. */
    const follow = () => {
      cancelAnimationFrame(frame);
      const from = shown >= 0 ? shown : rested;
      const to = resting();
      if (from !== to) prepare();
      const { movement } = drawerMotion(popup);
      // From where it is drawn now; it slides from there.
      slide = { from, to, start: drawnOffset(popup), end: offset + movement };
      step();
    };
    const read = () => {
      // Hydrating, it isn't placed yet; see `data-unmeasured`.
      if (popup.hasAttribute("data-unmeasured")) return;
      const motion = drawerMotion(popup);
      const moved = motion.offset !== offset;
      offset = motion.offset;
      if (popup.hasAttribute("data-swiping")) {
        if (!dragging) {
          dragging = true;
          slide = null;
          cancelAnimationFrame(frame);
          prepare();
        }
        // Opened at full height, it has not rested floating yet.
        const from = rest > 0 && rest < height ? rest : height * 0.42;
        show(floatingGap * ((offset + motion.movement) / (height - from)));
        return;
      }
      if (dragging) {
        dragging = false;
        follow();
      } else if (moved) follow();
    };
    const mutations = new MutationObserver(read);
    mutations.observe(popup, {
      attributes: true,
      attributeFilter: ["style", "data-swiping", "data-unmeasured"],
    });
    const resize = new ResizeObserver(() => {
      height = popup.offsetHeight;
    });
    resize.observe(popup);
    return () => {
      mutations.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      pending?.cancel();
      viewport.style.removeProperty("--sheet-gap");
      viewport.style.removeProperty("--sheet-radius");
      viewport.removeAttribute("data-sheet-moving");
      if (pinned) unpinLines(content);
    };
  }, [content, tracking]);
}

/** The width a floating drawer's text wraps to, pinned while it grows. */
const pinnedWidth = "--sheet-pinned-width";

/**
 * The nearest box an inline run of text wraps within. `boxes` keeps each
 * element's answer for the walk, since sibling runs share their ancestors.
 */
function wrappingBox(node: Node, boxes: Map<Element, HTMLElement | null>) {
  const passed: Element[] = [];
  let element = node.parentElement;
  let box: HTMLElement | null = null;
  while (element) {
    const known = boxes.get(element);
    if (known !== undefined) {
      box = known;
      break;
    }
    passed.push(element);
    const display = getComputedStyle(element).display;
    if (display !== "inline" && display !== "contents") {
      box = element;
      break;
    }
    element = element.parentElement;
  }
  for (const element of passed) boxes.set(element, box);
  return box;
}

/**
 * Pins every paragraph of a floating drawer's content that wraps to the
 * width it has floating, so that as the drawer grows into the screen's
 * sides its lines break where they did: the drawer, its edges and its
 * pictures widen, its text doesn't reflow. Text on one line can't rewrap
 * wider, so it is left free. Measured with the gap whole whatever the drawer
 * is doing, so a jump to full height, unanimated, pins it as it was.
 *
 * Only what can come into sight as it grows is looked at: what lies within
 * a screen's height of the drawer's top. Further down, its text first shows
 * once the drawer is at full height and scrolled, laid out at that width
 * from the start; measuring the whole of a long list took a phone more than
 * a frame.
 */
function pinLines(content: HTMLElement, viewport: HTMLElement) {
  const held = viewport.style.getPropertyValue("--sheet-gap");
  viewport.style.setProperty("--sheet-gap", `${floatingGap}px`);
  const popup = content.closest("[data-slot=drawer-popup]") ?? content;
  const limit = popup.getBoundingClientRect().top + window.innerHeight;
  const runs = new Map<HTMLElement, Text[]>();
  const boxes = new Map<Element, HTMLElement | null>();
  const walker = document.createTreeWalker(
    content,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode: (node) =>
        node instanceof Element
          ? node.getBoundingClientRect().top > limit
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_SKIP
          : NodeFilter.FILTER_ACCEPT,
    },
  );
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue?.trim()) continue;
    const box = wrappingBox(node, boxes);
    if (!box || box.hasAttribute("data-sheet-pinned")) continue;
    const texts = runs.get(box);
    if (texts) texts.push(node as Text);
    else runs.set(box, [node as Text]);
  }
  const range = document.createRange();
  const pins: [HTMLElement, number, string][] = [];
  for (const [box, texts] of runs) {
    // Lines are told apart by where their text sits; wrapped, it sits on two.
    let top: number | undefined;
    const wraps = texts.some((text) => {
      range.selectNodeContents(text);
      return [...range.getClientRects()].some((rect) => {
        if (!rect.width) return false;
        top ??= rect.top;
        return Math.abs(rect.top - top) > rect.height / 2;
      });
    });
    if (wraps)
      pins.push([
        box,
        box.getBoundingClientRect().width,
        getComputedStyle(box).textAlign,
      ]);
  }
  // Written after every read, so the content lays out once.
  for (const [box, width, align] of pins) {
    box.setAttribute("data-sheet-pinned", align);
    box.style.setProperty(pinnedWidth, `${width}px`);
  }
  if (held) viewport.style.setProperty("--sheet-gap", held);
  else viewport.style.removeProperty("--sheet-gap");
}

function unpinLines(content: HTMLElement) {
  for (const box of content.querySelectorAll<HTMLElement>(
    "[data-sheet-pinned]",
  )) {
    box.removeAttribute("data-sheet-pinned");
    box.style.removeProperty(pinnedWidth);
  }
}

/**
 * Marks each of the content's scrollers (`data-drawer-scroll`) that is
 * scrolled away from its top with `data-scrolled`. Below full height a
 * drawer's scroller doesn't scroll, so a swipe moves the drawer; one already
 * scrolled stays scrollable, so a swipe down takes it back to its top before
 * it moves the drawer.
 */
function useScrolledMark(content: HTMLElement | null, enabled: boolean) {
  React.useEffect(() => {
    if (!content || !enabled) return;
    // Scroll doesn't bubble, but it does pass ancestors on the way down.
    const onScroll = (event: Event) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.hasAttribute("data-drawer-scroll")
      )
        target.toggleAttribute("data-scrolled", target.scrollTop > 0);
    };
    content.addEventListener("scroll", onScroll, {
      capture: true,
      passive: true,
    });
    return () =>
      content.removeEventListener("scroll", onScroll, { capture: true });
  }, [content, enabled]);
}


type DrawerProps = {
  open: boolean;
  /** Heights it rests at: fractions of the screen's height, or pixels ("66px"). */
  snapPoints?: DrawerSnapPoint[];
  /** The one it rests at; its first unless given. */
  snapPoint?: DrawerSnapPoint | null;
  /** Dragged to a point, or past the lowest (null) to close. */
  onSnapPointChange?: (point: DrawerSnapPoint | null, details: DrawerChangeDetails) => void;
  /** Swiped away, or Escape pressed. */
  onOpenChange?: (open: boolean, details: DrawerChangeDetails) => void;
  /** Come to rest open, or gone once closed. */
  onOpenChangeComplete?: (open: boolean) => void;
  children: React.ReactNode;
};

type DrawerContextValue = Omit<DrawerProps, "children"> & {
  titleId: string;
  descriptionId: string;
};

const DrawerContext = React.createContext<DrawerContextValue | null>(null);

function useDrawer() {
  const context = React.useContext(DrawerContext);
  if (!context) throw new Error("useDrawer must be used within a Drawer.");
  return context;
}

/** A drawer's state, for its `DrawerContent`, title and description. */
function Drawer({ children, ...props }: DrawerProps) {
  const id = React.useId();
  return (
    <DrawerContext value={{ ...props, titleId: `${id}title`, descriptionId: `${id}description` }}>
      {children}
    </DrawerContext>
  );
}

const KeyboardContext = React.createContext(false);

/**
 * Keeps a focused field of the drawer clear of a phone's keyboard; see
 * drawer-keyboard.ts.
 */
function DrawerVirtualKeyboardProvider({ children }: { children: React.ReactNode }) {
  return <KeyboardContext value>{children}</KeyboardContext>;
}

/** Runs `run` once `element`'s transitions have finished, before a paint. */
function afterAnimations(element: HTMLElement, aborted: () => boolean, run: () => void) {
  const done = () => {
    if (!aborted()) flushSync(run);
  };
  const check = () => {
    Promise.all(element.getAnimations().map((animation) => animation.finished)).then(
      done,
      () => {
        if (aborted()) return;
        // Cancelled, as a property it eased changed again: there may be another.
        if (
          element
            .getAnimations()
            .some((animation) => animation.pending || animation.playState !== "finished")
        )
          check();
        else done();
      },
    );
  };
  // A frame on, so a transition just set off is under way.
  const frame = requestAnimationFrame(check);
  return () => cancelAnimationFrame(frame);
}

const compositeKeys = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"]);

function setRef<T>(ref: React.Ref<T> | undefined, value: T | null) {
  if (typeof ref === "function") ref(value);
  else if (ref) ref.current = value;
}

/**
 * False while the page hydrates a drawer the server rendered, until it has
 * been measured (in its layout effects, this same commit): `data-unmeasured`
 * on the popup until then. A drawer is placed at its snap point by
 * measuring it, so the server's HTML can't; a drawer that opens at a snap
 * point gives the offset that point puts it at as CSS, for its first paint
 * (`data-unmeasured:[--drawer-initial-offset:…]`).
 */
function useMeasured() {
  const hydrating = useHydrating();
  const [measured, setMeasured] = React.useState(!hydrating);
  React.useLayoutEffect(() => {
    // Once, in the commit it is measured in, so both land before a paint.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMeasured(true);
  }, []);
  return measured;
}

function DrawerContent({
  ref,
  className,
  children,
  contentClassName,
  handle,
  edge,
  screenEdge,
  layer = "z-50",
  motion,
  restOffset = false,
  floating,
  onMotion,
  onKeyDown,
  ...props
}: Omit<React.ComponentProps<"div">, "className"> & {
  /**
   * The popup's layer (`z-*`), surface and border: it has none of its own.
   * Its top border is the caller's too, and it sets
   * `--drawer-content-height`.
   */
  className?: string;
  /**
   * The content's size, overflow and selection, in place of `min-h-0
   * flex-1 overflow-hidden select-text`.
   */
  contentClassName?: string;
  handle?: React.ReactNode;
  /**
   * Rendered on the popup itself, outside its clipped content: whatever is
   * placed past its top edge moves with it, frame for frame.
   */
  edge?: React.ReactNode;
  /**
   * Rendered in the viewport after the popup, fixed to the screen while the
   * popup moves under it, and clipped with it when it floats.
   */
  screenEdge?: React.ReactNode;
  /** The viewport's layer, over other drawers': `z-50` unless given. */
  layer?: string;
  /** Moving at once (`instant`), or faster than usual (`quick`). */
  motion?: "instant" | "quick";
  /** Size the content to the settled snap point; see `useDrawerMotion`. */
  restOffset?: boolean;
  /**
   * True while it rests below full height: it stands clear of the screen's
   * sides and bottom like a card, and grows into them as it is maximized.
   * Leave it unset for a drawer that never floats.
   */
  floating?: boolean;
  onMotion?: (motion: DrawerMotion) => void;
}) {
  const root = useDrawer();
  const latest = React.useRef(root);
  const pace = React.useRef(motion);
  React.useLayoutEffect(() => {
    latest.current = root;
    pace.current = motion;
  });
  const { open, snapPoints } = root;
  const hasSnapPoints = (snapPoints?.length ?? 0) > 0;

  // Mounted while open or leaving. Opened later, it comes in from below.
  const [mounted, setMounted] = React.useState(open);
  const [phase, setPhase] = React.useState<"starting" | "ending" | null>(null);
  if (open && !mounted) {
    setMounted(true);
    setPhase("starting");
  } else if (!open && mounted && phase !== "ending") setPhase("ending");
  else if (open && phase === "ending") setPhase(null);

  const viewport = React.useRef<HTMLDivElement | null>(null);
  const popup = React.useRef<HTMLDivElement | null>(null);
  const [content, setContent] = React.useState<HTMLDivElement | null>(null);
  // Heights, kept from their last resize, and the offset last written.
  const geometry = React.useRef({ popup: 0, viewport: 0, offset: "" });
  const keyboardWatch = React.useRef<ReturnType<typeof watchKeyboard> | null>(null);
  const withKeyboard = React.useContext(KeyboardContext);

  const [host] = React.useState<SwipeHost>(() => {
    const points = () =>
      resolveSnapPoints(latest.current.snapPoints, geometry.current.popup, geometry.current.viewport);
    const snapPoint = () => latest.current.snapPoint ?? latest.current.snapPoints?.[0] ?? null;
    return {
      popup: () => popup.current,
      viewport: () => viewport.current,
      open: () => latest.current.open,
      snapPoints: () => latest.current.snapPoints,
      snapPoint,
      points,
      activeOffset: () =>
        snapOffset(points(), snapPoint(), geometry.current.popup, geometry.current.viewport),
      popupHeight: () => geometry.current.popup,
      // The popup's own, by its classes below.
      slideDuration: () =>
        pace.current === "instant" || window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? 0
          : pace.current === "quick"
            ? 340
            : drawerDuration,
      onSnapPointChange: (point, details) => latest.current.onSnapPointChange?.(point, details),
      onOpenChange: (next, details) => latest.current.onOpenChange?.(next, details),
      keyboard: () => keyboardWatch.current,
    };
  });
  const [swipe] = React.useState(() => createDrawerSwipe(host));
  const [writeOffset] = React.useState(() => () => {
    const element = popup.current;
    if (!element) return;
    const value = `${host.activeOffset() ?? 0}px`;
    if (value === geometry.current.offset) return;
    geometry.current.offset = value;
    element.style.setProperty("--drawer-snap-point-offset", value);
  });

  useDrawerMotion(content, restOffset, onMotion);
  useFloatingGap(content, floating);
  useScrolledMark(content, hasSnapPoints);
  const measured = useMeasured();
  const inLayer = React.useContext(SheetLayerContext);

  // Measured as it mounts and as it resizes, then placed at its point.
  React.useLayoutEffect(() => {
    const element = popup.current;
    const frame = viewport.current;
    if (!mounted || !element || !frame) return;
    const measure = () => {
      geometry.current.popup = element.offsetHeight;
      geometry.current.viewport = frame.offsetHeight;
      writeOffset();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(frame);
    return () => {
      observer.disconnect();
      geometry.current = { popup: 0, viewport: 0, offset: "" };
    };
  }, [mounted, writeOffset]);
  // A new point, or new points: written only when the offset moves.
  React.useLayoutEffect(() => {
    if (mounted) writeOffset();
  });
  // Open, it rests where it is and isn't leaving.
  React.useLayoutEffect(() => {
    if (open && mounted) swipe.reset();
  }, [open, mounted, swipe]);
  // In: a frame after its first style, read (measured, above) with
  // `data-starting-style`.
  React.useLayoutEffect(() => {
    if (phase !== "starting") return;
    const frame = requestAnimationFrame(() => setPhase(null));
    return () => cancelAnimationFrame(frame);
  }, [phase]);
  // At rest open, or gone once it has gone out.
  React.useEffect(() => {
    const element = popup.current;
    if (!mounted || !element || (open ? phase !== null : phase !== "ending")) return;
    let aborted = false;
    const stop = afterAnimations(
      element,
      () => aborted,
      () => {
        if (open) return latest.current.onOpenChangeComplete?.(true);
        setMounted(false);
        setPhase(null);
        latest.current.onOpenChangeComplete?.(false);
      },
    );
    return () => {
      aborted = true;
      stop();
    };
  }, [open, phase, mounted]);
  // Escape is offered to it while it's open.
  React.useEffect(() => {
    if (!open) return;
    const keyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      latest.current.onOpenChange?.(false, changeDetails("escape-key", event));
    };
    document.addEventListener("keydown", keyDown);
    return () => document.removeEventListener("keydown", keyDown);
  }, [open]);
  // A touch's moves, claimed before anything else sees them (drawer-swipe.ts).
  React.useEffect(() => {
    if (!mounted) return;
    const move = (event: TouchEvent) => swipe.nativeTouchMove(event);
    document.addEventListener("touchmove", move, { capture: true, passive: false });
    return () => document.removeEventListener("touchmove", move, { capture: true });
  }, [mounted, swipe]);
  // Its code loads with the first open drawer, after the page is up.
  React.useEffect(() => {
    const frame = viewport.current;
    if (!withKeyboard || !open || !mounted || !frame) return;
    let live = true;
    void import("./drawer-keyboard").then(({ watchKeyboard }) => {
      if (live) keyboardWatch.current = watchKeyboard(frame);
    });
    return () => {
      live = false;
      keyboardWatch.current?.stop();
      keyboardWatch.current = null;
    };
  }, [withKeyboard, open, mounted]);

  if (!mounted) return null;
  return (
    // In the sheet layer, in place: see `SheetLayer`.
    <div
      ref={viewport}
      role="presentation"
      data-slot="drawer-viewport"
      data-floating={floating}
      className={cx(
        "pointer-events-none fixed inset-0 select-none",
        layer,
        // Floating: the popup runs past the screen's bottom edge, so the
        // viewport clips it a gap above it. The clip stays put on screen
        // while the popup moves; as the gap closes, it follows the popup by
        // whole pixels (`useFloatingGap`), so it has no transition.
        floating !== undefined && [
          "[--sheet-gap:0px] [--sheet-radius:0px] [clip-path:inset(0_var(--sheet-gap)_var(--sheet-gap)_round_0_0_var(--sheet-radius)_var(--sheet-radius))]",
          floatingGap > 0 &&
            "data-[floating=true]:[--sheet-gap:8px] data-[floating=true]:[--sheet-radius:var(--radius-sheet)]",
        ],
        floating === undefined && motion === "instant" && "transition-none",
        floating === undefined && motion === "quick" && "duration-340",
      )}
      onPointerDown={(event) => swipe.pointerDown(event.nativeEvent)}
      onPointerMove={(event) => swipe.pointerMove(event.nativeEvent)}
      onPointerUp={(event) => swipe.pointerUp(event.nativeEvent)}
      onPointerCancel={(event) => swipe.pointerUp(event.nativeEvent)}
      onTouchStart={(event) => swipe.touchStart(event.nativeEvent)}
      onTouchEnd={(event) => swipe.touchEnd(event.nativeEvent)}
      onTouchCancel={(event) => swipe.touchCancel(event.nativeEvent)}
    >
      <div
        {...props}
        ref={(node) => {
          popup.current = node;
          setRef(ref, node);
        }}
        role="dialog"
        tabIndex={-1}
        aria-labelledby={root.titleId}
        data-slot="drawer-popup"
        data-snap-points={hasSnapPoints ? "" : undefined}
        data-unmeasured={measured ? undefined : ""}
        data-starting-style={phase === "starting" ? "" : undefined}
        data-ending-style={phase === "ending" ? "" : undefined}
        className={cx(
          "group/drawer-popup pointer-events-auto fixed inset-x-0 bottom-0 flex h-(--drawer-content-height) max-h-(--drawer-content-max-height,none) min-h-0 origin-bottom flex-col rounded-t-sheet border-border text-sm text-ink ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform outline-none select-none [interpolate-size:allow-keywords] focus-visible:-outline-offset-2 motion-reduce:transition-none",
          // Where it rests, and a drag's movement. Before it is measured,
          // at the offset its first snap point puts it at (`useMeasured`).
          "transform-[translate3d(0,calc(var(--drawer-initial-offset,var(--drawer-snap-point-offset,0px))+var(--drawer-swipe-movement-y,0px)),0)]",
          // In and out from below the screen; swiped away, as fast as it went.
          "[--closed-transform:translate3d(0,calc(100%+2px),0)] data-starting-style:transform-(--closed-transform) data-ending-style:transform-(--closed-transform) data-ending-style:opacity-[0.9999] data-ending-style:duration-[calc(var(--drawer-swipe-strength,1)*400ms)] data-swiping:duration-0",
          inLayer && sheetShadowClasses,
          // Its surface runs on below its bottom edge, for a drag up past
          // full height.
          "after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-12 after:bg-(--drawer-bleed-background,var(--color-surface))",
          "[--drawer-content-max-height:calc(100dvh-6rem)] data-snap-points:[--drawer-content-height:100dvh]",
          // Floating: as narrow as the viewport's clip.
          floating !== undefined && "[--sheet-gap:inherit] mx-(--sheet-gap)",
          // Its slide's curve is the swipe's too (`slideCurve`), and its
          // length the host's (`slideDuration`).
          motion === "instant" ? "transition-none" : "transition-[transform,height,opacity,filter]",
          motion === "quick" ? "duration-340" : "duration-450",
          className,
        )}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (compositeKeys.has(event.key)) event.stopPropagation();
        }}
      >
        {edge}
        {handle}
        <div
          ref={setContent}
          data-slot="drawer-content"
          data-drawer-content=""
          className={cx(
            "flex flex-col overscroll-contain group-data-swiping/drawer-popup:select-none",
            // Under a handle it starts below the popup's rounded corners.
            // Rounding it anyway costs a mask that Chrome can misdraw under
            // the floating clip, as in the theme's cross-fade.
            !handle && "rounded-[inherit]",
            floating !== undefined && "[--sheet-gap:inherit]",
            contentClassName ?? "min-h-0 flex-1 overflow-hidden select-text",
          )}
        >
          {children}
        </div>
      </div>
      {screenEdge}
    </div>
  );
}

function DrawerTitle({ className, ...props }: React.ComponentProps<"h2">) {
  const { titleId } = useDrawer();
  return (
    <h2
      id={titleId}
      data-slot="drawer-title"
      className={cx("text-base font-medium text-ink", className)}
      {...props}
    />
  );
}

/** Describes the drawer it is in (`aria-describedby` on its popup). */
function DrawerDescription({ className, ...props }: React.ComponentProps<"p">) {
  const { descriptionId } = useDrawer();
  const ref = React.useRef<HTMLParagraphElement>(null);
  React.useLayoutEffect(() => {
    const popup = ref.current?.closest("[data-slot=drawer-popup]");
    popup?.setAttribute("aria-describedby", descriptionId);
    return () => popup?.removeAttribute("aria-describedby");
  }, [descriptionId]);
  return (
    <p
      ref={ref}
      id={descriptionId}
      data-slot="drawer-description"
      className={cx("text-sm text-balance text-muted", className)}
      {...props}
    />
  );
}

export {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerDescription,
  DrawerVirtualKeyboardProvider,
  SheetLayer,
  useHydrating,
};

export type { DrawerMotion, DrawerSnapPoint };
