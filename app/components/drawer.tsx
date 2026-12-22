"use client";

import * as React from "react";
import { flushSync } from "react-dom";

import { cx } from "@/app/lib/cn";
import type { watchKeyboard } from "./drawer-keyboard";
import {
  changeDetails,
  createDrawerSwipe,
  resolveSnapPoints,
  slideOf,
  snapOffset,
  takeRelease,
  type DrawerChangeDetails,
  type DrawerSnapPoint,
  type SwipeHost,
} from "./drawer-swipe";
import { createSheetShape, type ShapeTiming } from "./sheet-shape";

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
    // Sized for where it rests before the page is laid out to read its
    // height: hydrating, it was laid out at full height first, for nothing,
    // a tenth of a slow phone's hydration.
    if (restOffset && !popup.hasAttribute("data-unmeasured") && !popup.hasAttribute("data-swiping"))
      settle(Math.max(0, drawerMotion(popup).offset));
    let height = popup.offsetHeight;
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
 * Keeps `edge`, a blur along the screen's bottom edge over a drawer, clear
 * of the drawer's head (the first element `head` finds in it), frame for
 * frame as the head comes down onto it, gone once the head is on the edge.
 * Sliding, it is squeezed into what shows between the head and the
 * drawer's bottom edge, its whole depth, strongest at the edge still, by an
 * animation of its transform run with the drawer's own slide (its length,
 * curve and start, a spring's too), which the compositor runs as it runs
 * the drawer's. Under a drag it is moved down instead, as far: squeezed
 * anew on each move of the finger, it was drawn anew at each size, which
 * held up the frames (and the drag's release a frame after them).
 */
function useClearOfHead(
  edge: React.RefObject<HTMLElement | null>,
  head: string | undefined,
) {
  React.useEffect(() => {
    const element = edge.current;
    const popup =
      element?.closest<HTMLElement>("[data-slot=drawer-popup]") ??
      element?.parentElement?.querySelector<HTMLElement>(":scope > [data-slot=drawer-popup]");
    const viewport = popup?.parentElement;
    if (!head || !element || !popup || !viewport) return;
    const style = element.style;
    let height = popup.offsetHeight;
    let reach = element.offsetHeight;
    let animation: Animation | null = null;
    /**
     * How far down the drawer goes (from its full height) before its head
     * meets its bottom edge: the viewport's, above the screen's as it
     * floats. Read as laid out, once, and again as any of them resizes
     * (the viewport, as it floats or not): read on each move of a drag, it
     * laid the page out on each.
     */
    let meet: number | null = null;
    let measuredHead: Element | null = null;
    const meeting = () => {
      if (meet !== null) return meet;
      const top = popup.querySelector(head);
      if (top && top !== measuredHead) {
        if (measuredHead) resize.unobserve(measuredHead);
        resize.observe(top);
        measuredHead = top;
      }
      const below = top ? top.getBoundingClientRect().bottom - popup.getBoundingClientRect().top : 0;
      const lifted = Math.max(0, Number.parseFloat(getComputedStyle(viewport).bottom) || 0);
      const value = height - below - lifted;
      // Its head not there yet (its content still loading): asked again.
      if (top) meet = value;
      return value;
    };
    /** What of its depth it fills, the drawer `y` px down, `meet` where the head meets the edge. */
    const fill = (y: number, meet: number) => Math.min(reach, Math.max(0, meet - y));
    // Whole, as it stands at rest: a slide that leaves it whole (to and from
    // the full height) runs no animation of it, which held its blur back
    // till the slide's end as it came in.
    const shape = (filled: number) =>
      filled >= reach ? "none" : `scaleY(${+(filled / reach).toFixed(4)})`;
    // Squeezed or moved out of sight, it isn't drawn: no layers made and
    // dropped as a drag takes it in and out, as hiding it did.
    /** Moved down by a drag, as it stands: where a slide let go from starts. */
    let dragged: string | null = null;
    const place = (filled: number, dragging: boolean) => {
      const transform =
        filled >= reach ? "none" : dragging ? `translateY(${reach - filled}px)` : shape(filled);
      dragged = dragging ? transform : null;
      if (transform === "none") style.removeProperty("transform");
      else style.setProperty("transform", transform);
    };
    // Where the drawer was last followed to; other writes to its style
    // leave it be.
    let followed = "";
    const follow = (again = false) => {
      // Hydrating, it isn't placed yet; see `data-unmeasured`.
      if (popup.hasAttribute("data-unmeasured") || reach <= 0) return;
      const { offset, movement } = drawerMotion(popup);
      const swiping = popup.hasAttribute("data-swiping");
      const at = `${offset} ${movement} ${swiping}`;
      if (at === followed && !again) return;
      followed = at;
      animation?.cancel();
      animation = null;
      const released = dragged;
      const meet = meeting();
      const end = fill(offset + movement, meet);
      place(end, swiping);
      const slide = swiping ? undefined : slideOf(popup);
      // Coming in from below the screen, or going out, a slide runs from or
      // to `--closed-transform` (a share of its height, unread here): the
      // drawer comes and goes whole, nothing to follow.
      const [from, to] =
        (slide?.effect as KeyframeEffect | null | undefined)?.getKeyframes().map((frame) => {
          const transform = String(frame.transform);
          return transform.includes("%") ? undefined : new DOMMatrixReadOnly(transform).m42;
        }) ?? [];
      if (!slide || from === undefined || to === undefined || from === to) return;
      // Even in the drawer's travel but where it bends, at either end of
      // its depth: keyframes there, as shares of the slide, whose curve
      // the animation takes as a whole.
      const shares = [0, 1, (meet - reach - from) / (to - from), (meet - from) / (to - from)]
        .filter((share) => share >= 0 && share <= 1)
        .sort((a, b) => a - b);
      const frames = shares.map((share) => ({
        offset: share,
        transform:
          share === 0 && released ? released : shape(fill(from + (to - from) * share, meet)),
      }));
      if (frames.every((frame) => frame.transform === frames[0].transform)) return;
      const timing = slide.effect?.getTiming();
      const own = element.animate(frames, {
        duration: Number(timing?.duration) || 0,
        easing: timing?.easing,
      });
      if (slide.startTime !== null) own.startTime = slide.startTime;
      animation = own;
      own.finished.then(
        () => {
          if (animation === own) place(end, false);
        },
        () => {},
      );
    };
    // After the drawer's own hooks have heard of the write: let go, they
    // set its slide back to the release (`takeRelease`).
    const mutations = new MutationObserver(() => queueMicrotask(follow));
    mutations.observe(popup, {
      attributes: true,
      attributeFilter: ["style", "data-swiping", "data-unmeasured"],
    });
    const resize = new ResizeObserver(() => {
      height = popup.offsetHeight;
      reach = element.offsetHeight;
      meet = null;
      follow(true);
    });
    resize.observe(popup);
    resize.observe(viewport);
    resize.observe(element);
    follow(true);
    return () => {
      mutations.disconnect();
      resize.disconnect();
      animation?.cancel();
      style.removeProperty("transform");
    };
  }, [edge, head]);
}

/**
 * How far a floating drawer stands clear of the screen's sides and bottom,
 * at its middle height: it floats as a card, its corners rounded all round.
 * The same as `--sheet-gap` in globals.css.
 */
const floatingGap: number = 8;

/**
 * How long after a floating drawer comes to rest floating its lines are let
 * go (see `pinLines`): a drag begun before then finds them still pinned.
 */
const settleDelay = 800;

/** The popup's slide to its point, as its transition has it: how long, and its curve. */
function slideTiming(popup: HTMLElement): ShapeTiming {
  // Let go, its own (`glide` in drawer-swipe.ts), written on it: read there,
  // it costs no restyle of the page before the slide's first frame.
  const own = popup.style;
  if (own.transitionDuration && own.transitionTimingFunction) {
    const length = Number.parseFloat(own.transitionDuration) || 0;
    return {
      duration: own.transitionDuration.endsWith("ms") ? length : length * 1000,
      easing: own.transitionTimingFunction,
    };
  }
  const style = getComputedStyle(popup);
  if (style.transitionProperty === "none") return { duration: 0, easing: "linear" };
  const duration = Number.parseFloat(style.transitionDuration) * 1000 || 0;
  const easing = /^[a-z-]+(\([^)]*\))?/.exec(style.transitionTimingFunction)?.[0] ?? "ease";
  return { duration, easing };
}

