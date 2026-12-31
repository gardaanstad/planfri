/*
 * Phones: a panel's sheet lies over the list's and, opened from another
 * panel, over that one's. At its full height it covers them all; lowered,
 * they would show round it in the map's place, and follow it down a moment
 * late. So as it is first lowered they are put away, still covered, and the
 * map alone is what's behind it. As it closes they come back: up from where
 * its top edge was, or, no higher than it, in their place under it already.
 *
 * Put away, a sheet keeps its place, its height and its scroll, unseen
 * (`data-put-away` in globals.css) and out of reach. Done here on the sheets
 * themselves rather than by a render: it is a drag's first move that asks.
 */
import { reducedMotion } from "../lib/media";

const viewport = "[data-slot=drawer-viewport]";
const mark = "data-put-away";
const rising = "sheet-back";
/** The sheets' own slide between heights. */
const rise = { duration: 450, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };

const popupOf = (sheet: Element) => sheet.querySelector<HTMLElement>(":scope > [data-slot=drawer-popup]");
const topOf = (sheet: Element) => popupOf(sheet)?.getBoundingClientRect().top ?? Infinity;

/** The sheets under the one `popup` is, from the top down. */
function sheetsUnder(popup: HTMLElement) {
  const under: HTMLElement[] = [];
  for (let sheet = popup.closest(viewport)?.previousElementSibling; sheet; sheet = sheet.previousElementSibling)
    if (sheet instanceof HTMLElement && sheet.matches(viewport)) under.push(sheet);
  return under;
}

/** Whether any sheet under `popup` stands higher than it does, in sight over it. */
export const showsUnder = (popup: HTMLElement) =>
  sheetsUnder(popup).some((sheet) => !sheet.hasAttribute(mark) && topOf(sheet) < topOf(popup.closest(viewport)!) - 2);

/** Puts away what lies under `popup`, at once where it covers it; what is in sight fades. */
export function putAwayUnder(popup: HTMLElement) {
  const sheets = sheetsUnder(popup).filter((sheet) => !sheet.hasAttribute(mark));
  if (!sheets.length) return;
  const top = topOf(popup.closest(viewport)!);
  const inSight = reducedMotion() ? [] : sheets.filter((sheet) => topOf(sheet) < top - 2);
  for (const sheet of sheets) {
    for (const animation of sheet.getAnimations()) if (animation.id === rising) animation.cancel();
    sheet.setAttribute(mark, "");
    sheet.inert = true;
  }
  for (const sheet of inSight) sheet.animate({ opacity: [1, 0] }, { duration: 150 });
}

/**
 * Keeps the rows a list has in sight drawn as it sets off from below the
 * screen: Safari skips those it can't see, and would draw them only once the
 * list had come to rest (as `unseen` in sheet-shape.ts).
 */
function keepDrawn(sheet: HTMLElement) {
  for (const row of sheet.querySelectorAll<HTMLElement>("[data-card-id]")) {
    const { top, bottom } = row.getBoundingClientRect();
    if (top > window.innerHeight) break;
    if (bottom > 0) row.style.contentVisibility = "visible";
  }
}

/** Back in sight at once: a sheet opened again before it had gone. */
export function showAgain(popup: HTMLElement) {
  const sheet = popup.closest<HTMLElement>(viewport);
  if (!sheet?.hasAttribute(mark)) return;
  sheet.removeAttribute(mark);
  sheet.inert = false;
}

/**
 * Brings back the sheets put away under one that `popup` is on its way out
 * of, up from where it is now; none, from below the screen. Those under
 * another lowered sheet (`over`) stay away, and those going out themselves.
 */
export function bringBack(popup: HTMLElement | null | undefined, over: HTMLElement[] = []) {
  const away = new Set(over.flatMap(sheetsUnder));
  const sheets = [...document.querySelectorAll<HTMLElement>(`${viewport}[${mark}]`)].filter(
    (sheet) => !away.has(sheet) && !popupOf(sheet)?.hasAttribute("data-ending-style"),
  );
  if (!sheets.length) return;
  const level = popup ? popup.getBoundingClientRect().top : window.innerHeight;
  const still = reducedMotion();
  const from = sheets.map((sheet) => (still ? 0 : level - topOf(sheet)));
  const slides = sheets.flatMap((sheet, index) => {
    sheet.removeAttribute(mark);
    sheet.inert = false;
    if (from[index] <= 2) return [];
    keepDrawn(sheet);
    const slide = sheet.animate(
      { translate: [`0 ${from[index]}px`, "0 0"] },
      { ...rise, id: rising, fill: "backwards" },
    );
    slide.pause();
    return [slide];
  });
  if (!slides.length) return;
  // Unseen, they weren't kept drawn: off once they are, all together.
  requestAnimationFrame(() =>
    requestAnimationFrame((time) => {
      for (const slide of slides) if (slide.playState === "paused") slide.startTime = time;
    }),
  );
}
