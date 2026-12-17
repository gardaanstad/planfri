/*
 * A floating drawer's change of shape (`useFloatingShape` in drawer.tsx).
 * Resting below full height it is a card, 8px clear of the screen's sides
 * and bottom; at full height it runs edge to edge, and its content is 16px
 * wider. Moving between them, it is laid out edge to edge once, and each
 * element is drawn where it stood in the card, then moved to where it
 * stands edge to edge by animations of its transform, which the compositor
 * runs: no layout or paint on any frame of the way.
 *
 * How each element moves is read off the two layouts:
 * - The same size in both (text with its lines pinned, buttons, icons,
 *   chips), it only moves: from its place in the card to its place edge to
 *   edge, whichever side it keeps to.
 * - Text in a box that widens is moved by where its text sits (its start,
 *   middle or end), so it moves as above.
 * - A box that widens and draws something (a row's rule, a card's
 *   background, a picture) is stretched, by a hair, and what it holds is
 *   moved within it as above.
 * - A box that widens and draws nothing is left; what it holds moves.
 * The viewport, whose clip is the card's edge, is narrowed and raised: the
 * card's sides close in, its bottom edge comes up off the screen's, and
 * everything else is drawn against that, so its text is never stretched.
 * Each element's transform is an even share of the way at each point
 * between the shapes (`at`, 0 in the card, 1 edge to edge): exact at both
 * ends, and within a fraction of a pixel between, as the scales are near 1.
 */

/** x and y as the transforms above an element draw them: x → ax·x + bx. */
type Affine = { ax: number; bx: number; ay: number; by: number };
const identity: Affine = { ax: 1, bx: 0, ay: 1, by: 0 };

/** An element's own transform in the card's look: moved by t, scaled by k about its origin. */
type Pose = { tx: number; ty: number; kx: number; ky: number };

type Candidate = {
  element: Element;
  /** Its computed style, read once, as it stands. */
  style: CSSStyleDeclaration;
  /**
   * As laid out in the card, and edge to edge; none for `display: contents`.
   * Collected into `card` as it rests, either shape (see `measure`).
   */
  card: DOMRect | null;
  full: DOMRect | null;
  /** It lays out text, or inline boxes, itself: moved by where its text sits. */
  text: boolean;
  /** Moved as one, never looked into: text, pictures, controls, SVG. */
  leaf: boolean;
  children: Candidate[];
};

type Mover = { element: Element; pose: Pose; individual: boolean; animation: Animation };

export type ShapeTiming = { duration: number; easing: string };

const replaced = new Set(["IMG", "PICTURE", "VIDEO", "CANVAS", "IFRAME", "INPUT", "TEXTAREA", "SELECT", "OBJECT", "EMBED"]);
const skipped = new Set(["SCRIPT", "STYLE", "TEMPLATE", "LINK", "META"]);

function transparent(color: string) {
  return color === "transparent" || /rgba\(.*,\s*0\)$/.test(color) || /\/\s*0\)$/.test(color);
}

/** It draws something of its own: a background, border, shadow, outline or blur. */
function paints(style: CSSStyleDeclaration) {
  if (!transparent(style.backgroundColor) || style.backgroundImage !== "none") return true;
  if (style.boxShadow !== "none" || (style.backdropFilter && style.backdropFilter !== "none")) return true;
  if (style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0) return true;
  for (const side of ["Top", "Right", "Bottom", "Left"] as const) {
    if (
      Number.parseFloat(style[`border${side}Width`]) > 0 &&
      style[`border${side}Style`] !== "none" &&
      !transparent(style[`border${side}Color`])
    )
      return true;
  }
  return false;
}

/** Where its text sits. */
function anchorOf(style: CSSStyleDeclaration) {
  const flex = style.display.includes("flex") && !style.flexDirection.startsWith("column");
  const align = flex ? style.justifyContent : style.textAlign;
  const rtl = style.direction === "rtl";
  if (align === "center") return "center";
  if (align === "end" || align === "flex-end" || align === (rtl ? "left" : "right")) return "end";
  return "start";
}

