"use client";
import { useCallback, useLayoutEffect, useRef } from "react";
import { markLetGo } from "./media";

/*
 * Phones: while a modal bottom sheet is open (a menu, the filters, a choice,
 * the login prompt), the page behind it eases back a little, as on iOS. The
 * look is in globals.css (`data-pushed`); this keeps count, so sheets opened
 * over one another push it once and it returns with the last.
 *
 * The persistent drawers (the list, a project) are part of the page and are
 * pushed with it, never pushing it themselves.
 */

let pushes = 0;
let returning = 0;

/** As long as it takes the page to come forward (`--push-return`), and a little more. */
const returnTime = 700;

function apply() {
  const root = document.documentElement;
  // A page that scrolls would be scaled about its top, out of view. Read
  // from layout: `scrollHeight` counts the body's transform, so while it
  // eases back from the last push the page would look too tall.
  const fits =
    document.body.offsetHeight <= root.clientHeight + 1 && !window.scrollY;
  const was = root.hasAttribute("data-pushed");
  const pushed = pushes > 0 && fits;
  root.toggleAttribute("data-pushed", pushed);
  // Coming forward, it keeps its clip and transitions until it is back;
  // then the body has none (see globals.css).
  if (pushed) {
    window.clearTimeout(returning);
    root.setAttribute("data-push-returning", "");
  } else if (was) {
    window.clearTimeout(returning);
    returning = window.setTimeout(
      () => root.removeAttribute("data-push-returning"),
      returnTime,
    );
  }
}

/**
 * Pushes the page back while `active`. The returned function lets it go
 * early, as a sheet starts to slide away, rather than once it is gone.
 */
export function useBackgroundPush(active: boolean) {
  const held = useRef(false);
  const release = useCallback(() => {
    if (!held.current) return;
    held.current = false;
    pushes--;
    apply();
  }, []);
  useLayoutEffect(() => {
    if (!active) return;
    held.current = true;
    pushes++;
    apply();
    return release;
  }, [active, release]);
  return release;
}

/**
 * Follows a sheet dragged down: `progress` from 0 (open) to 1 (gone), the
 * page coming forward with it. `transition` is a duration and easing, or
 * "none" to follow the finger. Only one sheet's drag moves it.
 */
export function followPush(progress: number | null, transition = "none") {
  const body = document.body;
  markLetGo(body, pushes === 1 && progress !== null && transition !== "none");
  if (pushes !== 1 || progress === null) {
    body.style.removeProperty("--push-progress");
    body.style.removeProperty("transition");
    return;
  }
  body.style.transition =
    transition === "none"
      ? "none"
      : ["scale", "translate", "clip-path"]
          .map((property) => `${property} ${transition}`)
          .join(", ");
  body.style.setProperty("--push-progress", String(progress));
}
