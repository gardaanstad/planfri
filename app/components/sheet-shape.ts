/*
 * A floating drawer's change of shape (`useFloatingShape` in drawer.tsx).
 * Resting below full height it is a card, 8px clear of the screen's sides
 * and bottom; at full height it runs edge to edge, and its content is 16px
 * wider. Moving between them, it is laid out edge to edge once, and each
 * element is drawn where it stood in the card, then moved to where it
 * stands edge to edge by animations of its transform, which the compositor
 * runs: no layout or paint on any frame of the way.
 *
 * How each element is to be drawn is read off the two layouts (`wantOf`):
 * - The same size in both (text with its lines pinned, buttons, icons,
 *   chips), it only moves: from its place in the card to its place edge to
 *   edge, whichever side it keeps to.
 * - Text in a box that widens is moved by where its text sits (its start,
 *   middle or end), so it moves as above.
 * - A box that widens and draws something (a card's background, a picture)
 *   is stretched, by a hair, and what it holds is moved within it as above.
 * - A box that widens and draws nothing is left; what it holds moves.
 * The viewport, whose clip is the card's edge, is narrowed and raised: the
 * card's sides close in, its bottom edge comes up off the screen's, and
 * everything else is drawn against that, so its text is never stretched.
 * Each thing goes evenly from one to the other (`at`, 0 in the card, 1 edge
 * to edge): exact at both ends and midway, where its transform is worked out
 * against those over it, and within a tenth of a pixel between.
 *
 * What moves alike moves as one (`plan`): most of a page keeps to its left
 * edge, so the box holding it carries it all, and only what differs (what
 * keeps to the right, a photo) is moved on its own, as few things as will do
 * (`cost`). Each costs a style, a layer and a commit on every frame of a
 * drag; one by one, they took a phone more than the frame. (So a list's row
 * draws its rule as an element of its own, `data-sheet-rule`: a box that
 * draws anything is stretched, and each thing in it moved.)
 *
 * And nothing else is given a layer for it. Of a thing animated within
 * another that is (all of them, the popup sliding), Safari can't tell where
 * it will be, so it gives a layer to everything positioned that is painted
 * after it, sleeping or out of sight too, and draws all of those as the
 * slide starts: one rule moved in the list's first row made layers of its
 * three hundred rows, ninety screens of them, as each drag set off, and
 * dropped them as the sheet came to rest. That stops at a box that clips
 * what it holds, and with nothing painted after. So what moves is painted
 * last while it does (`raised`), and a list's rules, one in every row, are
 * drawn for the while as one thing over them all (`Ruling`).
 *
 * Measuring both layouts takes a phone several frames, so it is done ahead,
 * while the drawer rests and nothing else goes on (`ready`), and a drag sets
 * off by what was found then. What has changed since (its places are looked
 * at again as it sets off, and drawer.tsx hears of its content changing) is
 * measured then instead.
 */

import { markSheet } from "../lib/sheet-rest";

/** x and y as the transforms above an element draw them: x → ax·x + bx. */
type Affine = { ax: number; bx: number; ay: number; by: number };
const identity: Affine = { ax: 1, bx: 0, ay: 1, by: 0 };

type Box = Pick<DOMRect, "left" | "top" | "right" | "bottom" | "width" | "height">;

type Candidate = {
  element: Element;
  /** Its computed style, read once, as it stands. */
  style: CSSStyleDeclaration;
  /**
   * As laid out in the card, and edge to edge; none for `display: contents`.
   * Collected into `card` as it rests, either shape (see `measure`).
   */
  card: Box | null;
  full: Box | null;
  /** It lays out text, or inline boxes, itself: moved by where its text sits. */
  text: boolean;
  /** It, or what it holds, has words. */
  words: boolean;
  /** Moved as one, never looked into: text, pictures, controls, SVG. */
  leaf: boolean;
  children: Candidate[];
  /** Holds something fixed to the screen, which moving it would hold to it instead. */
  fixes: boolean;
  /** A row skipped for being out of sight: moved as one (see `collect`). */
  unseen: boolean;
  /** How it is to be drawn in the card, once measured (`wantOf`); null for a box that is left. */
  want?: Want | null;
};

/** How it is to be drawn in the card: by this map of where it stands edge to edge. */
type Want = Affine & { stretch: boolean };

type Shape = "floating" | "full";

/** Something moved: drawn in the card by `want`, what holds it by `map`, about `origin`. */
type Move = {
  element: Element;
  map: Affine;
  want: Affine;
  origin: readonly [x: number, y: number];
  /** By `translate` and `scale` rather than `transform`; see `movable`. */
  individual: boolean;
};
type Mover = Move & { animation: Animation };

/** Something painted over its neighbours while it moves: by its `z-index`, of a position if it has none. */
type Raise = { element: HTMLElement; place: boolean };

/**
 * The rules between a list's rows, drawn while they move as lines in one
 * box over the list, theirs hidden: `sheet` is that box, made ahead.
 */
type Ruling = { list: HTMLElement; sheet: HTMLElement; rules: HTMLElement[] };

/** A box whose text wraps, to keep its lines at the width it has in the card (`data-sheet-pinned`). */
type Pin = { box: HTMLElement; width: number; align: string };

