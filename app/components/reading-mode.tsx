"use client";
import { createContext, use } from "react";
import { BookOpen } from "lucide-react";
import type { SheetAction } from "./action-sheet";

/*
 * Lesemodus: the explorer's panels and list across the whole window, their
 * content in a column down its middle, the map put away; a quicker, lighter
 * way through entries and projects than beside the map. The same addresses,
 * the same panels and history: a switch, not other pages. Chosen, it holds
 * in this browser (a cookie, so the server renders it so, and doesn't load
 * the map); everyone else gets the map, as anyone does by default.
 */

export const readingCookie = "planfri-les";

/** Whether a page's cookies ask for reading mode. */
export const readingAsked = (cookie: string | undefined) => cookie === "1";

/** Keeps the choice for a year, or forgets it. */
export function storeReading(on: boolean) {
  document.cookie = on
    ? `${readingCookie}=1; path=/; max-age=31536000; samesite=lax`
    : `${readingCookie}=; path=/; max-age=0; samesite=lax`;
}

/** Whether this browser asked for reading mode, before anything renders. */
export const readingStored = () =>
  typeof document !== "undefined" &&
  document.cookie.split("; ").includes(`${readingCookie}=1`);

/**
 * Whether the page's HTML is drawn in reading mode: as the browser asked
 * when it was made, not always now (one gone back to, from its cache).
 */
export const readingDrawn = () =>
  typeof document !== "undefined" && !!document.querySelector("[data-explorer-root][data-reading]");

export type ReadingMode = { reading: boolean; toggle: () => void };

/** The explorer's reading mode, for the switches in its panels and menus. */
export const ReadingContext = createContext<ReadingMode | null>(null);

export const useReading = () => use(ReadingContext);

/** What scrolls of the page on top: the search's results, a panel's content, or the list. */
function pageScroller() {
  const results = document.querySelector<HTMLElement>("[data-reading-results]");
  if (results) return results;
  return [...document.querySelectorAll<HTMLElement>("[data-drawer-scroll]")]
    .filter((scroller) => !scroller.closest("[inert]") && scroller.clientHeight > 0)
    .at(-1);
}

/** Scrolls what it's in by itself. */
const ownScroll = "[data-drawer-scroll], [data-reading-results], textarea";
/** Has a use of its own for the keys that scroll. */
const ownKeys =
  "input, textarea, select, [contenteditable=true], [role=slider], [role=tablist], [role=radiogroup], [role=listbox], [role=separator]";

/**
 * How far a key scrolls a page, in a scroller `room` px tall; null for one
 * that doesn't. As the browser's own: 40px a line, most of it a page.
 */
export function keyScroll({ key, shiftKey }: Pick<KeyboardEvent, "key" | "shiftKey">, room: number) {
  const page = Math.max(room * 0.875, room - 80);
  switch (key) {
    case "ArrowDown":
      return 40;
    case "ArrowUp":
      return -40;
    case "PageDown":
      return page;
    case "PageUp":
      return -page;
    case " ":
      return shiftKey ? -page : page;
    case "End":
      return Infinity;
    case "Home":
      return -Infinity;
    default:
      return null;
  }
}

/**
 * Lesemodus is a page, and the keys that scroll one scroll it wherever
 * focus is: on nothing, as the page opens, or on a heading in a header,
 * which stands beside the scroller, the browser's own scroll nothing.
 */
export function scrollPageByKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  const target = event.target instanceof Element ? event.target : document.body;
  if (target.closest(ownScroll) || target.closest(ownKeys)) return;
  // Space presses these.
  if (event.key === " " && target.closest("button, summary, [role=button]")) return;
  const scroller = pageScroller();
  if (!scroller) return;
  // What its floating header covers isn't read there.
  const covered = Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0;
  const by = keyScroll(event, scroller.clientHeight - covered);
  if (by === null) return;
  event.preventDefault();
  const end = scroller.scrollHeight;
  scroller.scrollTo({ top: Number.isFinite(by) ? scroller.scrollTop + by : by > 0 ? end : 0, behavior: "instant" });
}

/** A wheel turned over a bar or a header of the page, which lie beside its scroller, scrolls it too. */
export function scrollPageByWheel(event: Pick<WheelEvent, "target" | "ctrlKey" | "deltaY" | "deltaMode">) {
  if (event.ctrlKey || !event.deltaY || !(event.target instanceof Element) || event.target.closest(ownScroll)) return;
  const scroller = pageScroller();
  // In lines, or pages, where the browser counts so.
  const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? (scroller?.clientHeight ?? 0) : 1;
  scroller?.scrollBy({ top: event.deltaY * unit, behavior: "instant" });
}

/** A switch's name: what pressing it does. */
export const readingLabel = (reading: boolean) => (reading ? "Vis kartet" : "Lesemodus");

/**
 * Phones: Lesemodus's switch in a settings sheet, below Mørk modus: the
 * list and panels at full height, the map put away.
 */
export function readingRows(mode: ReadingMode | null): SheetAction[] {
  if (!mode) return [];
  return [
    {
      id: "reading",
      label: "Lesemodus",
      icon: <BookOpen size={20} />,
      checked: mode.reading,
      onSelect: mode.toggle,
      keepsOpen: true,
    },
  ];
}
