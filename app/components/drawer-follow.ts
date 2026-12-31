"use client";

/*
 * What is drawn by where a phone's drawer is (drawer.tsx), in step with it:
 * placed on each move of a finger, and along a slide run by animations with
 * the drawer's own length, curve and start, which the compositor runs as it
 * runs the drawer's. A thing with a time or a curve of its own fell out of
 * step with it. Apart from the drawer's own code, which only phones load.
 */
import { createContext, use, useEffectEvent, useLayoutEffect, type RefObject } from "react";

/**
 * The point a drawer is folded down to its header at, out of the way: as
 * high as the header it holds and the room under it, measured (`headerHeight`
 * in drawer.tsx), whatever that comes to hold.
 */
export const headerPoint = "header";

/**
 * How far a floating drawer stands clear of the screen's sides and bottom,
 * at its middle height: it floats as a card, its corners rounded all round.
 * The same as `--sheet-gap` in globals.css.
 */
export const floatingGap: number = 8;

/** The popup's slide to a point, a CSS transition of its transform, under way or about to set off. */
export function slideOf(popup: HTMLElement) {
  return popup
    .getAnimations()
    .find(
      (animation): animation is CSSTransition =>
        animation instanceof CSSTransition &&
        animation.transitionProperty === "transform" &&
        (animation.playState === "running" || animation.playState === "paused"),
    );
}

/** What runs with each slide not yet off (`startSlide`). */
const joined = new WeakMap<Animation, Animation[]>();

/** Runs `own` with `slide`, from the moment that starts, though it stands still yet. */
export function joinSlide(slide: Animation, own: Animation) {
  if (slide.startTime !== null) own.startTime = slide.startTime;
  else if (slide.playState === "paused") {
    own.pause();
    own.currentTime = 0;
    joined.set(slide, [...(joined.get(slide) ?? []), own]);
  }
}

/** Sets `slide` off at `time` on the document's timeline, and what runs with it. */
export function startSlide(slide: Animation, time: number) {
  for (const animation of [slide, ...(joined.get(slide) ?? [])]) animation.startTime = time;
  joined.delete(slide);
}

/**
 * Where a drawer has `popup` now: how far down from the top of its height
 * it rests at its snap point, and how far a swipe has moved it.
 */
export function drawerMotion(popup: HTMLElement) {
  const style = popup.style;
  const read = (name: string) => Number.parseFloat(style.getPropertyValue(name)) || 0;
  return {
    offset: read("--drawer-snap-point-offset"),
    movement: read("--drawer-swipe-movement-y"),
  };
}

/** The offsets a drawer rests at, for what it holds. */
export type DrawerPlaces = {
  /** The highest it floats at (`floating` on DrawerContent), or null with none. */
  floatingUpTo(): number | null;
  /** Folded to its header (`headerPoint`), or null where it isn't one of its points. */
  foldedAt(): number | null;
};
const nowhere = () => null;
export const DrawerPlacesContext = createContext<DrawerPlaces>({
  floatingUpTo: nowhere,
  foldedAt: nowhere,
});

type Slide = {
  /** The offset the drawer is written to be at along it; going out, the one it left. */
  stood: number;
  /** Coming in from below the screen, or going out there. */
  away: boolean;
  /** Let go by a finger just now. */
  released: boolean;
};

type Followed = {
  /** The popup's height, kept from its last resize. */
  height(): number;
  /** Whether it can be placed yet. */
  ready?(): boolean;
  /** Setting off from rest. */
  setOff?(): void;
  /** Under a finger, `y` px down from the drawer's full height. */
  drag(y: number): void;
  /** As it is once at `y`, though it may still be sliding there; `away`, in from below the screen or out there. */
  rest(y: number, away: boolean): void;
  /** Where on the way it turns: between those it goes evenly. */
  bends(): number[];
  /** What moves, and its look along a slide, `y` px down; `first`, as it sets off. */
  tracks: { element: HTMLElement; look(y: number, slide: Slide, first: boolean): Keyframe }[];
  /** About to run along a slide. */
  run?(): void;
};