/** What sets the drawer off from a shape it rests in, measured there. */
type Plan = {
  from: Shape;
  moves: Move[];
  raised: Raise[];
  rulings: Ruling[];
  pins: Pin[];
  /** Out of sight all the way; see `Scope`. */
  asleep: HTMLElement[];
  /** Where what moves stood in either shape as it was measured, from the popup's corner, to tell whether it still holds. */
  stood: Record<Shape, { element: Element; left: number; top: number; width: number; height: number }[]>;
  /** Measured with nothing in it scrolled. */
  atTop: boolean;
  /** How many elements the drawer had: with others there, places alone don't tell. */
  count: number;
  /** The rows its list had drawn: more after them, as it was scrolled on, change nothing. */
  rows: number;
  /** Rows not laid out then, moved as one: in sight since, what they hold is to be measured too. */
  unseen: Element[];
};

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
 * How it can be moved: its transform's origin from its box's corner, with the translation of its own that ours comes before, to find
 * that origin by. A transform of its own, a translation (the popup's
 * slide): moved by `translate` and `scale`, which come before it. A
 * `translate` of its own (`-translate-x-1/2`): moved by `transform`, which
 * comes after it. Both, or a scale or turn of its own: not moved, as ours
 * would upset theirs, unless ours is a translation alone (`still`), which
 * `translate` puts before whatever it has.
 */