/**
 * A floating drawer is a card resting below full height, edge to edge at it
 * (`data-sheet-shape`, kept by `createSheetShape`, the shapes in
 * globals.css; as the page loads, `data-floating`). Between the two, its shape
 * follows it: dragged, a card at the height it last rested floating at and
 * edge to edge at full height, in step in between; let go or sent to a
 * point, from the shape it had to the one it will rest at, in step with its
 * slide there.
 *
 * The shape is drawn by `createSheetShape` (sheet-shape.ts): laid out edge
 * to edge once as it sets off, each element is moved from where it stood in
 * the card by animations the compositor runs, scrubbed by a finger and run
 * with the popup's slide when let go. Laid out anew at each step of the way,
 * as it was, the content's reflow cost a phone more than a frame each time.
 * Its text keeps the lines it had in the card (`pinLines`) until it rests
 * floating again.
 */
function useFloatingShape(
  content: HTMLElement | null,
  floating: boolean | undefined,
  letGoFloating: () => boolean | null,
) {
  const floatingRef = React.useRef(floating);
  React.useLayoutEffect(() => {
    floatingRef.current = floating;
  });
  // Sent to rest as the other shape where it already stands (a short
  // drawer's points can meet): nothing slides, so it is laid out so here.
  const restIfStill = React.useRef<() => void>(() => {});
  React.useEffect(() => {
    const frame = requestAnimationFrame(() => restIfStill.current());
    return () => cancelAnimationFrame(frame);
  }, [floating]);
  const tracking = floating !== undefined && floatingGap > 0;
  React.useEffect(() => {
    const popup = content?.closest<HTMLElement>("[data-slot=drawer-popup]");
    const viewport = popup?.parentElement;
    if (!content || !popup || !viewport || !tracking) return;
    const shape = createSheetShape(viewport, popup);
    // Let go to a point, it floats there or not before its parent says.
    const floats = () => letGoFloating() ?? !!floatingRef.current;
    shape.rest(floats());
    /** The shape it rests at now: 0 a card, 1 edge to edge. */
    const resting = () => (floats() ? 0 : 1);
    // Its height, kept from its last resize. Asked on each write to its
    // style, it laid the page out mid-frame: the fold a pan starts held up
    // the pan's first frame.
    let height = popup.offsetHeight;
    let offset = drawerMotion(popup).offset;
    // What of it showed when it last rested floating.
    let rest = floats() ? height - offset : -1;
    // The shape it last rested at, and the one it is drawn at.
    let rested = resting();
    let at = rested;
    let pinned = false;
    let dragging = false;
    let sliding = false;
    // Each slide's own number: a slide ended by a newer one, or caught,
    // doesn't settle it.
    let slide = 0;
    let timer = 0;

    /** Laid out edge to edge, drawn as at `at`; from a card, its lines pinned first. */
    const begin = () => {
      window.clearTimeout(timer);
      shape.begin(at, () => {
        if (rested !== 0 || pinned) return;
        pinLines(content);
        pinned = true;
      });
    };
    const settle = () => {
      slide++;
      sliding = false;
      shape.end(floats());
      rested = resting();
      at = rested;
      if (rested === 0) rest = height - offset;
      window.clearTimeout(timer);
      if (pinned && rested === 0)
        timer = window.setTimeout(() => {
          unpinLines(content);
          pinned = false;
        }, settleDelay);
    };
    /**
     * Sent or let go to a point: its shape slides there with it, and it
     * rests once the slide is over. (Asked every frame whether it was, the
     * page sampled every moving element's animation on its own thread.)
     */
    const follow = () => {
      const run = ++slide;
      const to = resting();
      // Read before it is laid out edge to edge and its animations made,
      // which each style read after would sample again.
      const timing = slideTiming(popup);
      // Let go, the slide starts as the finger left, the popup's and the
      // shape's alike (see `takeRelease`).
      const start = takeRelease(popup);
      if (shape.active || at !== to) {
        if (!shape.active) begin();
        shape.slide(at, to, timing, start);
        at = to;
      }
      // Restyled once, all of it, for the slide's first frame.
      const transition = slideOf(popup);
      if (transition && start !== null) transition.startTime = start;
      const over = () => {
        if (run === slide) settle();
      };
      sliding = true;
      if (transition) transition.finished.then(over, () => {});
      else over();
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
          sliding = false;
          slide++;
          window.clearTimeout(timer);
        }
        // Opened at full height, it has not rested floating yet.
        const from = rest > 0 && rest < height ? rest : height * 0.42;
        at = 1 - Math.min(1, Math.max(0, (offset + motion.movement) / (height - from)));
        // Set off only once it leaves its card: dragged down from one, it
        // keeps its shape.
        if (!shape.active && at !== rested) begin();
        else if (shape.active) shape.scrub(at);
        return;
      }
      if (dragging) {
        dragging = false;
        follow();
      } else if (moved) follow();
    };
    restIfStill.current = () => {
      if (!dragging && !sliding && !shape.active && rested !== resting()) settle();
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
      slide++;
      window.clearTimeout(timer);
      shape.end(floats());
      viewport.removeAttribute("data-sheet-shape");
      if (pinned) unpinLines(content);
    };
  }, [content, tracking, letGoFloating]);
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
 * wider, so it is left free. Measured laid out as a card (`createSheetShape`
 * sets that shape for it), so a jump to full height, unanimated, pins it as
 * it was.
 *
 * Only what can come into sight as it grows is looked at: what lies within
 * a screen's height of the drawer's top. Further down, its text first shows
 * once the drawer is at full height and scrolled, laid out at that width
 * from the start; measuring the whole of a long list took a phone more than
 * a frame.
 */
