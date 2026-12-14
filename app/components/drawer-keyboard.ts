/*
 * A phone's keyboard over a drawer (drawer.tsx): while a field in the
 * drawer has focus and the keyboard covers the screen's bottom, the
 * drawer's viewport carries the keyboard's height as
 * `--drawer-keyboard-inset`, the field's scroller gets room to scroll it
 * clear, and the field is scrolled to the middle of what shows above the
 * keyboard. A tap on a field focuses it without iOS scrolling the page to
 * it, which would shift the fixed sheets. Ported from Base UI's drawer.
 */

/** Shrinks of the visual viewport smaller than this are the browser's bars. */
const keyboardThreshold = 60;
const margin = 16;
/** Room below a field the keyboard covers, to scroll it clear. */
const slack = 48;
const realignEvery = 150;
const realignPasses = 4;
const settleFrames = 60;
const tapSlop = 10;
const inputTypes = new Set(["email", "number", "password", "search", "tel", "text", "url"]);

function keyboardInput(element: Element | null): HTMLElement | null {
  if (!(element instanceof HTMLElement)) return null;
  if (element.isContentEditable) {
    let host: HTMLElement = element;
    while (host.parentElement?.isContentEditable) host = host.parentElement;
    return host;
  }
  if (
    (element instanceof HTMLTextAreaElement ||
      (element instanceof HTMLInputElement && inputTypes.has(element.type))) &&
    !element.matches(":disabled")
  )
    return element;
  const control = element.closest("label")?.control;
  return control ? keyboardInput(control) : null;
}

/** What of the screen shows above the keyboard, if it's up. */
function visibleBand() {
  const view = window.visualViewport;
  if (!view || view.scale !== 1 || window.innerHeight - view.height <= keyboardThreshold)
    return null;
  const top = Math.max(0, view.offsetTop);
  return { top, bottom: Math.min(window.innerHeight, top + view.height) };
}

function scrollerFor(target: HTMLElement, root: Element) {
  const scrolls = (node: HTMLElement, intent: boolean) => {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow !== "auto" && overflow !== "scroll") return false;
    return intent ? node.clientHeight > 0 : node.scrollHeight > node.clientHeight;
  };
  for (const intent of [false, true])
    for (let node = target.parentElement; node; node = node.parentElement) {
      if (scrolls(node, intent)) return node;
      if (node === root) break;
    }
  return null;
}

/** Moves `target` out of sight for one synchronous focus, so iOS doesn't chase it. */
function hideForFocus(target: HTMLElement, translate: number) {
  const { opacity, transform, transition } = target.style;
  target.style.transition = "none";
  target.style.opacity = "0";
  target.style.transform = `translateY(${translate}px)`;
  return () => {
    Object.assign(target.style, { opacity, transform, transition });
  };
}

/**
 * Watches `root` (a drawer's viewport) while it is open; returns the touch
 * handlers its swipe passes on, to tell a tap on a field from a drag.
 */