/**
 * How it can be moved, and its transform's origin from its box's corner
 * with the translation of its own that ours comes before, to find that
 * origin by. A transform of its own, a translation (the popup's slide):
 * moved by `translate` and `scale`, which come before it. A `translate` of
 * its own (`-translate-x-1/2`): moved by `transform`, which comes after it.
 * Both, or a scale or turn of its own: not moved, as ours would upset theirs.
 */
function movable(style: CSSStyleDeclaration) {
  const own = style.transform;
  const matrix = own === "none" ? null : new DOMMatrixReadOnly(own);
  const translationOnly =
    !matrix ||
    (matrix.is2D &&
      Math.abs(matrix.a - 1) < 1e-6 &&
      Math.abs(matrix.d - 1) < 1e-6 &&
      Math.abs(matrix.b) < 1e-6 &&
      Math.abs(matrix.c) < 1e-6);
  const turned = style.scale !== "none" || style.rotate !== "none";
  if (turned || !translationOnly || (matrix && style.translate !== "none")) return null;
  const [ox, oy] = style.transformOrigin.split(" ").map((value) => Number.parseFloat(value) || 0);
  return {
    individual: !!matrix,
    origin: [ox, oy] as const,
    translation: [matrix?.m41 ?? 0, matrix?.m42 ?? 0] as const,
  };
}

/** Over the page in the top layer, or a dialog: not the drawer's to move. */
function overlaid(element: Element) {
  if (element.tagName === "DIALOG") return element.hasAttribute("open");
  if (!element.hasAttribute("popover")) return false;
  try {
    return element.matches(":popover-open");
  } catch {
    return false;
  }
}

/**
 * How far down a walk of the drawer looks: what can come into sight as it
 * moves (`limit`), and past that, with a margin (`reach`), what is out of
 * it all the way and remembers its size (`contain-intrinsic-size: auto`, as
 * a list's rows do), to skip its layout meanwhile (`asleep`).
 */
type Scope = { limit: number; reach: number; asleep: HTMLElement[] };

/**
 * What lies within `limit` of the screen's top and below it, as laid out now
 * (`card`, as it rests: a card or edge to edge): each element's style read
 * once, its box, and what it holds, down to text and pictures.
 */
function collect(element: Element, style: CSSStyleDeclaration, scope: Scope): Candidate | null {
  if (style.display === "none") return null;
  if (style.display === "contents") {
    const { children } = collectChildren(element, scope);
    return { element, style, card: null, full: null, text: false, leaf: false, children };
  }
  const card = element.getBoundingClientRect();
  // Out of reach of the screen, now or at full height: as it was.
  if (card.top > scope.limit || (card.bottom < 0 && card.height > 0)) {
    if (
      card.top > scope.reach &&
      element instanceof HTMLElement &&
      style.containIntrinsicHeight.startsWith("auto")
    )
      scope.asleep.push(element);
    return null;
  }
  let leaf = replaced.has(element.tagName) || element instanceof SVGElement;
  let text = false;
  // Its content skipped for being out of sight (`content-visibility`): as
  // one, as measuring within it would lay it out.
  if (
    !leaf &&
    style.contentVisibility === "auto" &&
    element.firstElementChild &&
    !element.firstElementChild.checkVisibility?.({ contentVisibilityAuto: true })
  )
    leaf = true;
  if (!leaf)
    for (const node of element.childNodes)
      if (node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim()) {
        text = leaf = true;
        break;
      }
  let children: Candidate[] = [];
  if (!leaf) {
    const held = collectChildren(element, scope);
    if (held.inline) text = leaf = true;
    else children = held.children;
  }
  return { element, style, card, full: null, text, leaf, children };
}

/** Its children's candidates, or that it lays out inline boxes itself. */
function collectChildren(element: Element, scope: Scope) {
  const children: Candidate[] = [];
  for (const child of element.children) {
    if (skipped.has(child.tagName) || overlaid(child)) continue;
    const style = getComputedStyle(child);
    if (style.display === "inline") return { children: [], inline: true };
    const candidate = collect(child, style, scope);
    if (candidate) children.push(candidate);
  }
  return { children, inline: false };
}

