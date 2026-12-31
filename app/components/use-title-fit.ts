import { type RefObject, useLayoutEffect } from "react";
import { floatingGap } from "./drawer-follow";

/**
 * Fits a title that runs past its line or its clamp: `data-long` sets it a
 * size down, with a line more, which holds the longest there are; past that
 * too, it is `data-clamped`, its whole name on hover (`text`). Its room below
 * (`clampRoom`'s, for a g's or a j's tail) would show the top of the line
 * after the clamp, an Å's ring, so it gives that room up.
 *
 * In a phone's sheet it is fitted to the room it has in the card, at full
 * height too, where there's a little more: it keeps its size as the sheet
 * goes between them. `twin` is another drawing of it, which takes its size.
 */
export function useTitleFit(
  title: RefObject<HTMLElement | null>,
  text: string | null,
  twin?: RefObject<HTMLElement | null>,
) {
  useLayoutEffect(() => {
    const element = title.current;
    if (!element || text === null) return;
    const say = (name: string, value: string | null) => {
      for (const each of [element, twin?.current])
        if (value === null) each?.removeAttribute(name);
        else each?.setAttribute(name, value);
    };
    const drawn = document.createRange();
    const cut = () => {
      // Lines past its clamp: tight leading alone lets a tail out by a few pixels.
      if (getComputedStyle(element).whiteSpace !== "nowrap") return element.scrollHeight > element.clientHeight + 8;
      // To the fraction: one half a pixel too wide is cut, by scrollWidth it fits.
      drawn.selectNodeContents(element);
      return drawn.getBoundingClientRect().width > element.getBoundingClientRect().width + 0.05;
    };
    const measure = () => {
      const sheet = element.closest<HTMLElement>("[data-slot=drawer-viewport][data-floating]");
      const full = sheet && sheet.offsetWidth === document.documentElement.clientWidth;
      if (full) element.style.setProperty("margin-right", `${2 * floatingGap}px`);
      say("data-clamped", null);
      say("data-long", null);
      say("data-tooltip", null);
      if (cut()) {
        say("data-long", "");
        if (cut()) {
          say("data-clamped", "");
          say("data-tooltip", text);
        }
      }
      element.style.removeProperty("margin-right");
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [title, twin, text]);
}
