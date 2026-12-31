"use client";

import * as React from "react";
import { flushSync } from "react-dom";

import { cx } from "@/app/lib/cn";
import { mapFlying } from "@/app/lib/map-flight";
import { afterMap } from "@/app/lib/page-data";
import { whenSheetRests } from "@/app/lib/sheet-rest";
import {
  drawerMotion,
  DrawerPlacesContext,
  followDrawer,
  floatingGap,
  headerPoint,
  slideOf,
  startSlide,
} from "./drawer-follow";
import type { watchKeyboard } from "./drawer-keyboard";
import {
  changeDetails,
  createDrawerSwipe,
  resolveSnapPoints,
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
function SheetLayer({
  reading = false,
  children,
}: {
  /** Lesemodus, for the sheets' look from the server's HTML on (globals.css). */
  reading?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      data-sheet-layer=""
      data-reading={reading ? "" : undefined}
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
      // Dragged up it needs all its height; dragged down, only what it has,
      // and a scroll near its end keeps its place.
      const target = !swiping ? Math.max(0, offset) : movement < 0 || rest < 0 ? 0 : rest;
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
 * How much shows of `fade`, a blur along a floating drawer's bottom edge: by
 * where the drawer is and nothing else, so it can't lag it, nor come or go
 * on its own. Whole at the drawer's middle height, it slides out below the
 * edge as the drawer grows to its full height, and in again; folding, as the
 * drawer's head (the lowest of what `head` finds in it, a photo that leads
 * it too) comes down onto it, it is squeezed into what's left between the
 * two, strongest at the edge still, so the head is never under it. Coming in
 * from below the screen, or going out, the same.
 *
 * Under a finger it is placed on each move; along a slide it is run by an
 * animation with the drawer's own length, curve and start (`followDrawer`),
 * which the compositor runs as it runs the drawer's. What carries it with the
 * popup it sits on is undone the same way: eased back
 * by a transition of its own, it strayed up the sheet, over what it holds,
 * whenever the drawer went at another pace, as every one let go does.
 */
function useEdgeFade(
  fade: React.RefObject<HTMLElement | null>,
  { head }: { head: string },
) {
  const { floatingUpTo } = React.useContext(DrawerPlacesContext);
  React.useLayoutEffect(() => {
    const element = fade.current;
    const popup = element?.closest<HTMLElement>("[data-slot=drawer-popup]");
    if (!element || !popup) return;
    const style = element.style;
    let height = popup.offsetHeight;
    let reach = element.offsetHeight;
    /**
     * How far down the drawer goes (from its full height) before its head
     * meets its bottom edge. Read as it sets off, and again as any of them
     * resizes: read on each move of a drag, it laid the page out on each.
     */
    let meet: number | null = null;
    const watched = new Set<Element>();
    const meeting = () => {
      if (meet !== null) return meet;
      const tops = [...popup.querySelectorAll(head)];
      for (const top of tops)
        if (!watched.has(top)) {
          watched.add(top);
          resize.observe(top);
        }
      const above = popup.getBoundingClientRect().top;
      const below = Math.max(0, ...tops.map((top) => top.getBoundingClientRect().bottom - above));
      const value = height - below - floatingGap;
      // Its head not there yet (its content still loading): asked again.
      if (tops.length) meet = value;
      return value;
    };
    /** What of it shows with the drawer `y` px down. */
    const shows = (y: number) => {
      const highest = floatingUpTo() ?? 0;
      const grown = highest > 0 ? Math.min(1, Math.max(0, y / highest)) : 1;
      return Math.min(reach * grown, Math.max(0, meeting() - y));
    };
    /**
     * Its look with the drawer drawn `y` px down, on its way to `to`.
     * Squeezed only along a slide, whose animation the compositor runs:
     * drawn anew at each size as a finger moved, it held up the frames, so
     * under one it is moved down as far instead.
     */
    const look = (y: number, to: number, dragging: boolean) => {
      const filled = shows(y);
      const squeezed = !dragging && y > (floatingUpTo() ?? 0);
      const down = to - y + (squeezed ? 0 : reach - filled);
      const round = (value: number) => +value.toFixed(3);
      return `translateY(${round(down)}px) scaleY(${squeezed ? round(filled / reach) : 1})`;
    };
    /** Out of the way at rest, it isn't drawn: Chrome draws dark smudges past a sheet's corners from a blur of nothing. */
    const rest = (y: number) => {
      const filled = shows(y);
      style.setProperty("visibility", filled > 0.5 ? "visible" : "hidden");
      if (filled > 0.5 && filled < reach) style.setProperty("transform", look(y, y, false));
      else style.removeProperty("transform");
    };
    const followed = followDrawer(popup, {
      height: () => height,
      ready: () => reach > 0,
      // Setting off: a photo at its head may have scrolled since.
      setOff: () => {
        meet = null;
      },
      drag: (y) => {
        style.setProperty("transform", look(y, y, true));
        style.setProperty("visibility", "visible");
      },
      rest,
      bends: () => [floatingUpTo() ?? 0, meeting() - reach, meeting()],
      tracks: [
        {
          element,
          // Its own `translate` holds it against the popup's offset.
          look: (y, { stood, released }, first) => ({ transform: look(y, stood, first && released) }),
        },
      ],
      run: () => style.setProperty("visibility", "visible"),
    });
    const resize = new ResizeObserver(() => {
      const [popupNow, reachNow] = [popup.offsetHeight, element.offsetHeight];
      const same = popupNow === height && reachNow === reach && meet !== null;
      height = popupNow;
      reach = reachNow;
      const before = meet;
      meet = null;
      // Laid out anew as it sets off or comes to rest, it stands as it did.
      if (same && Math.abs(meeting() - before!) < 0.5) return;
      followed.again();
    });
    resize.observe(popup);
    resize.observe(element);
    followed.again();
    return () => {
      followed.stop();
      resize.disconnect();
      style.removeProperty("transform");
      style.removeProperty("visibility");
    };
  }, [fade, head, floatingUpTo]);
}

/**
 * What a drawer holds (`content`) fades out as it folds down onto what stands
 * over its foot (the list's dock): whole while `whole` px of the drawer show,
 * gone at `gone`. The blur along that foot (`data-dock-blur` in its viewport)
 * goes down ahead of the drawer's head, never over it: from `meet` px
 * showing, where the two would touch. By where the drawer is
 * and nothing else, as the other sheets' blur (`useEdgeFade`): under a finger
 * on each move, along a slide by animations with the slide's own length,
 * curve and start.
 *
 * The content goes by `opacity` alone, at rest too: Safari drops the rows of
 * what it hides otherwise, and draws them anew as they come back. With
 * nothing left to blur, the blur isn't drawn: the map moving behind the
 * folded drawer would have it drawn on every frame.
 */
function useFoldAway(
  content: React.RefObject<HTMLElement | null>,
  { gone, whole, meet }: { gone: number; whole: number; meet: number },
) {
  React.useLayoutEffect(() => {
    const element = content.current;
    const popup = element?.closest<HTMLElement>("[data-slot=drawer-popup]");
    const blur = popup?.parentElement?.querySelector<HTMLElement>("[data-dock-blur]");
    if (!element || !popup) return;
    let height = popup.offsetHeight;
    /** How much of the content shows with the drawer `y` px down. */
    const shows = (y: number) => Math.min(1, Math.max(0, +((height - y - gone) / (whole - gone)).toFixed(3)));
    /** How far down the blur is then. */
    const down = (y: number) => `0px ${+Math.max(0, meet - (height - y)).toFixed(2)}px`;
    const rest = (y: number) => {
      const opacity = shows(y);
      if (opacity < 1) element.style.setProperty("opacity", String(opacity));
      else element.style.removeProperty("opacity");
      if (height - y < meet) blur?.style.setProperty("translate", down(y));
      else blur?.style.removeProperty("translate");
      blur?.style.setProperty("visibility", opacity > 0 ? "visible" : "hidden");
    };
    const followed = followDrawer(popup, {
      height: () => height,
      drag: rest,
      rest,
      bends: () => [whole, meet, gone].map((showing) => height - showing),
      tracks: [
        { element, look: (y) => ({ opacity: shows(y) }) },
        ...(blur ? [{ element: blur, look: (y: number) => ({ translate: down(y) }) }] : []),
      ],
      run: () => blur?.style.setProperty("visibility", "visible"),
    });
    const resize = new ResizeObserver(() => {
      if (popup.offsetHeight === height) return;
      height = popup.offsetHeight;
      followed.again();
    });
    resize.observe(popup);
    followed.again();
    return () => {
      followed.stop();
      resize.disconnect();
      element.style.removeProperty("opacity");
      blur?.style.removeProperty("translate");
      blur?.style.removeProperty("visibility");
    };
  }, [content, gone, whole, meet]);
}

/**
 * How long a floating drawer has rested, nothing in it changing, before its
 * next change of shape is measured ahead (`ready` in sheet-shape.ts), its
 * lines let go first where it floats. Measured for nothing, as its content
 * goes on changing, it waits twice as long each time, up to `readyLatest`.
 */
const readyDelay = 500;
const readyLatest = 4800;

/** The map has its first view: measured just as that came in, a sheet held it up by a tenth of a second on a slow phone. */
let mapIn = false;
if (typeof window !== "undefined") void afterMap().then(() => (mapIn = true));

/** Fingers on the screen: a gesture under way isn't held up by measuring. */
let fingers = 0;
if (typeof window !== "undefined")
  for (const type of ["touchstart", "touchend", "touchcancel"] as const)
    window.addEventListener(type, (event) => (fingers = event.touches.length), {
      capture: true,
      passive: true,
    });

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
 * follows it: dragged, a card up to the highest point it floats at
 * (`floatingUpTo`) and edge to edge at full height, in step in between; let
 * go or sent to a point, from the shape it had to the one it will rest at, in
 * step with its slide there.
 *
 * The shape is drawn by `createSheetShape` (sheet-shape.ts): laid out edge
 * to edge once as it sets off, each element is moved from where it stood in
 * the card by animations the compositor runs, scrubbed by a finger and run
 * with the popup's slide when let go. Laid out anew at each step of the way,
 * as it was, the content's reflow cost a phone more than a frame each time.
 * Its text keeps the lines it had in the card until it rests floating again.
 * What it sets off by is measured ahead, once it has rested a while: the
 * drag's first move did it, and the drawer stood still under the finger
 * meanwhile, some six frames on a phone.
 */
function useFloatingShape(
  content: HTMLElement | null,
  floating: boolean | undefined,
  letGoFloating: () => boolean | null,
  floatingUpTo: () => number | null,
  /** Its content is sized to where it rests (`useDrawerMotion`). */
  restOffset: boolean,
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
    const shape = createSheetShape(viewport, popup, (as) => {
      if (!restOffset) return;
      const rests = as === "full" ? 0 : Math.max(drawerMotion(popup).offset, floatingUpTo() ?? 0);
      content.style.setProperty("--drawer-rest-offset", `${rests}px`);
    });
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
    // The shape it last rested at, and the one it is drawn at.
    let rested = resting();
    let at = rested;
    let dragging = false;
    let sliding = false;
    // Each slide's own number: a slide ended by a newer one, or caught,
    // doesn't settle it.
    let slide = 0;
    let timer = 0;
    let setOff = 0;
    let delay = readyDelay;
    let measured = 0;

    /** How far what it holds is scrolled, as the page has it. */
    const scrolls = () =>
      [...popup.querySelectorAll("[data-drawer-scroll]")].map((element) => element.scrollTop).join();
    /** When its content last scrolled: not as measuring moved it. */
    let went = -Infinity;

    /**
     * Measures its next change of shape once its scroll stands still over two
     * frames. By the wait since the last scroll event alone, a page kept busy
     * measured in the midst of a flick, its scroll still going on without it:
     * laid out as a card for a moment, and its scroll put back, that stopped dead.
     */
    const ready = () => {
      const run = timer;
      const at = scrolls();
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (run !== timer) return;
          if (scrolls() === at) measure();
          else readySoon();
        }),
      );
    };
    /** Unless something else goes on. */
    const measure = () => {
      if (dragging || sliding || shape.active) return;
      if (rested === 0) shape.unpin();
      changes.takeRecords();
      // Only where its shape sets off from: not folded, lower than the
      // highest point it floats at. Covered by another drawer, it is asked
      // again once it isn't.
      if (rested === 0 && offset > (floatingUpTo() ?? 0) + 1) return;
      if (popup.hasAttribute("data-panel-open") || content.querySelector(":scope > [inert]")) return;
      const root = document.documentElement;
      if (
        fingers ||
        !mapIn ||
        mapFlying() ||
        slideOf(popup) ||
        // Scaled back behind a menu.
        root.hasAttribute("data-pushed") ||
        root.hasAttribute("data-push-returning")
      ) {
        timer = window.setTimeout(ready, readyDelay);
        return;
      }
      shape.ready();
      changes.takeRecords();
      measured = performance.now();
    };
    const readySoon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(ready, delay);
    };
    const changed = () => {
      if (shape.prepared) delay = Math.min(readyLatest, delay * 2);
      shape.stale();
      readySoon();
    };
    // What may bring in something not there as it was measured; what only
    // moves is seen as it sets off.
    const changes = new MutationObserver(changed);
    const watch = () =>
      changes.observe(content, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["class", "hidden", "open", "data-open", "inert"],
      });
    // Measured again once it has come to rest there; till then what was
    // measured is kept, for a swipe right after it is flung back to its top.
    const scrolled = ({ target }: Event) => {
      if (!(target instanceof HTMLElement)) return;
      // What measuring moved, put back.
      if (!fingers && performance.now() - measured < 100) return;
      if (target.hasAttribute("data-drawer-scroll")) went = performance.now();
      // Scrolled as it still slides up (`rising` in drawer-swipe.ts), into
      // what it left out of its layout meanwhile.
      if (sliding) shape.wake();
      if (dragging || sliding) return;
      if (target.hasAttribute("data-drawer-scroll")) readySoon();
      else changed();
    };

    /** Laid out edge to edge, drawn as at `at`. */
    const begin = () => {
      window.clearTimeout(timer);
      timer = 0;
      cancelAnimationFrame(setOff);
      delay = readyDelay;
      changes.disconnect();
      shape.begin(at);
    };
    const settle = () => {
      slide++;
      sliding = false;
      // Scrolling on from a flick, its scroll is left alone: written, iOS stops it.
      shape.end(floats(), performance.now() - went > 150);
      rested = resting();
      at = rested;
      changes.disconnect();
      watch();
      readySoon();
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
      const released = takeRelease(popup);
      const fresh = !shape.active && at !== to;
      if (fresh) begin();
      if (shape.active) shape.slide(at, to, timing);
      at = to;
      // Restyled once, all of it, for the slide's first frame.
      const transition = slideOf(popup);
      const start = (time: number) => {
        if (transition) startSlide(transition, time);
        shape.start(time);
      };
      if (fresh && transition) {
        // Sent there, it was only now laid out: drawn so before it sets off,
        // the popup and its shape together. Started at once, the slide ran on
        // while the page drew it, and its first frame came well on the way;
        // what it holds (Safari starts that from the page's last frame, long
        // past) was there already.
        transition.pause();
        transition.currentTime = 0;
        setOff = requestAnimationFrame(() => {
          setOff = requestAnimationFrame(() => {
            if (run === slide) start(Number(document.timeline.currentTime));
          });
        });
      } else if (released !== null) {
        // Let go, it starts as the finger left (see `takeRelease`), but
        // never ahead of the timeline, which stands at the last frame: not
        // begun yet, Safari dropped the layers of all that moves and made
        // them again a frame later, just as it set off.
        start(Math.min(released, Number(document.timeline.currentTime)));
      } else if (shape.active) start(Number(document.timeline.currentTime));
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
          timer = 0;
        }
        at = 1 - Math.min(1, Math.max(0, (offset + motion.movement) / (floatingUpTo() ?? height)));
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
    content.addEventListener("scroll", scrolled, { capture: true, passive: true });
    watch();
    readySoon();
    return () => {
      mutations.disconnect();
      resize.disconnect();
      changes.disconnect();
      content.removeEventListener("scroll", scrolled, { capture: true });
      slide++;
      window.clearTimeout(timer);
      timer = 0;
      cancelAnimationFrame(setOff);
      shape.end(floats());
      viewport.removeAttribute("data-sheet-shape");
      shape.unpin();
    };
  }, [content, tracking, letGoFloating, floatingUpTo, restOffset]);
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
  /** Heights it rests at: fractions of the screen's height, pixels ("66px"), or its header's (`headerPoint`). */
  snapPoints?: DrawerSnapPoint[];
  /** It stays where it is under a finger, what it holds scrolling: a page, not a sheet. */
  fixed?: boolean;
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