function movable(style: CSSStyleDeclaration, still: boolean) {
  const own = style.transform;
  const matrix = own === "none" ? null : new DOMMatrixReadOnly(own);
  const translated = style.translate !== "none";
  const turned = style.scale !== "none" || style.rotate !== "none";
  if (still && (matrix || turned))
    return translated ? null : { individual: true, origin: [0, 0], translation: [0, 0] };
  const translationOnly =
    !matrix ||
    (matrix.is2D &&
      Math.abs(matrix.a - 1) < 1e-6 &&
      Math.abs(matrix.d - 1) < 1e-6 &&
      Math.abs(matrix.b) < 1e-6 &&
      Math.abs(matrix.c) < 1e-6);
  if (turned || !translationOnly || (matrix && translated)) return null;
  const [ox, oy] = style.transformOrigin.split(" ").map((value) => Number.parseFloat(value) || 0);
  return {
    individual: !!matrix,
    origin: [ox, oy],
    translation: [matrix?.m41 ?? 0, matrix?.m42 ?? 0],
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

/** Drawn nothing past its own box: what it holds is cut at its edges. */
const clips = (style: CSSStyleDeclaration) =>
  style.overflowX !== "visible" || style.overflowY !== "visible" || style.clipPath !== "none";

/** Its edges are seen: it draws something, or cuts what it holds round, or by a mask. */
const edged = (style: CSSStyleDeclaration) =>
  paints(style) ||
  (style.maskImage !== undefined && style.maskImage !== "none") ||
  (clips(style) &&
    (Number.parseFloat(style.borderTopLeftRadius) > 0 || Number.parseFloat(style.borderBottomLeftRadius) > 0));

/**
 * How far a walk of the drawer looks: what can come into sight as it moves
 * (`limit`, and the screen's `width`), and past that, with a margin
 * (`reach`), what is out of it all the way and remembers its size
 * (`contain-intrinsic-size: auto`, as a list's rows do), to skip its layout
 * meanwhile (`asleep`; the browser skips those farther off itself).
 */
type Scope = {
  limit: number;
  reach: number;
  width: number;
  asleep: HTMLElement[];
  /** Wrapping text to pin, resting as a card. */
  pins: Pin[] | null;
  /** Scrolled sideways, which another width may move. */
  scrolled: [element: Element, left: number][];
  /** Within reach, but skipped by the browser for being out of sight. */
  unseen: Element[];
};

/** Its content is skipped for being out of sight (`content-visibility`). */
const skips = (element: Element, style: CSSStyleDeclaration) =>
  style.contentVisibility === "auto" &&
  !!element.firstElementChild &&
  element.firstElementChild.checkVisibility?.({ contentVisibilityAuto: true }) === false;

/**
 * What lies within `limit` of the screen's top and below it, as laid out now
 * (`card`, as it rests: a card or edge to edge): each element's style read
 * once, its box, and what it holds, down to text and pictures. "past" for
 * what lies so far down that the browser itself skips it.
 */
function collect(element: Element, style: CSSStyleDeclaration, scope: Scope): Candidate | "past" | null {
  if (style.display === "none") return null;
  if (style.display === "contents") {
    const { children } = collectChildren(element, scope);
    return {
      element,
      style,
      card: null,
      full: null,
      text: false,
      words: children.some((child) => child.words),
      leaf: false,
      children,
      fixes: children.some((child) => child.fixes),
      unseen: false,
    };
  }
  const card = element.getBoundingClientRect();
  // Out of reach of the screen, now or at full height: as it was.
  if (card.top > scope.limit || (card.bottom < 0 && card.height > 0)) {
    if (
      card.top > scope.reach &&
      element instanceof HTMLElement &&
      style.containIntrinsicHeight.startsWith("auto")
    ) {
      if (skips(element, style)) return "past";
      scope.asleep.push(element);
    }
    return null;
  }
  // To the side of the screen (a gallery's other photos), or for screen readers alone.
  if (card.width > 0 && (card.left >= scope.width || card.right <= 0)) return null;
  if (card.width <= 1 && card.height <= 1 && clips(style)) return null;
  const fixed = style.position === "fixed";
  let leaf =
    replaced.has(element.tagName) ||
    element instanceof SVGElement ||
    // Blurs along an edge, as one. (One held to the screen by a `translate`
    // of its own is squeezed by its `transform`, see `useClearOfHead`: its
    // layers are moved instead.)
    (element.hasAttribute("data-edge-blur") && style.translate === "none");
  let text = false;
  // Skipped for being out of sight: as one, as measuring within it would lay it out.
  const unseen = !leaf && skips(element, style);
  if (unseen) {
    leaf = true;
    scope.unseen.push(element);
  }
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
    if ((element as HTMLElement).scrollLeft) scope.scrolled.push([element, element.scrollLeft]);
    // Nothing of it is seen.
    if (!text && !children.length && (!card.width || !card.height)) return null;
  }
  if (text && scope.pins) wrapped(element, style, card, scope.pins);
  return {
    element,
    style,
    card,
    full: null,
    text,
    words: text || replaced.has(element.tagName) || children.some((child) => child.words),
    leaf,
    children,
    fixes: fixed || children.some((child) => child.fixes),
    unseen,
  };
}

/** Its children's candidates, or that it lays out inline boxes itself. */
function collectChildren(element: Element, scope: Scope) {
  const children: Candidate[] = [];
  const list = element.tagName === "UL" || element.tagName === "OL";
  for (const child of element.children) {
    if (skipped.has(child.tagName) || overlaid(child)) continue;
    const style = getComputedStyle(child);
    if (style.display === "inline") return { children: [], inline: true };
    const candidate = collect(child, style, scope);
    if (candidate === "past") {
      // A list's later rows lie farther down still.
      if (list) break;
    } else if (candidate) children.push(candidate);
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

/**
 * Text in `element` that wraps, to pin at the width it has in the card, so
 * that as the drawer grows into the screen's sides its lines break where
 * they did: the drawer, its edges and its pictures widen, its text doesn't
 * reflow. Text on one line can't rewrap wider, so it is left free.
 */
function wrapped(element: Element, style: CSSStyleDeclaration, box: Box, pins: Pin[]) {
  // No room for a second line, as for most of what is set small.
  const line = Number.parseFloat(style.lineHeight);
  if (line && box.height < line * 1.6) return;
  const runs = new Map<HTMLElement, Text[]>();
  // Not into a row skipped for being out of sight: reading it would lay it out.
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) => {
    if (!(node instanceof Element)) return NodeFilter.FILTER_ACCEPT;
    return node.hasAttribute("data-card-id") && node.firstElementChild?.checkVisibility?.({ contentVisibilityAuto: true }) === false
      ? NodeFilter.FILTER_REJECT
      : NodeFilter.FILTER_SKIP;
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue?.trim()) continue;
    // The nearest box the run wraps within.
    let within = node.parentElement;
    while (within && within !== element && /^(inline|contents)$/.test(getComputedStyle(within).display))
      within = within.parentElement;
    if (!within || within.hasAttribute("data-sheet-pinned")) continue;
    const texts = runs.get(within);
    if (texts) texts.push(node as Text);
    else runs.set(within, [node as Text]);
  }
  const range = document.createRange();
  for (const [within, texts] of runs) {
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
      pins.push({
        box: within,
        width: within.getBoundingClientRect().width,
        align: getComputedStyle(within).textAlign,
      });
  }
}

/** The first thing of a scroller's that stands whole under its head, to hold it by. */
function anchorIn(scroller: HTMLElement): Element {
  const line = Math.max(0, scroller.getBoundingClientRect().top) + anchorBelow;
  let within: Element = scroller;
  for (;;) {
    const next = [...within.children].find((child) => {
      const box = child.getBoundingClientRect();
      if (box.height < 1 || box.bottom <= line) return false;
      return !/^(sticky|fixed|absolute)$/.test(getComputedStyle(child).position);
    });
    if (!next) return within;
    if (next.getBoundingClientRect().top >= line) return next;
    if (!next.firstElementChild) return next.nextElementSibling ?? next;
    within = next;
  }
}
/** Under a sheet's head and its blur's strongest, in px. */
const anchorBelow = 64;

/** The width a floating drawer's text wraps to, pinned while it grows (globals.css). */
const pinnedWidth = "--sheet-pinned-width";

function pin(pins: Pin[]) {
  for (const { box, width, align } of pins) {
    box.setAttribute("data-sheet-pinned", align);
    box.style.setProperty(pinnedWidth, `${width}px`);
  }
}

function unpin(box: HTMLElement) {
  box.removeAttribute("data-sheet-pinned");
  box.style.removeProperty(pinnedWidth);
}

/**
 * A box that draws nothing itself may still draw by its pseudo-elements, as a
 * wash behind what it holds; one drawn only while pressed draws nothing now,
 * and one keeping to its left (an entry's dot) goes with what it holds.
 */
const drawsByPseudo = (element: Element, width: number) =>
  ["::before", "::after"].some((pseudo) => {
    const style = getComputedStyle(element, pseudo);
    if (style.content === "none" || style.content === "normal") return false;
    if (!paints(style) && style.content === '""') return false;
    return !(
      style.position === "absolute" &&
      Number.parseFloat(style.left) + Number.parseFloat(style.width) < width / 2
    );
  });

/**
 * How it is to be drawn in the card: what keeps its size where it stood;
 * text in a widening box by where it sits; a widening box whose edges are
 * seen stretched to its size there. Null for one that is left, what it
 * holds moved instead.
 */
function wantOf(candidate: Candidate): Want | null {
  const { card, full, style } = candidate;
  if (!card || !full) return null;
  const moved = (dx: number): Want => ({ ax: 1, bx: dx, ay: 1, by: card.top - full.top, stretch: false });
  if (Math.abs(card.width - full.width) < 0.5 && Math.abs(card.height - full.height) < 0.5)
    return moved(card.left - full.left);
  // Its rule apart (`Ruling`), a row keeps to its left.
  if (candidate.unseen) return moved(card.left - full.left);
  const seen =
    edged(style) || (!candidate.text && !candidate.leaf && drawsByPseudo(candidate.element, full.width));
  if (candidate.text && !seen) {
    const anchor = anchorOf(style);
    if (anchor === "center") return moved(card.left + card.width / 2 - full.left - full.width / 2);
    return moved(anchor === "end" ? card.right - full.right : card.left - full.left);
  }
  if (!seen && !candidate.leaf) return null;
  const ax = full.width >= 0.5 ? card.width / full.width : 1;
  const ay = full.height >= 0.5 ? card.height / full.height : 1;
  return { ax, bx: card.left - ax * full.left, ay, by: card.top - ay * full.top, stretch: true };
}

/** Largest that a mark without words may be to be drawn a hair small, in px. */
const markSize = 48;

/**
 * Whether `map` draws it as `want` does, near enough not to be told apart: a
 * small mark (a dot, an icon) in its place, if a hair smaller, so a line's
 * many dots needn't each be moved to keep their size.
 */
function suits(map: Affine, { full, words }: Candidate, want: Affine) {
  const mark = !words && full!.width <= markSize && full!.height <= markSize;
  const near = (k: number, d: number, from: number, to: number) => {
    const [a, b] = [k * from + d, k * to + d];
    return Math.max(Math.abs(a), Math.abs(b)) < 0.1 || (mark && Math.abs(a + b) < 0.2 && Math.abs(a - b) < 2);
  };
  return (
    near(map.ax - want.ax, map.bx - want.bx, full!.left, full!.right) &&
    near(map.ay - want.ay, map.by - want.by, full!.top, full!.bottom)
  );
}

/** How to move it to be drawn by `want` in the card, what holds it drawn by `map`; null if it can't be. */
function moveOf({ element, style, full }: Candidate, map: Affine, want: Affine): Move | null {
  const still = Math.abs(want.ax / map.ax - 1) < 1e-4 && Math.abs(want.ay / map.ay - 1) < 1e-4;
  const how = movable(style, still);
  if (!how) return null;
  // Its transform's origin, laid out edge to edge, before its own translation.
  // Read in whichever shape was laid out last, so by its share of the box
  // there: a box of another height in the card (the dock's blur), measured
  // from full height, was scaled about the card's middle and drawn off by px.
  const share = (origin: number, now: number, size: number) => (now > 0 ? (origin / now) * size : origin);
  const origin = [
    full!.left - how.translation[0] + share(how.origin[0], Number.parseFloat(style.width), full!.width),
    full!.top - how.translation[1] + share(how.origin[1], Number.parseFloat(style.height), full!.height),
  ] as const;
  return { element, map, want, origin, individual: how.individual };
}

/** A rule along a row, drawn with the others of its list (`Ruling`). */
const isRule = ({ element, want }: Candidate) =>
  !!want && element.hasAttribute("data-sheet-rule") && !!element.closest("[data-sheet-rules]");

/**
 * The ways its things want to be drawn, those most want first: what a box
 * can be carried by. Things apart by their size alone (stretched) seldom
 * share one, so few are enough.
 */
function looksOf(candidates: Candidate[]) {
  const looks: { want: Want; count: number }[] = [];
  const visit = (candidate: Candidate) => {
    const { want } = candidate;
    if (want && !isRule(candidate)) {
      const same = looks.find((look) => suits(look.want, candidate, want));
      if (same) same.count++;
      else if (looks.length < 40) looks.push({ want, count: 1 });
    }
    candidate.children.forEach(visit);
  };
  candidates.forEach(visit);
  return looks
    .filter(({ count }) => count > 1)
    .sort((a, b) => b.count - a.count)
    .slice(0, 6)
    .map(({ want }) => want);
}

/**
 * Who moves how, from the top down: what already stands right with what
 * holds it isn't moved; a box that is left carries what it holds, where that
 * saves moving it apart; a stretched one's is moved within it. By whichever
 * of the ways most want (`looksOf`) leaves the fewest to move.
 */
function planner(candidates: Candidate[]) {
  const looks = looksOf(candidates);
  type Choice = { cost: number; carry: Move | null };
  const chosen = new Map<Candidate, Map<Affine, Choice>>();

  /** How a box that is left is best drawn, what holds it drawn by `map`: carried, or left. */
  function choose(candidate: Candidate, map: Affine): Choice {
    let known = chosen.get(candidate);
    if (!known) chosen.set(candidate, (known = new Map()));
    const before = known.get(map);
    if (before) return before;
    const cost = (within: Affine) =>
      candidate.children.reduce((sum, child) => sum + costOf(child, within), 0);
    const choice: Choice = { cost: cost(map), carry: null };
    const { full, style, fixes } = candidate;
    // Not where its own edges would be seen to move, or what it holds be held to it.
    if (choice.cost > 1 && full && !fixes && !clips(style))
      for (const look of looks) {
        const carried = 1 + cost(look);
        if (carried >= choice.cost) continue;
        const carry = moveOf(candidate, map, look);
        if (carry) Object.assign(choice, { cost: carried, carry });
      }
    known.set(map, choice);
    return choice;
  }

  /** How many things are to be moved for it, what holds it drawn by `map`. */
  function costOf(candidate: Candidate, map: Affine): number {
    const { want } = candidate;
    if (isRule(candidate)) return 0;
    if (!want) return choose(candidate, map).cost;
    const right = suits(map, candidate, want);
    if (!want.stretch || candidate.leaf) return right ? 0 : 1;
    const within = right ? map : want;
    return candidate.children.reduce((sum, child) => sum + costOf(child, within), right ? 0 : 1);
  }

  const moves: Move[] = [];
  const raised = new Map<HTMLElement, Raise>();
  const lists = new Map<Candidate, Rule[]>();

  /**
   * It moves: painted after what doesn't, itself and each box over it that
   * paints what it holds as one (`stacks`), up to the thing it moves within,
   * or a box that clips it.
   */
  function add(move: Move, candidate: Candidate, over: Candidate[]) {
    moves.push(move);
    for (const { element, style } of [candidate, ...over.toReversed()]) {
      if (!(element instanceof HTMLElement)) return;
      if (element !== candidate.element) {
        if (clips(style)) return;
        if (!stacks(style)) continue;
      }
      const placed = style.position !== "static";
      if (!placed || !(Number.parseInt(style.zIndex) > 0))
        raised.set(element, { element, place: !placed });
    }
  }

  /**
   * `over`: the boxes between it and the thing it moves within, or null at
   * the drawer's own level, where few things stand, each its own layer.
   * `list`: the list it is in whose rules are drawn as one.
   */
  function plan(candidate: Candidate, map: Affine, over: Candidate[] | null, list: Candidate | null) {
    const { element, want } = candidate;
    let within = map;
    let move: Move | null = null;
    if (list && (isRule(candidate) || candidate.unseen)) {
      const held = lists.get(list);
      if (held) held.push({ candidate, map });
      else lists.set(list, [{ candidate, map }]);
      if (isRule(candidate)) return;
    }
    if (want) {
      const inside = want.stretch && !candidate.leaf;
      if (!suits(map, candidate, want)) {
        move = moveOf(candidate, map, want);
        if (move) within = want;
      }
      if (move && over) add(move, candidate, over);
      else if (move) moves.push(move);
      if (!inside && (move || suits(map, candidate, want))) return;
    } else {
      move = choose(candidate, map).carry;
      if (move) within = move.want;
      if (move && over) add(move, candidate, over);
      else if (move) moves.push(move);
    }
    const popup = "[data-slot=drawer-popup]";
    const outer = element.matches(popup) || element.parentElement?.matches(popup);
    const held = outer ? null : move ? [] : [...(over ?? []), candidate];
    const ruled = element.hasAttribute("data-sheet-rules") ? candidate : list;
    for (const child of candidate.children) plan(child, within, held, ruled);
  }

  return (map: Affine) => {
    for (const candidate of candidates) plan(candidate, map, null, null);
    const rulings: Ruling[] = [];
    for (const [list, rules] of lists) {
      const ruled = rule(list, rules);
      moves.push(...ruled.moves);
      if (ruled.ruling) rulings.push(ruled.ruling);
    }
    return { moves, raised: [...raised.values()], rulings };
  };
}

/** It paints what it holds as one with itself: nothing comes between them. */
function stacks(style: CSSStyleDeclaration) {
  return (
    (style.zIndex !== "auto" && style.position !== "static") ||
    style.position === "fixed" ||
    style.position === "sticky" ||
    style.isolation === "isolate" ||
    style.opacity !== "1" ||
    style.transform !== "none" ||
    style.translate !== "none" ||
    style.scale !== "none" ||
    style.contentVisibility !== "visible" ||
    /layout|paint|strict|content/.test(style.contain) ||
    /transform|opacity|translate|scale/.test(style.willChange)
  );
}

/** A list's rule, or a row of it skipped for being out of sight, what holds it drawn by `map`. */
type Rule = { candidate: Candidate; map: Affine };

/**
 * A list's rules as one thing to move: a box over the list holding a line
 * where each is, laid out edge to edge, drawn as the first of them is to be.
 * One that isn't drawn as that is moves on its own.
 */
function rule(list: Candidate, held: Rule[]) {
  const moves: Move[] = [];
  const rules = held.filter(({ candidate }) => !candidate.unseen);
  const first = rules[0];
  if (!first) return { moves, ruling: null };
  const { map } = first;
  const want = first.candidate.want!;
  const { full, style } = first.candidate;
  const sheet = document.createElement("div");
  sheet.setAttribute("aria-hidden", "true");
  sheet.setAttribute("data-sheet-ruling", "");
  sheet.style.cssText = `position:absolute;z-index:1;pointer-events:none;transform-origin:0 0;height:0;width:${full!.width}px;left:${full!.left - list.full!.left}px;top:${full!.top - list.full!.top}px`;
  const own: HTMLElement[] = [];
  const line = (element: HTMLElement, top: number) => {
    const drawn = document.createElement("div");
    drawn.style.cssText = `position:absolute;inset-inline:0;top:${top - full!.top}px;height:${full!.height}px;background:${style.backgroundColor}`;
    sheet.append(drawn);
    own.push(element);
  };
  for (const { candidate, map: within } of held) {
    const element = candidate.element as HTMLElement;
    if (candidate.unseen) {
      // Along its bottom edge; read there, it would lay the row out.
      const hidden = element.querySelector<HTMLElement>("[data-sheet-rule]");
      // The last row's may be none.
      if (hidden && getComputedStyle(hidden).display !== "none") line(hidden, candidate.full!.bottom - full!.height);
    } else if (within === map && suits(want, candidate, candidate.want!)) line(element, candidate.full!.top);
    else {
      const move = suits(within, candidate, candidate.want!) ? null : moveOf(candidate, within, candidate.want!);
      if (move) moves.push(move);
    }
  }
  moves.push({ element: sheet, map, want, origin: [full!.left, full!.top], individual: false });
  return { moves, ruling: { list: list.element as HTMLElement, sheet, rules: own } };
}

/** `map` at `at` of the way from the card's look (0) to none (1). */
function partly({ ax, bx, ay, by }: Affine, at: number): Affine {
  const rest = 1 - at;
  return { ax: 1 + (ax - 1) * rest, bx: bx * rest, ay: 1 + (ay - 1) * rest, by: by * rest };
}

/** Its transform at `at`, under what holds it as that is drawn then. */
function frame(move: Move, at: number): Keyframe {
  const map = partly(move.map, at);
  const want = partly(move.want, at);
  const [ox, oy] = move.origin;
  const round = (value: number, places: number) => Math.round(value * places) / places;
  const kx = round(want.ax / map.ax, 1e6);
  const ky = round(want.ay / map.ay, 1e6);
  const x = round((want.bx - map.bx) / map.ax - ox * (1 - kx), 1e3);
  const y = round((want.by - map.by) / map.ay - oy * (1 - ky), 1e3);
  return move.individual
    ? { translate: `${x}px ${y}px`, scale: `${kx} ${ky}` }
    : { transform: `translate(${x}px, ${y}px) scale(${kx}, ${ky})` };
}

const frames = (move: Move, from: number, to: number) =>
  [from, (from + to) / 2, to].map((at) => frame(move, at));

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
export function createSheetShape(
  viewport: HTMLElement,
  popup: HTMLElement,
  /** Sizes its content for the shape, where that follows where it rests: laid out with it, so a scroll that has less room is drawn on its way there too. */
  size: (as: Shape) => void = () => {},
) {
  let movers: Mover[] = [];
  /** What it sets off by next, measured while it rests. */
  let ahead: Plan | null = null;
  /**
   * The last measured at the top of its scroll, where a pull on its content
   * moves it: scrolled away and flung back there, it is swiped again before
   * it has rested long enough to be measured anew.
   */
  let top: Plan | null = null;
  /** A list's rows, drawn as far as it has been scrolled (`useRevealed`). */
  const rowsDrawn = () => popup.querySelector("[data-list-motion]")?.children;
  /** How many elements it has, but for those of rows past the first `rows`, and the room held for more. */
  const elements = (rows = Infinity) => {
    let count = popup.getElementsByTagName("*").length - popup.querySelectorAll("[data-list-rest]").length;
    const drawn = rowsDrawn();
    for (let index = rows; drawn && index < drawn.length; index++) count -= 1 + drawn[index].getElementsByTagName("*").length;
    return count;
  };
  const keep = (plan: Plan) => {
    if (plan.atTop) top = plan;
    return plan;
  };
  /** Out of sight all the way, skipping their layout while it moves, and their own `content-visibility`. */
  let asleep: [HTMLElement, string][] = [];
  /** Undoes what stands only while it moves: what is raised, the lists' rules as one. */
  let restore: (() => void)[] = [];
  /** Keyed from the card's look to edge to edge, for a finger to move. */
  let scrubbing = false;
  const scrubLength = 1000;
  /**
   * As far as a finger takes it: at its very end an animation counts as
   * over, and Safari drops the layers of all it moves, as a drag went up past
   * full height, and makes them again as it came back.
   */
  const scrubEnd = scrubLength - 0.01;
  const scrubTiming = { duration: scrubLength, easing: "linear" };

  const shape = (): Shape => (viewport.getAttribute("data-sheet-shape") === "full" ? "full" : "floating");
  const lay = (as: Shape) => {
    if (viewport.getAttribute("data-sheet-shape") !== as) viewport.setAttribute("data-sheet-shape", as);
  };
  const scrollers = () =>
    [...popup.querySelectorAll<HTMLElement>("[data-drawer-scroll]")].filter((element) => element.scrollTop > 0);

  /**
   * Keeps what is read where it stands over a change of layout: lines that
   * break anew over it, or a photo of another height, moved all of it, and
   * Safari anchors no scroll by itself. By its place in the drawer, which may
   * be moving itself. Returns what puts it back.
   */
  function hold() {
    const place = (element: Element) => element.getBoundingClientRect().top - popup.getBoundingClientRect().top;
    const held = scrollers().map((scroller) => {
      const element = anchorIn(scroller);
      return { scroller, element, top: place(element) };
    });
    return () => {
      const off = held.map(({ element, top }) => place(element) - top);
      held.forEach(({ scroller }, index) => {
        if (Math.abs(off[index]) > 0.5) scroller.scrollTop += off[index];
      });
    };
  }

  /**
   * At full height, text out of sight takes the lines it has in the card
   * (`pins`), so that scrolled to, and brought down to the card, it doesn't
   * break anew as the drawer settles there. In sight, only where none of
   * its lines change.
   */
  function pinAhead(pins: Pin[]) {
    const range = document.createRange();
    const lines = ({ box }: Pin) => {
      range.selectNodeContents(box);
      return [...range.getClientRects()].map(({ width, height }) => `${Math.round(width)} ${Math.round(height)}`).join();
    };
    const seen = pins
      .filter(({ box }) => {
        const { top, bottom } = box.getBoundingClientRect();
        return bottom > 0 && top < window.innerHeight;
      })
      .map((held) => ({ held, before: lines(held) }));
    pin(pins);
    const changed = seen.filter(({ held, before }) => lines(held) !== before);
    for (const { held } of changed) unpin(held.box);
  }

  function sleep(elements: HTMLElement[]) {
    asleep = elements.map((element) => [element, element.style.contentVisibility]);
    for (const [element] of asleep) element.style.contentVisibility = "hidden";
  }

  function wake() {
    for (const [element, own] of asleep) element.style.contentVisibility = own;
    asleep = [];
  }

  function set({ raised, rulings, unseen }: Plan) {
    // Drawn from the start, and left so: Safari would only once it saw them
    // in sight, well after the sheet had brought them there.
    for (const row of unseen) if (row instanceof HTMLElement) row.style.contentVisibility = "visible";
    const write = (element: HTMLElement, name: string, value: string) => {
      const own = element.style.getPropertyValue(name);
      element.style.setProperty(name, value);
      restore.push(() => {
        if (own) element.style.setProperty(name, own);
        else element.style.removeProperty(name);
      });
    };
    for (const { element, place } of raised) {
      write(element, "z-index", "1");
      if (place) {
        write(element, "position", "relative");
        // Those it has for when it is placed (a button that sticks at times).
        write(element, "inset", "auto");
      }
    }
    for (const { list, sheet, rules } of rulings) {
      for (const rule of rules) write(rule, "visibility", "hidden");
      list.append(sheet);
      restore.push(() => sheet.remove());
    }
  }

  function unset() {
    for (const undo of restore) undo();
    restore = [];
  }

  /**
   * Measures it in the card and edge to edge: walked as it rests, laid out
   * already, then laid out as the other. What is out of sight all the way
   * down skips that layout (`content-visibility: hidden`, see `Scope`). It
   * is left laid out edge to edge, what slept still asleep and its lines
   * pinned; or `ahead` of time, as it rested.
   */
  function survey(ahead: boolean): Plan {
    const from = shape();
    // Laid out again as it is now, its scrolls as they were: the other shape may have less room for them.
    const scrolls = ahead || from === "full" ? scrollers().map((element) => [element, element.scrollTop] as const) : [];
    const putBack = ahead && from === "full" ? hold() : null;
    const atTop = scrollers().length === 0;
    const { top, left } = popup.getBoundingClientRect();
    // What can come into sight as it grows: a screen's height from its top.
    const limit = top + window.innerHeight;
    const viewportRest = viewport.getBoundingClientRect();
    const scope: Scope = {
      limit,
      reach: limit + window.innerHeight / 4,
      width: window.innerWidth,
      asleep: [],
      pins: from === "floating" ? [] : null,
      scrolled: [],
      unseen: [],
    };
    const { children: candidates } = collectChildren(viewport, scope);
    const pins = scope.pins ?? [];
    // Written after every read, so the content lays out once.
    pin(pins);
    sleep(scope.asleep);
    lay(from === "floating" ? "full" : "floating");
    size(from === "floating" ? "full" : "floating");
    const viewportOther = viewport.getBoundingClientRect();
    const other = popup.getBoundingClientRect();
    measure(candidates, from === "floating" ? "full" : "card");
    const later: Pin[] = [];
    if (ahead && from === "full") wrapped(popup, getComputedStyle(popup), popup.getBoundingClientRect(), later);
    const [card, full] = from === "floating" ? [viewportRest, viewportOther] : [viewportOther, viewportRest];
    // The viewport, its clip the card's edge: narrowed about its middle,
    // its bottom edge raised to the card's.
    const ax = card.width / full.width;
    const map: Affine = { ax, bx: card.left - ax * full.left, ay: 1, by: card.bottom - full.bottom };
    const edge: Move = {
      element: viewport,
      map: identity,
      want: map,
      origin: [full.left + full.width / 2, full.top],
      individual: false,
    };
    const stood: Plan["stood"] = { floating: [], full: [] };
    const corner: Record<Shape, { left: number; top: number }> =
      from === "floating" ? { floating: { left, top }, full: other } : { floating: other, full: { left, top } };
    const want = (candidate: Candidate) => {
      candidate.want = wantOf(candidate);
      const { card, full, element } = candidate;
      // Not the blur along the screen's edge, which a drag moves on its own.
      if (candidate.want && card && full && popup.contains(element) && !element.closest("[data-edge-blur=bottom]"))
        for (const [as, box] of [["floating", card], ["full", full]] as const)
          stood[as].push({
            element,
            left: box.left - corner[as].left,
            top: box.top - corner[as].top,
            width: box.width,
            height: box.height,
          });
      candidate.children.forEach(want);
    };
    candidates.forEach(want);
    const { moves, raised, rulings } = planner(candidates)(map);
    // Laid out again only once all of it is read, as the page is next drawn.
    lay(ahead ? from : "full");
    size(ahead ? from : "full");
    const scrollBack = () => {
      for (const [element, top] of scrolls) if (Math.abs(element.scrollTop - top) > 0.5) element.scrollTop = top;
    };
    if (!ahead) scrollBack();
    if (ahead) {
      wake();
      for (const { box } of pins) unpin(box);
      scrollBack();
      if (later.length) pinAhead(later);
      putBack?.();
      // Held once, by what is read: the browser's own anchoring, which looks
      // as the frame is drawn, would move it as far again.
      if (putBack)
        for (const [element] of scrolls) {
          const own = element.style.overflowAnchor;
          element.style.overflowAnchor = "none";
          requestAnimationFrame(() => requestAnimationFrame(() => (element.style.overflowAnchor = own)));
        }
      if (scope.scrolled.length)
        requestAnimationFrame(() => {
          for (const [element, place] of scope.scrolled)
            if (Math.abs(element.scrollLeft - place) > 0.5) element.scrollLeft = place;
        });
    }
    return {
      from,
      moves: [edge, ...moves],
      raised,
      rulings,
      pins,
      asleep: scope.asleep,
      stood,
      atTop,
      count: elements(),
      rows: rowsDrawn()?.length ?? 0,
      unseen: scope.unseen,
    };
  }

  /**
   * Whether everything it was measured by stands where it did, in the shape
   * it has now. One measured in the card holds from full height too: it
   * knows the lines to pin; the other way, they aren't known.
   */
  function holds({ from, stood, unseen, count, rows }: Plan) {
    const now = shape();
    if ((from === "full" && now !== "full") || count !== elements(rows) || unseen.some((row) => !skips(row, getComputedStyle(row)))) return false;
    const base = popup.getBoundingClientRect();
    const near = (a: number, b: number) => Math.abs(a - b) < 0.25;
    return stood[now].every(({ element, left, top, width, height }) => {
      const box = element.getBoundingClientRect();
      return (
        near(box.left - base.left, left) &&
        near(box.top - base.top, top) &&
        near(box.width, width) &&
        near(box.height, height)
      );
    });
  }

  function scrubAll(at: number) {
    for (const mover of movers) {
      if (!scrubbing) {
        const effect = mover.animation.effect as KeyframeEffect;
        effect.setKeyframes(frames(mover, 0, 1));
        effect.updateTiming(scrubTiming);
        mover.animation.pause();
      }
      mover.animation.currentTime = Math.min(at * scrubLength, scrubEnd);
    }
    scrubbing = true;
  }

  return {
    get active() {
      return movers.length > 0;
    },
    /** Measures it ahead, at rest, for the next `begin` to set off by. */
    ready() {
      if (!movers.length) ahead = keep(survey(true));
    },
    /**
     * Something in it has changed. What was measured at the top is kept, and
     * looked at again as it sets off (`holds`): scrolled away, a project's
     * header changes, and is back as it was once that is.
     */
    stale() {
      ahead = null;
    },
    get prepared() {
      return !!ahead;
    },
    /**
     * Lays it out edge to edge, drawn as at `at`, by what was measured ahead
     * if that still holds, else measured now.
     */
    begin(at: number) {
      wake();
      unset();
      for (const mover of movers) mover.animation.cancel();
      movers = [];
      let by = [ahead, top].find((plan) => plan && holds(plan));
      ahead = null;
      if (by) {
        pin(by.pins);
        sleep(by.asleep);
        lay("full");
        size("full");
      } else by = keep(survey(false));
      set(by);
      movers = by.moves.map((move) => {
        const animation = move.element.animate(frames(move, 0, 1), { ...scrubTiming, fill: "both" });
        animation.pause();
        return { ...move, animation };
      });
      scrubbing = true;
      scrubAll(at);
      markSheet(viewport, true);
    },
    /** Drawn as at `at`, a finger's. */
    scrub(at: number) {
      scrubAll(at);
    },
    /**
     * Set to move from `from` to `to` with the popup's slide, by its curve,
     * standing at `from` until `start`. Never by a `linear()` of points:
     * Safari (26 still) runs none of those on the compositor, and each thing
     * moved was drawn by the page, behind the sheet the compositor slid.
     */
    slide(from: number, to: number, timing: ShapeTiming) {
      for (const mover of movers) {
        const effect = mover.animation.effect as KeyframeEffect;
        effect.setKeyframes(frames(mover, from, to));
        effect.updateTiming(timing);
        mover.animation.currentTime = 0;
      }
      scrubbing = false;
    },
    /** Off on its slide, begun at `time` on the document's timeline, as the popup's. */
    start(time: number) {
      for (const mover of movers) mover.animation.startTime = time;
    },
    /** Laid out at rest: a card, or edge to edge. */
    rest(floating: boolean) {
      lay(floating ? "floating" : "full");
    },
    /** What sleeps out of sight laid out again, as it's scrolled to on the way. */
    wake,
    /** Its animations gone, what slept laid out again, at rest, what is read held where it stands if `held`. */
    end(floating: boolean, held = true) {
      const putBack = movers.length && held ? hold() : null;
      for (const mover of movers) mover.animation.cancel();
      movers = [];
      scrubbing = false;
      wake();
      unset();
      this.rest(floating);
      if (!held || putBack) size(floating ? "floating" : "full");
      putBack?.();
      markSheet(viewport, false);
    },
    /** Its text free to break where it fits again. */
    unpin() {
      for (const box of popup.querySelectorAll<HTMLElement>("[data-sheet-pinned]")) unpin(box);
    },
  };
}