/** Keeps `followed` in step with the drawer whose popup is `popup`; `again` places it anew. */
export function followDrawer(popup: HTMLElement, followed: Followed) {
  let animations: Animation[] = [];
  /** Under a finger last: a slide let go from there starts from how it stood. */
  let dragged = false;
  // Where the drawer was last followed to; other writes to its style
  // leave what follows it be.
  let last = "";
  const cancel = () => {
    for (const animation of animations) animation.cancel();
    animations = [];
  };
  const follow = (again = false) => {
    // Hydrating, it isn't placed yet; see `data-unmeasured`.
    if (popup.hasAttribute("data-unmeasured") || followed.ready?.() === false) return;
    const { offset, movement } = drawerMotion(popup);
    const swiping = popup.hasAttribute("data-swiping");
    // Below the screen, before it comes in and as it goes out (`--closed-transform`).
    const closed = followed.height() + 2;
    const away = popup.hasAttribute("data-starting-style") || popup.hasAttribute("data-ending-style");
    const to = away ? closed : offset + movement;
    const at = `${to} ${swiping}`;
    if (at === last && !again) return;
    last = at;
    if (!dragged && !animations.length) followed.setOff?.();
    cancel();
    if (swiping) {
      dragged = true;
      followed.drag(to);
      return;
    }
    const released = dragged;
    dragged = false;
    const sliding = slideOf(popup);
    const [from, end] =
      (sliding?.effect as KeyframeEffect | null | undefined)?.getKeyframes().map((frame) => {
        const transform = String(frame.transform);
        return transform.includes("%") ? closed : new DOMMatrixReadOnly(transform).m42;
      }) ?? [];
    // On the popup, what holds a thing against its offset is left as it was
    // by one going out.
    const slide: Slide = {
      stood: away ? offset + movement : to,
      away: away || (from !== undefined && from >= closed),
      released,
    };
    followed.rest(to, slide.away);
    if (!sliding || from === undefined || end === undefined || from === end) return;
    // Even in the drawer's travel but where it bends: keyframes there, as
    // shares of the slide, whose curve the animation takes as a whole.
    const shares = [0, 1, ...followed.bends().map((y) => (y - from) / (end - from))]
      .filter((share) => share >= 0 && share <= 1)
      .sort((a, b) => a - b);
    const moving = followed.tracks
      .map(({ element, look }) => ({
        element,
        frames: shares.map((share) => look(from + (end - from) * share, slide, share === 0)),
      }))
      // It stands as it rests all the way: whole, or out of the way.
      .filter(({ frames }) => frames.some((frame) => JSON.stringify(frame) !== JSON.stringify(frames[0])));
    if (!moving.length) return;
    followed.run?.();
    const timing = sliding.effect?.getTiming();
    const own = moving.map(({ element, frames }) => {
      const animation = element.animate(
        frames.map((frame, index) => ({ ...frame, offset: shares[index] })),
        { duration: Number(timing?.duration) || 0, easing: timing?.easing, fill: "both" },
      );
      joinSlide(sliding, animation);
      return animation;
    });
    animations = own;
    own[0].finished.then(
      () => {
        if (animations !== own) return;
        followed.rest(to, slide.away);
        cancel();
      },
      () => {},
    );
  };
  // After the drawer's own hooks have heard of the write: let go, they
  // set its slide back to the release (`takeRelease`).
  const mutations = new MutationObserver(() => queueMicrotask(follow));
  mutations.observe(popup, {
    attributes: true,
    attributeFilter: ["style", "data-swiping", "data-unmeasured", "data-starting-style", "data-ending-style"],
  });
  return {
    again: () => follow(true),
    stop() {
      mutations.disconnect();
      cancel();
    },
  };
}