/** Under a header a drawer is folded to, within its card: clear of the card's corners, and the room a flick down needs to close it. */
const headerRoom = 8;
/** A folded drawer's card with no header to go by: one of one line's. */
const headerless = 60;

/** The header a drawer folds down to: the one drawn in it, of those it holds. */
const headerOf = (popup: HTMLElement) =>
  [...popup.querySelectorAll<HTMLElement>("[data-project-header], [data-panel-header]")].find(
    (element) => element.offsetHeight > 0,
  );

/**
 * How far up the screen a drawer reaches folded to `header`: its card, and
 * the gap that floats over the screen's foot by. As laid out: a sheet on its
 * way draws what it holds elsewhere.
 */
function headerHeight(popup: HTMLElement, header: HTMLElement | undefined, viewportHeight: number) {
  if (!header) return headerless + floatingGap;
  let bottom = header.offsetHeight;
  for (
    let element: Element | null = header;
    element instanceof HTMLElement && element !== popup;
    element = element.offsetParent
  )
    bottom += element.offsetTop;
  // Never so tall that it isn't out of the way.
  return Math.min(bottom + headerRoom + floatingGap, viewportHeight / 2);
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
  enters = false,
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
  /** Moving faster than usual (`quick`). */
  motion?: "quick";
  /** Mounted open, it comes in from below, as one opened later does, rather than standing in place. */
  enters?: boolean;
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
  const [phase, setPhase] = React.useState<"starting" | "ending" | null>(open && enters ? "starting" : null);
  if (open && !mounted) {
    setMounted(true);
    setPhase("starting");
  } else if (!open && mounted && phase !== "ending") setPhase("ending");
  else if (open && phase === "ending") setPhase(null);

  const viewport = React.useRef<HTMLDivElement | null>(null);
  const popup = React.useRef<HTMLDivElement | null>(null);
  const [content, setContent] = React.useState<HTMLDivElement | null>(null);
  // Heights, kept from their last resize, and the offset last written.
  const geometry = React.useRef({ popup: 0, viewport: 0, header: 0, offset: "" });
  const keyboardWatch = React.useRef<ReturnType<typeof watchKeyboard> | null>(null);
  const withKeyboard = React.useContext(KeyboardContext);

  // The point a swipe let it go to, until its parent has heard (`letGo`).
  const letGoTo = React.useRef<{
    point: DrawerSnapPoint;
    /** The parent's point as it was let go. */
    from: DrawerSnapPoint | null | undefined;
    cancel(): void;
  } | null>(null);

  // The header its `headerPoint` is measured by, watched as it grows a line.
  const headerWatch = React.useRef<{ observer: ResizeObserver; header?: HTMLElement } | null>(null);

  const [{ host, measureHeader, writeOffset, letGoFloating, places }] = React.useState(() => {
    const points = () => {
      const { popup, viewport, header } = geometry.current;
      return resolveSnapPoints(latest.current.snapPoints, popup, viewport, header);
    };
    const snapPoint = () =>
      letGoTo.current?.point ?? latest.current.snapPoint ?? latest.current.snapPoints?.[0] ?? null;
    const activeOffset = () => {
      const { popup, viewport, header } = geometry.current;
      return snapOffset(points(), snapPoint(), popup, viewport, header);
    };
    /** How high its header stands now, for its `headerPoint`, if it has one. */
    const measureHeader = () => {
      const element = popup.current;
      if (!element || !latest.current.snapPoints?.includes(headerPoint)) return;
      const header = headerOf(element);
      const watch = headerWatch.current;
      if (watch && watch.header !== header) {
        watch.observer.disconnect();
        watch.header = header;
        if (header) watch.observer.observe(header);
      }
      geometry.current.header = headerHeight(element, header, geometry.current.viewport);
    };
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
     * below its full height, as the parents have it. Null with none. (Not
     * below its highest point: a sheet as tall as what it holds floats there.)
     */
    const letGoFloating = () => (letGoTo.current ? (activeOffset() ?? 0) > 0.5 : null);
    /** How far down from its full height the highest point it floats at is, or null with none. */
    const floatingUpTo = () => {
      const below = points().map((point) => point.offset).filter((offset) => offset > 0.5);
      return below.length ? Math.min(...below) : null;
    };
    const host: SwipeHost = {
      popup: () => popup.current,
      viewport: () => viewport.current,
      open: () => latest.current.open,
      fixed: () => !!latest.current.fixed,
      snapPoints: () => latest.current.snapPoints,
      snapPoint,
      points,
      activeOffset,
      popupHeight: () => geometry.current.popup,
      measure: measureHeader,
      // The popup's own, by its classes below.
      slideDuration: () =>
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? 0
          : pace.current === "quick"
            ? 340
            : drawerDuration,
      onSnapPointChange: (point, details) => latest.current.onSnapPointChange?.(point, details),
      letGo,
      onOpenChange: (next, details) => latest.current.onOpenChange?.(next, details),
      keyboard: () => keyboardWatch.current,
    };
    /** Folded to its header, that far down. */
    const foldedAt = () => points().find(({ value }) => value === headerPoint)?.offset ?? null;
    return { host, measureHeader, writeOffset, letGoFloating, places: { floatingUpTo, foldedAt } };
  });
  const [swipe] = React.useState(() => createDrawerSwipe(host));

  // First, to measure the card before its content grows for a drag up.
  useFloatingShape(content, floating, letGoFloating, places.floatingUpTo, restOffset);
  useDrawerMotion(content, restOffset, onMotion);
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
      measureHeader();
      writeOffset();
    };
    // Its header a line taller, folded to it: once it rests, or a slide on
    // its way would turn to another place.
    let waiting = () => {};
    headerWatch.current = {
      observer: new ResizeObserver(() => {
        waiting();
        waiting = whenSheetRests(element, () => {
          if (element.hasAttribute("data-swiping")) return;
          measureHeader();
          writeOffset();
        });
      }),
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(frame);
    return () => {
      waiting();
      observer.disconnect();
      headerWatch.current?.observer.disconnect();
      headerWatch.current = null;
      geometry.current = { popup: 0, viewport: 0, header: 0, offset: "" };
    };
  }, [mounted, measureHeader, writeOffset]);
  // A new point, or new points: written only when the offset moves. The
  // parent's own point, set while one let go to waited, wins.
  React.useLayoutEffect(() => {
    const request = letGoTo.current;
    if (request && !Object.is(latest.current.snapPoint, request.from)) {
      request.cancel();
      letGoTo.current = null;
    }
    if (!mounted) return;
    // By the header it has now, which may be another since it was measured.
    if (latest.current.snapPoint === headerPoint) measureHeader();
    writeOffset();
  });
  // Gone, it tells no one where it was let go.
  React.useEffect(() => () => letGoTo.current?.cancel(), []);
  // Open, it rests where it is and isn't leaving.
  React.useLayoutEffect(() => {
    if (open && mounted) swipe.reset();
  }, [open, mounted, swipe]);
  // In: with the next frame, its first style read (measured, above) with
  // `data-starting-style`. Rendered in that frame, not after it, so it's the
  // first to show the slide under way.
  React.useLayoutEffect(() => {
    if (phase !== "starting") return;
    const frame = requestAnimationFrame(() => flushSync(() => setPhase(null)));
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
  // Dragged, it selects no text. Not by its `user-select`, which all it holds
  // inherits: turned as a drag set off and again as it ended, it restyled
  // the whole of a project each time.
  React.useEffect(() => {
    if (!mounted) return;
    const keep = (event: Event) => {
      if (popup.current?.hasAttribute("data-swiping")) event.preventDefault();
    };
    document.addEventListener("selectstart", keep);
    return () => document.removeEventListener("selectstart", keep);
  }, [mounted]);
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
          // In and out from below the screen; swiped away, as fast as it went (`startRelease` in drawer-swipe.ts).
          "[--closed-transform:translate3d(0,calc(100%+2px),0)] data-starting-style:transform-(--closed-transform) data-ending-style:transform-(--closed-transform) data-ending-style:opacity-[0.9999] data-ending-style:duration-400 data-swiping:duration-0",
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
          "transition-[transform,height,opacity,filter]",
          motion === "quick" ? "duration-340" : "duration-450",
          className,
        )}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (compositeKeys.has(event.key)) event.stopPropagation();
        }}
      >
        <DrawerPlacesContext value={places}>{edge}</DrawerPlacesContext>
        {handle}
        <div
          ref={setContent}
          data-slot="drawer-content"
          data-drawer-content=""
          className={cx(
            "flex flex-col overscroll-contain",
            // Under a handle it starts below the popup's rounded corners.
            // Rounding it anyway costs a mask that Chrome can misdraw under
            // the floating clip, as in the theme's cross-fade.
            !handle && "rounded-[inherit]",
            floating !== undefined && "[--sheet-gap:inherit]",
            contentClassName ?? "min-h-0 flex-1 overflow-hidden select-text",
          )}
        >
          <DrawerPlacesContext value={places}>{children}</DrawerPlacesContext>
        </div>
      </div>
      <DrawerPlacesContext value={places}>{screenEdge}</DrawerPlacesContext>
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
  useEdgeFade,
  useFoldAway,
  useHydrating,
};

export type { DrawerMotion, DrawerSnapPoint };