export function watchKeyboard(root: HTMLElement) {
  let field: HTMLElement | null = null;
  let adjusted: { element: HTMLElement; padding: string; scrollPadding: string; anchor: string; base: number; baseScroll: number } | null = null;
  let frame = 0;
  let timer = 0;
  let scrollElement: HTMLElement | null = null;
  let destination = 0;
  let checks = 0;
  let observed = -1;
  let focusingByTap = false;
  let tap: { x: number; y: number; moved: boolean } | null = null;

  // Written only when it changes: it is inherited, so each write restyles
  // all the drawer holds, and each focus that isn't a field clears it (a
  // press on any button, the grip's too, restyled the whole list).
  let inset = 0;
  const setInset = (next: number) => {
    const value = Math.max(0, Math.ceil(next));
    if (value === inset) return;
    inset = value;
    if (value) root.style.setProperty("--drawer-keyboard-inset", `${value}px`);
    else root.style.removeProperty("--drawer-keyboard-inset");
  };

  function restore() {
    if (!adjusted) return;
    const { element } = adjusted;
    element.style.paddingBottom = adjusted.padding;
    element.style.scrollPaddingBottom = adjusted.scrollPadding;
    element.style.overflowAnchor = adjusted.anchor;
    adjusted = null;
  }

  function setSlack(element: HTMLElement, amount: number) {
    if (adjusted && (adjusted.element !== element || !adjusted.element.isConnected)) restore();
    if (amount <= 0) return restore();
    if (!adjusted) {
      const style = getComputedStyle(element);
      adjusted = {
        element,
        padding: element.style.paddingBottom,
        scrollPadding: element.style.scrollPaddingBottom,
        anchor: element.style.overflowAnchor,
        base: Number.parseFloat(style.paddingBottom) || 0,
        baseScroll: Number.parseFloat(style.scrollPaddingBottom) || 0,
      };
    }
    element.style.overflowAnchor = "none";
    element.style.paddingBottom = `${adjusted.base + Math.ceil(amount)}px`;
    element.style.scrollPaddingBottom = `${adjusted.baseScroll + margin}px`;
  }

  function clear() {
    field = null;
    scrollElement = null;
    setInset(0);
    restore();
    cancelAnimationFrame(frame);
    window.clearTimeout(timer);
  }

  function align() {
    const target = field;
    if (!target || !root.contains(target)) {
      setInset(0);
      restore();
      return;
    }
    const band = visibleBand();
    if (!band) {
      setInset(0);
      restore();
      return;
    }
    setInset(window.innerHeight - band.bottom);
    const scroller = scrollerFor(target, root);
    if (!scroller) return restore();
    const box = scroller.getBoundingClientRect();
    const overlap = Math.max(0, box.bottom - band.bottom);
    setSlack(scroller, overlap > 0 ? overlap + slack : 0);
    const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    if (max <= 0) return;
    const top = Math.max(box.top, band.top) + margin;
    const bottom = Math.min(box.bottom, band.bottom) - margin;
    if (bottom <= top) return;
    const rect = target.getBoundingClientRect();
    const next = Math.round(
      Math.min(Math.max(scroller.scrollTop + (rect.top + rect.bottom - top - bottom) / 2, 0), max),
    );
    const steady = scrollElement === scroller && Math.abs(destination - next) <= 1;
    if (!steady) {
      // Scrolled only once where it goes holds for two looks: layout may
      // still be moving with the focus.
      checks = scrollElement === scroller ? checks + 1 : 1;
      scrollElement = scroller;
      destination = next;
      observed = -1;
      if (checks <= settleFrames) {
        frame = requestAnimationFrame(align);
        return;
      }
    } else if (observed >= 0) {
      const now = scroller.scrollTop;
      // Arrived, or still on its way: left alone.
      if (Math.abs(now - next) <= 1 || now !== observed) {
        observed = now;
        return;
      }
    }
    scrollElement = scroller;
    destination = next;
    checks = 0;
    observed = scroller.scrollTop;
    scroller.scrollTo({
      top: next,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }

  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(align);
  };
  // With the keyboard up, iOS settles a new focus late; look again a few times.
  const realign = () => {
    let passes = realignPasses;
    const pass = () => {
      align();
      if (--passes > 0) timer = window.setTimeout(pass, realignEvery);
    };
    window.clearTimeout(timer);
    timer = window.setTimeout(pass, realignEvery);
  };
  const capture = (target: EventTarget | null) => {
    const input = keyboardInput(target as Element | null);
    if (!input || !root.contains(input)) return false;
    if (field !== input) scrollElement = null;
    field = input;
    return true;
  };

  const focusIn = (event: FocusEvent) => {
    focusingByTap = false;
    if (!capture(event.target)) return clear();
    if (visibleBand()) realign();
    schedule();
  };
  const focusOut = (event: FocusEvent) => {
    if (focusingByTap) return;
    if (capture(event.relatedTarget)) return schedule();
    clear();
  };
  const viewportChange = () => {
    if (field || capture(document.activeElement)) schedule();
  };
  // A finger down owns the scroll from here.
  const pointerDown = () => {
    cancelAnimationFrame(frame);
    window.clearTimeout(timer);
    scrollElement = null;
  };

  document.addEventListener("focusin", focusIn, true);
  document.addEventListener("focusout", focusOut, true);
  document.addEventListener("pointerdown", pointerDown, true);
  window.visualViewport?.addEventListener("resize", viewportChange);
  window.visualViewport?.addEventListener("scroll", viewportChange);
  if (capture(document.activeElement)) schedule();

  return {
    touchStart(event: TouchEvent) {
      const touch = event.touches[0];
      tap = touch ? { x: touch.clientX, y: touch.clientY, moved: false } : null;
    },
    touchMove(event: TouchEvent) {
      const touch = event.touches[0];
      if (!tap || !touch || tap.moved) return;
      if (Math.abs(touch.clientX - tap.x) > tapSlop || Math.abs(touch.clientY - tap.y) > tapSlop)
        tap.moved = true;
    },
    /** A tap on a field: focused here, without the page scrolling to it. */
    touchEnd(event: TouchEvent) {
      const start = tap;
      tap = null;
      const touch = event.changedTouches[0];
      if (!start || start.moved || !touch) return;
      const at = document.elementFromPoint(touch.clientX, touch.clientY);
      const exact = keyboardInput(at);
      // Another control at the lift point keeps its tap.
      if (!exact && at?.closest("button,a,input,select,textarea,[role=button],label")) return;
      const input = exact ?? keyboardInput(event.target as Element | null);
      const clicked = exact ? at : (event.target as Element | null);
      if (!input || !clicked || !root.contains(input) || !root.contains(clicked)) return;
      // Pinch-zoomed, the browser places the caret itself.
      if (window.visualViewport && window.visualViewport.scale !== 1) return;
      // Focused with the keyboard up, the tap moves the caret.
      const focused = document.activeElement === input;
      if (focused && (!window.visualViewport || visibleBand())) return;
      event.preventDefault();
      focusingByTap = true;
      const show = hideForFocus(input, -2000);
      try {
        if (focused) input.blur();
        input.focus({ preventScroll: true });
      } finally {
        show();
        focusingByTap = false;
      }
      // The prevented touchend has no click; one stands in for it.
      clicked.dispatchEvent(
        new PointerEvent("click", {
          bubbles: true,
          cancelable: true,
          clientX: touch.clientX,
          clientY: touch.clientY,
          detail: 1,
          view: window,
        }),
      );
    },
    touchCancel() {
      tap = null;
    },
    stop() {
      document.removeEventListener("focusin", focusIn, true);
      document.removeEventListener("focusout", focusOut, true);
      document.removeEventListener("pointerdown", pointerDown, true);
      window.visualViewport?.removeEventListener("resize", viewportChange);
      window.visualViewport?.removeEventListener("scroll", viewportChange);
      clear();
      root.style.removeProperty("--drawer-keyboard-inset");
    },
  };
}