/**
 * Each one's box as laid out now, as the shape `into`: collected resting
 * as the other one, in `card`, it moves to `full` first if `into` is the card.
 */
function measure(candidates: Candidate[], into: "card" | "full") {
  for (const candidate of candidates) {
    if (candidate.card) {
      if (into === "card") candidate.full = candidate.card;
      candidate[into] = candidate.element.getBoundingClientRect();
    }
    measure(candidate.children, into);
  }
}

function settled(pose: Pose) {
  return (
    Math.abs(pose.tx) < 0.05 &&
    Math.abs(pose.ty) < 0.05 &&
    Math.abs(pose.kx - 1) < 1e-4 &&
    Math.abs(pose.ky - 1) < 1e-4
  );
}

/** Its own transform in the card's look, under its parent's `map`, and its children's map. */
function poseOf(
  candidate: Candidate,
  map: Affine,
  kind: "move" | "anchor" | "stretch",
  how: NonNullable<ReturnType<typeof movable>>,
) {
  const card = candidate.card!;
  const full = candidate.full!;
  // Its transform's origin, laid out edge to edge, before its own translation.
  const ox = full.left - how.translation[0] + how.origin[0];
  const oy = full.top - how.translation[1] + how.origin[1];
  const stretch = kind === "stretch";
  const kx = stretch && full.width >= 0.5 ? card.width / (map.ax * full.width) : 1 / map.ax;
  const ky = stretch && full.height >= 0.5 ? card.height / (map.ay * full.height) : 1 / map.ay;
  // The points it is moved by: its corner, or where its text sits.
  let xCard = card.left;
  let xFull = full.left;
  const anchor = kind === "anchor" ? anchorOf(candidate.style) : "start";
  if (anchor === "center") {
    xCard += card.width / 2;
    xFull += full.width / 2;
  } else if (anchor === "end") {
    xCard = card.right;
    xFull = full.right;
  }
  const pose: Pose = {
    tx: (xCard - map.bx) / map.ax - ox - kx * (xFull - ox),
    ty: (card.top - map.by) / map.ay - oy - ky * (full.top - oy),
    kx,
    ky,
  };
  const within: Affine = {
    ax: map.ax * kx,
    bx: map.ax * (ox + pose.tx - kx * ox) + map.bx,
    ay: map.ay * ky,
    by: map.ay * (oy + pose.ty - ky * oy) + map.by,
  };
  return { pose, within };
}

/**
 * Who moves how, from the top down: what keeps its size moves whole; text
 * in a widening box by where it sits; a widening box that draws something
 * is stretched, and what it holds moved within it; one that draws nothing
 * is left, and what it holds moved.
 */
function plan(candidate: Candidate, map: Affine, movers: Omit<Mover, "animation">[]) {
  const { card, full, style } = candidate;
  if (!card || !full) {
    for (const child of candidate.children) plan(child, map, movers);
    return;
  }
  const leaf = candidate.leaf || candidate.children.length === 0;
  const same = Math.abs(card.width - full.width) < 0.5 && Math.abs(card.height - full.height) < 0.5;
  const drawn = !same && paints(style);
  const kind = same
    ? "move"
    : candidate.text && !drawn
      ? "anchor"
      : drawn || leaf
        ? "stretch"
        : null;
  const how = kind && movable(style);
  if (!kind || !how) {
    // Nothing of its own to move, or it can't be: what it holds is moved.
    if (!leaf) for (const child of candidate.children) plan(child, map, movers);
    return;
  }
  const { pose, within } = poseOf(candidate, map, kind, how);
  if (!settled(pose)) movers.push({ element: candidate.element, pose, individual: how.individual });
  if (kind === "stretch" && !leaf) for (const child of candidate.children) plan(child, within, movers);
}

