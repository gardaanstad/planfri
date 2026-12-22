"use client";
import { followPush } from "../lib/background-push";
import { sheetMotion } from "../lib/media";
import { fingerSpeed, springTiming } from "../lib/sheet-spring";

import { useEffect, useEffectEvent, type RefObject } from "react";

/*
 * The drawers' swipe rules (drawer-swipe.ts), for the modal sheets that
 * aren't drawers, so they close the same way:
 */
/** Movement before a press becomes a drag, rather than a tap. */
const startDistance = 10;
/** Dragged past half its height, a sheet closes on release… */
const closeFraction = 0.5;
/** …or flung down at this speed, in pixels per millisecond. */
const closeVelocity = 0.5;
/** Velocity over the whole drag counts at least this long. */
const minVelocityMs = 50;
/** Let go to close, it leaves at the finger's speed, in no more than this and no less. */
const maxLeaveMs = 300;
const minLeaveMs = 90;
/** Springing back takes as long as a drawer let go does. */
const settleMs = 340;

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** How a sheet `remaining` px from gone leaves, let go at `velocity`: on at that speed, easing out. */
function leaveTiming(remaining: number, velocity: number) {
  const duration = Math.round(clamp((remaining / Math.max(velocity, 0.01)) * 1.3, minLeaveMs, maxLeaveMs));
  const start = clamp((velocity * duration) / Math.max(remaining, 1), 0, 3);
  return { duration, easing: `cubic-bezier(0.3,${+(0.3 * start).toFixed(3)},0.7,0.95)` };
}

/**
 * Drags a bottom sheet down by touch, from anywhere on it. Inside its list a
 * drag waits until the list is at its top, so one gesture can scroll back up
 * and carry on into closing it. Never moves it up; sideways moves and taps
 * pass through. Caught as it springs back, it stops under the finger.
 *
 * Its scrim (`backdrop`: a `<dialog>`'s own, or a full-screen element's
 * `::before`) follows the finger by `--sheet-progress` (0 to 1). Let go, the
 * sheet, its scrim and the page behind it (`followPush`) each ease by their
 * own transform or opacity, which the compositor runs.
 */