/** How far over the height it folds at a photo's header begins to turn into the folded one, in px. */
const faceReach = 150;

/**
 * Fades `face` in as the drawer folds down to its header, and out as it
 * unfolds: what a header that has a photo under it shows then in the photo's
 * place, where all that's left of it is a strip. By where the drawer is and
 * nothing else, over the last of its way down; not laid out till then, or
 * the sheet's change of shape would move it too. `off` fade the other way: the
 * discs its buttons have over the photo, as far as they show
 * (`--bar-in` on the header, see `ProjectPostHeader`). `onFaced` hears which
 * of the two it is now. While it covers all there is, the drawer is
 * `data-faced`: the photo under it isn't drawn, whose dark would rim its
 * corners.
 */
export function useFoldedFace(
  face: RefObject<HTMLElement | null>,
  { off, on, onFaced }: { off?: string; on: boolean; onFaced?: (faced: boolean) => void },
) {
  const { floatingUpTo, foldedAt } = use(DrawerPlacesContext);
  const say = useEffectEvent((faced: boolean) => onFaced?.(faced));
  useLayoutEffect(() => {
    const element = face.current;
    const header = element?.parentElement;
    const popup = element?.closest<HTMLElement>("[data-slot=drawer-popup]");
    if (!on || !element || !header || !popup) return;
    const discs = off ? [...header.querySelectorAll<HTMLElement>(off)] : [];
    let height = popup.offsetHeight;
    /** How much of it shows; in from below the screen and out there, that is kept. */
    let shown = 0;
    let faced = false;
    const from = (folded: number) => Math.max(folded - faceReach, ((floatingUpTo() ?? 0) + folded) / 2);
    const share = (y: number) => {
      const folded = foldedAt();
      if (folded === null) return 0;
      const starts = from(folded);
      return Math.min(1, Math.max(0, (y - starts) / (folded - starts)));
    };
    const round = (value: number) => +value.toFixed(3);
    /** The discs over the photo, which a scroll fades too. */
    const discsShow = () => 1 - (Number.parseFloat(header.style.getPropertyValue("--bar-in")) || 0);
    const set = (amount: number) => {
      shown = amount;
      popup.toggleAttribute("data-faced", amount === 1);
      element.style.opacity = String(round(amount));
      element.style.display = amount ? "flex" : "none";
      for (const disc of discs)
        if (amount) disc.style.opacity = String(round(discsShow() * (1 - amount)));
        else disc.style.removeProperty("opacity");
      if (faced === amount > 0.5) return;
      faced = !faced;
      say(faced);
    };
    const followed = followDrawer(popup, {
      height: () => height,
      drag: (y) => set(share(y)),
      // In or out from below the screen, as it stood: it doesn't fold.
      rest: (y, away) => set(away && y > (foldedAt() ?? Infinity) + 1 ? shown : share(y)),
      bends: () => {
        const folded = foldedAt();
        return folded === null ? [] : [from(folded), folded];
      },
      tracks: [
        { element, look: (y, slide) => ({ opacity: round(slide.away ? shown : share(y)) }) },
        ...discs.map((disc) => ({
          element: disc,
          look: (y: number, slide: Slide) => ({
            opacity: round(discsShow() * (1 - (slide.away ? shown : share(y)))),
          }),
        })),
      ],
      run: () => {
        element.style.display = "flex";
        popup.removeAttribute("data-faced");
      },
    });
    const resize = new ResizeObserver(() => {
      height = popup.offsetHeight;
      followed.again();
    });
    resize.observe(popup);
    followed.again();
    return () => {
      followed.stop();
      resize.disconnect();
      element.style.removeProperty("opacity");
      element.style.removeProperty("display");
      for (const disc of discs) disc.style.removeProperty("opacity");
      popup.removeAttribute("data-faced");
      if (faced) say(false);
    };
  }, [face, off, on, floatingUpTo, foldedAt]);
}