/** Its transform at `at` of the way from the card's look (0) to none (1). */
function frame(mover: Pick<Mover, "pose" | "individual">, at: number): Keyframe {
  const rest = 1 - at;
  const { tx, ty, kx, ky } = mover.pose;
  const x = tx * rest;
  const y = ty * rest;
  const sx = 1 + (kx - 1) * rest;
  const sy = 1 + (ky - 1) * rest;
  return mover.individual
    ? { translate: `${x}px ${y}px`, scale: `${sx} ${sy}` }
    : { transform: `translate(${x}px, ${y}px) scale(${sx}, ${sy})` };
}

/** Timing functions' keywords as cubic-béziers. */
const keywordCurves: Record<string, readonly number[]> = {
  linear: [0, 0, 1, 1],
  ease: [0.25, 0.1, 0.25, 1],
  "ease-in": [0.42, 0, 1, 1],
  "ease-out": [0, 0, 0.58, 1],
  "ease-in-out": [0.42, 0, 0.58, 1],
};

/**
 * The way from `from` to `to` (of `at`) eased by `easing`, a cubic-bézier,
 * as a `linear()` timing function of the slide's time: one curve for every
 * element, as each one's transform is an even share of the way at each
 * `at`, its keyframes those of `at` 0 and 1. Null for another curve.
 */
function sweep(from: number, to: number, easing: string) {
  const curve =
    keywordCurves[easing] ??
    /^cubic-bezier\(([^)]*)\)$/.exec(easing)?.[1].split(",").map(Number);
  if (curve?.length !== 4 || !curve.every(Number.isFinite)) return null;
  const [x1, y1, x2, y2] = curve;
  const along = (a: number, b: number, t: number) =>
    3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  const stops: string[] = [];
  // Even steps along the curve: closest where it turns fastest.
  for (let step = 0; step <= 24; step++) {
    const t = step / 24;
    const at = from + (to - from) * along(y1, y2, t);
    stops.push(`${Math.round(at * 1e5) / 1e5} ${Math.round(along(x1, x2, t) * 1e4) / 100}%`);
  }
  return `linear(${stops.join(", ")})`;
}

/**
 * The shape of the floating drawer whose viewport (its clip) is `viewport`,
 * and whose popup is `popup`, between the card (`at` 0) and edge to edge
 * (1). Its layout's shape is `data-sheet-shape` on the viewport, "floating"
 * or "full", which this keeps: `rest` lays it out as either; `begin` lays it
 * out edge to edge and draws it as at `at`; a finger moves it by `scrub`, a
 * slide by `slide`, which runs with the popup's own transition; `end` drops
 * it all and lays it out at rest. (Until it is kept, as the page loads,
 * `data-floating` gives its shape.) Kept here rather than read off
 * `data-floating`, a render that sends it to a point leaves its layout as
 * it was, to be measured without laying it out again.
 */