export function useSwipeDismiss({
  enabled,
  sheet,
  scroller,
  backdrop,
  onDismiss,
}: {
  enabled: boolean;
  sheet: RefObject<HTMLElement | null>;
  scroller: RefObject<HTMLElement | null>;
  backdrop?: RefObject<HTMLElement | null>;
  onDismiss: () => void;
}) {
  const dismiss = useEffectEvent(onDismiss);
  useEffect(() => {
    const panel = sheet.current;
    if (!enabled || !panel) return;
    const scrim = backdrop?.current;
    let start: { x: number; y: number } | null = null;
    let axis: "x" | "y" | null = null;
    // The finger's last place, and when it was there.
    let lastY = 0;
    let lastTime = 0;
    // Where the finger would be with the sheet at rest, since it follows it,
    // and how far down the sheet was then (caught as it sprang back).
    let origin: { y: number; t: number; from: number } | null = null;
    let offset = 0;
    // Its height, read as a drag sets off: asked on each move, it laid the
    // page out on each.
    let height = 0;
    const speed = fingerSpeed();
    let leaving = false;
    let settling = 0;
    let fade: Animation | undefined;

    const progress = (value: number) => clamp(value / (height || 1), 0, 1);
    /** Under the finger, or, let go, on its way to `value`. */
    const place = (value: number, timing?: { duration: number; easing: string }) => {
      const from = offset;
      offset = value;
      const transition = timing && `${timing.duration}ms ${timing.easing}`;
      panel.style.transition = transition ? `translate ${transition}` : "none";
      panel.style.translate = value || timing ? `0 ${value}px` : "";
      // The page behind comes forward as the sheet goes.
      followPush(progress(value), transition);
      if (!scrim) return;
      fade?.cancel();
      fade = undefined;
      scrim.style.setProperty("--sheet-progress", String(progress(value)));
      if (timing)
        fade = scrim.animate([{ opacity: 1 - progress(from) }, { opacity: 1 - progress(value) }], {
          ...timing,
          pseudoElement: scrim instanceof HTMLDialogElement ? "::backdrop" : "::before",
        });
    };
    const reset = () => {
      window.clearTimeout(settling);
      settling = 0;
      fade?.cancel();
      fade = undefined;
      panel.style.removeProperty("translate");
      panel.style.removeProperty("transition");
      scrim?.style.removeProperty("--sheet-progress");
      followPush(null);
    };
    const springBack = (velocity: number) => {
      const timing = sheetMotion() && offset > 0 ? springTiming(offset, Math.max(0, -velocity), settleMs) : undefined;
      place(0, timing);
      window.clearTimeout(settling);
      settling = window.setTimeout(reset, (timing?.duration ?? 0) + 50);
    };

    const onStart = (event: TouchEvent) => {
      if (leaving || event.touches.length !== 1) {
        start = null;
        return;
      }
      const touch = event.touches[0];
      start = { x: touch.clientX, y: touch.clientY };
      axis = null;
      lastY = touch.clientY;
      lastTime = event.timeStamp;
      speed.start(touch.clientY, event.timeStamp);
      origin = null;
      if (!settling) return;
      // Springing back: held where it is drawn now, and dragged from there.
      window.clearTimeout(settling);
      settling = 0;
      const drawn = Number.parseFloat(getComputedStyle(panel).translate.split(" ")[1]) || 0;
      if (drawn < 1) return reset();
      axis = "y";
      origin = { y: touch.clientY - drawn, t: event.timeStamp, from: drawn };
      place(drawn);
    };

    const onMove = (event: TouchEvent) => {
      if (!start || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const y = touch.clientY;
      const step = y - lastY;
      const since = lastTime;
      lastY = y;
      lastTime = event.timeStamp;
      speed.move(y, event.timeStamp);
      if (!axis) {
        const dx = Math.abs(touch.clientX - start.x);
        const dy = Math.abs(y - start.y);
        if (Math.max(dx, dy) < startDistance) return;
        axis = dx > dy ? "x" : "y";
      }
      if (axis === "x") return;
      const list = scroller.current;
      // A handle (`data-swipe-handle`, with `touch-action: none`) inside the
      // list drags the sheet wherever the list is scrolled to.
      const target = event.target as Element;
      const inList =
        !!list && list.contains(target) && !target.closest("[data-swipe-handle]");
      if (!origin) {
        // Only down, and only once the list under the finger is at its top.
        const atTop = !inList || list.scrollTop <= 0;
        if (step <= 0 || !atTop) return;
        origin = { y: y - step, t: since, from: 0 };
        height = panel.offsetHeight;
      }
      const next = Math.max(0, y - origin.y);
      if (event.cancelable) event.preventDefault();
      if (next !== offset) place(next);
      // Back at the top and still going up: the list scrolls again.
      if (next === 0 && step < 0) origin = null;
    };

    const onEnd = (event: TouchEvent) => {
      if (!start) return;
      const began = origin;
      start = null;
      origin = null;
      // It stopped the sheet, as on a native one, and pressed nothing in it.
      if (began?.from && Math.abs(offset - began.from) < startDistance && event.cancelable) event.preventDefault();
      if (offset <= 0) return;
      const velocity = speed.at(event.timeStamp);
      if (!began) return springBack(velocity);
      const overall = (offset - began.from) / Math.max(event.timeStamp - began.t, minVelocityMs);
      // Flung, or let go more than half gone, but not on its way back up.
      const closes =
        velocity >= closeVelocity ||
        (overall >= closeVelocity && velocity >= 0) ||
        (offset > Math.max(height * closeFraction, startDistance) && velocity > -closeVelocity);
      if (!closes) return springBack(velocity);
      leaving = true;
      const finish = () => {
        leaving = false;
        offset = 0;
        dismiss();
        // The sheet is gone by the next frame; it opens again from rest.
        requestAnimationFrame(reset);
      };
      if (!sheetMotion()) return finish();
      const timing = leaveTiming(Math.max(0, height - offset), Math.max(velocity, overall * 0.5));
      place(height, timing);
      window.setTimeout(finish, timing.duration);
    };

    panel.addEventListener("touchstart", onStart, { passive: true });
    panel.addEventListener("touchmove", onMove, { passive: false });
    panel.addEventListener("touchend", onEnd);
    panel.addEventListener("touchcancel", onEnd);
    return () => {
      panel.removeEventListener("touchstart", onStart);
      panel.removeEventListener("touchmove", onMove);
      panel.removeEventListener("touchend", onEnd);
      panel.removeEventListener("touchcancel", onEnd);
      reset();
    };
  }, [enabled, sheet, scroller, backdrop]);
}