function pinLines(content: HTMLElement) {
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

  // The point a swipe let it go to, until its parent has heard (`letGo`).
  const letGoTo = React.useRef<{
    point: DrawerSnapPoint;
    /** The parent's point as it was let go. */
    from: DrawerSnapPoint | null | undefined;
    cancel(): void;
  } | null>(null);

  const [{ host, writeOffset, letGoFloating }] = React.useState(() => {
    const points = () =>
      resolveSnapPoints(latest.current.snapPoints, geometry.current.popup, geometry.current.viewport);
    const snapPoint = () =>
      letGoTo.current?.point ?? latest.current.snapPoint ?? latest.current.snapPoints?.[0] ?? null;
    const activeOffset = () =>
      snapOffset(points(), snapPoint(), geometry.current.popup, geometry.current.viewport);
    /** Its point's offset, written to the popup when it moves. */
    const writeOffset = () => {
      const element = popup.current;
      if (!element) return;
      const value = `${activeOffset() ?? 0}px`;
      if (value === geometry.current.offset) return;
      geometry.current.offset = value;
      element.style.setProperty("--drawer-snap-point-offset", value);
    };
    /**
     * Let go to a point, it slides there at once, and the parent hears of
     * it a frame on, once the compositor draws the slide: told at once, the
     * parent's render (all the explorer, for the list's drawer) held up the
     * slide's first frame, and the drawer stood still under the finger's
     * flick. Until then the point is the drawer's own; a point the parent
     * sets meanwhile wins (see below), and one it refuses is gone back to.
     */
    const letGo = (point: DrawerSnapPoint, details: DrawerChangeDetails) => {
      letGoTo.current?.cancel();
      let timer = 0;
      const frame = requestAnimationFrame(() => {
        timer = window.setTimeout(() => {
          if (letGoTo.current !== request) return;
          flushSync(() => latest.current.onSnapPointChange?.(point, details));
          letGoTo.current = null;
          writeOffset();
        });
      });
      const request = {
        point,
        from: latest.current.snapPoint,
        cancel: () => {
          cancelAnimationFrame(frame);
          window.clearTimeout(timer);
        },
      };
      letGoTo.current = request;
      writeOffset();
    };
    /**
     * Whether it floats at the point it was let go to, ahead of `floating`:
     * below its highest point, as the parents have it. Null with none.
     */
    const letGoFloating = () => {
      if (!letGoTo.current) return null;
      const highest = Math.min(...points().map((point) => point.offset));
      return (activeOffset() ?? highest) > highest + 0.5;
    };
    const host: SwipeHost = {
      popup: () => popup.current,
      viewport: () => viewport.current,
      open: () => latest.current.open,
      snapPoints: () => latest.current.snapPoints,
      snapPoint,
      points,
      activeOffset,
      popupHeight: () => geometry.current.popup,
      // The popup's own, by its classes below.
      slideDuration: () =>
        pace.current === "instant" || window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? 0
          : pace.current === "quick"
            ? 340
            : drawerDuration,
      onSnapPointChange: (point, details) => latest.current.onSnapPointChange?.(point, details),
      letGo,
      onOpenChange: (next, details) => latest.current.onOpenChange?.(next, details),
      keyboard: () => keyboardWatch.current,
    };
    return { host, writeOffset, letGoFloating };
  });
  const [swipe] = React.useState(() => createDrawerSwipe(host));

  useDrawerMotion(content, restOffset, onMotion);
  useFloatingShape(content, floating, letGoFloating);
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
      // The screen's height: a floating drawer's viewport stops short of
      // its bottom edge or runs past it, by its shape (`--sheet-bottom`).
      geometry.current.viewport =
        frame.offsetHeight + (Number.parseFloat(getComputedStyle(frame).bottom) || 0);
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
  // A new point, or new points: written only when the offset moves. The
  // parent's own point, set while one let go to waited, wins.
  React.useLayoutEffect(() => {
    const request = letGoTo.current;
    if (request && !Object.is(latest.current.snapPoint, request.from)) {
      request.cancel();
      letGoTo.current = null;
    }
    if (mounted) writeOffset();
  });
  // Gone, it tells no one where it was let go.
  React.useEffect(() => () => letGoTo.current?.cancel(), []);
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
      // One a menu or a field in it has taken is spent.
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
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
        "pointer-events-none fixed select-none",
        layer,
        // Floating: the card's edge. The popup runs past the screen's bottom
        // edge, so the viewport clips it, a gap clear of the screen's sides
        // and bottom with its bottom corners rounded; edge to edge, those
        // corners are below the screen (its shape in globals.css). It holds
        // the popup in place of the screen (`contain`), so the popup's sides
        // are its. Moving, it is narrowed and raised (`useFloatingShape`).
        floating === undefined
          ? "inset-0"
          : "top-0 right-(--sheet-gap) bottom-(--sheet-bottom) left-(--sheet-gap) origin-top overflow-clip rounded-b-sheet [contain:layout]",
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
          "group/drawer-popup pointer-events-auto fixed inset-x-0 flex h-(--drawer-content-height) max-h-(--drawer-content-max-height,none) min-h-0 origin-bottom flex-col rounded-t-sheet border-border text-sm text-ink ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform outline-none select-none [interpolate-size:allow-keywords] focus-visible:-outline-offset-2 motion-reduce:transition-none",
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
          // Its bottom on the screen's; floating, the viewport's is above or
          // below it (`--sheet-bottom`).
          floating === undefined
            ? "bottom-0"
            : "[--sheet-gap:inherit] [--sheet-bottom:inherit] bottom-[calc(-1*var(--sheet-bottom))]",
          // Its slide's length is the host's (`slideDuration`); let go, its
          // curve is a spring's (`glide` in drawer-swipe.ts).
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

/** Names the drawer, out of sight: no heading, as what's in it heads itself. */
function DrawerTitle(props: Omit<React.ComponentProps<"div">, "className">) {
  const { titleId } = useDrawer();
  return <div id={titleId} data-slot="drawer-title" className="sr-only" {...props} />;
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
  useClearOfHead,
  useHydrating,
};

export type { DrawerMotion, DrawerSnapPoint };