export function createSheetShape(viewport: HTMLElement, popup: HTMLElement) {
  let movers: Mover[] = [];
  /** Out of sight all the way, skipping their layout while it moves, and their own `content-visibility`. */
  let asleep: [HTMLElement, string][] = [];
  let scrubbing = false;
  /** Each one's keyframes are its look at `at` 0 and 1, as they are made. */
  let keyed = true;
  const scrubLength = 1000;
  const scrubTiming = { duration: scrubLength, easing: "linear" };
  // Without `linear()` (Safari before 17.2), a slide keys each element anew.
  const sweeps = CSS.supports("transition-timing-function", "linear(0, 1)");

  function scrubAll(at: number) {
    for (const mover of movers) {
      if (!scrubbing) {
        const effect = mover.animation.effect as KeyframeEffect;
        if (!keyed) effect.setKeyframes([frame(mover, 0), frame(mover, 1)]);
        effect.updateTiming(scrubTiming);
        mover.animation.pause();
      }
      mover.animation.currentTime = at * scrubLength;
    }
    keyed = true;
    scrubbing = true;
  }

  return {
    get active() {
      return movers.length > 0;
    },
    /**
     * Measures it in the card and edge to edge, then lays it out edge to
     * edge, drawn as at `at`. `pin` runs first, resting as a card.
     *
     * Walked as it rests, laid out already, it is laid out again only as
     * the other shape and back: what is out of sight all the way down skips
     * those layouts (`content-visibility: hidden`, see `Scope`) until it
     * rests, which in a long list was most of their cost.
     */
    begin(at: number, pin?: () => void) {
      this.wake();
      for (const mover of movers) mover.animation.cancel();
      movers = [];
      const fromCard = viewport.getAttribute("data-sheet-shape") !== "full";
      if (fromCard) pin?.();
      // What can come into sight as it grows: a screen's height from its top.
      const limit = popup.getBoundingClientRect().top + window.innerHeight;
      const viewportRest = viewport.getBoundingClientRect();
      const scope: Scope = { limit, reach: limit + window.innerHeight / 4, asleep: [] };
      const { children: candidates } = collectChildren(viewport, scope);
      asleep = scope.asleep.map((element) => [element, element.style.contentVisibility]);
      for (const [element] of asleep) element.style.contentVisibility = "hidden";
      let viewportCard = viewportRest;
      let viewportFull = viewportRest;
      if (fromCard) {
        viewport.setAttribute("data-sheet-shape", "full");
        viewportFull = viewport.getBoundingClientRect();
        measure(candidates, "full");
      } else {
        viewport.setAttribute("data-sheet-shape", "floating");
        viewportCard = viewport.getBoundingClientRect();
        measure(candidates, "card");
        viewport.setAttribute("data-sheet-shape", "full");
      }
      // The viewport, its clip the card's edge: narrowed about its middle,
      // its bottom edge raised to the card's.
      const middle = viewportFull.left + viewportFull.width / 2;
      const kx = viewportCard.width / viewportFull.width;
      const root: Omit<Mover, "animation"> = {
        element: viewport,
        pose: {
          tx: viewportCard.left - middle - kx * (viewportFull.left - middle),
          ty: viewportCard.bottom - viewportFull.bottom,
          kx,
          ky: 1,
        },
        individual: false,
      };
      const map: Affine = {
        ...identity,
        ax: kx,
        bx: middle + root.pose.tx - kx * middle,
        by: root.pose.ty,
      };
      const planned: Omit<Mover, "animation">[] = [root];
      for (const candidate of candidates) plan(candidate, map, planned);
      movers = planned.map((mover) => {
        const animation = mover.element.animate([frame(mover, 0), frame(mover, 1)], {
          ...scrubTiming,
          fill: "both",
        });
        animation.pause();
        return { ...mover, animation };
      });
      keyed = true;
      scrubbing = true;
      scrubAll(at);
      return movers.length;
    },
    /** Drawn as at `at`, a finger's. */
    scrub(at: number) {
      scrubAll(at);
    },
    /**
     * Moved from `from` to `to` with the popup's slide, which starts with
     * it, at `start` on the document's timeline if given, else now: their
     * timing changed, their keyframes kept (see `sweep`).
     */
    slide(from: number, to: number, timing: ShapeTiming, start: number | null = null) {
      const easing = sweeps && keyed ? sweep(from, to, timing.easing) : null;
      const retimed = { duration: timing.duration, easing: easing ?? timing.easing };
      for (const mover of movers) {
        const effect = mover.animation.effect as KeyframeEffect;
        if (!easing) effect.setKeyframes([frame(mover, from), frame(mover, to)]);
        effect.updateTiming(retimed);
        if (start !== null) mover.animation.startTime = start;
        else {
          mover.animation.currentTime = 0;
          mover.animation.play();
        }
      }
      keyed = !!easing;
      scrubbing = false;
    },
    /** Laid out at rest: a card, or edge to edge. */
    rest(floating: boolean) {
      viewport.setAttribute("data-sheet-shape", floating ? "floating" : "full");
    },
    /** What slept while it moved laid out again. */
    wake() {
      for (const [element, own] of asleep) element.style.contentVisibility = own;
      asleep = [];
    },
    /** Its animations gone, laid out at rest. */
    end(floating: boolean) {
      for (const mover of movers) mover.animation.cancel();
      movers = [];
      scrubbing = false;
      this.wake();
      this.rest(floating);
    },
  };
}
