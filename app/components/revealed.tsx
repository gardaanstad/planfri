"use client";
import { startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { firstRows } from "../lib/project-order";

/** How far below what shows the rows left may come, in pixels, before more are drawn. */
const nearing = 900;
/** Rows drawn past that at a time, so a scroll on finds them there. */
const spareRows = 4;

/**
 * The rows of a long list drawn so far: the first screenful or two, and more
 * as they're scrolled towards. The room the others will take is held by
 * `rest`, which goes right after them, so the scrollbar and a place scrolled
 * to are as with all of them there.
 *
 * Drawn whole, the list of every project was nine tenths of what the page did
 * after it hydrated, and three quarters of its elements, for rows most
 * visitors never scroll to. Crawlers that don't run the page find every
 * project in the sitemap.
 *
 * `rowHeight` is about what a row takes; once some are drawn, theirs is.
 * `total`: how many there will be, where the page opened with the first of
 * them (lib/server/first-projects.ts); room is held for those too.
 */
export function useRevealed<T>(rows: T[], rowHeight: number, total = rows.length): { shown: T[]; rest: ReactNode } {
  const [{ count, each }, setDrawn] = useState({ count: firstRows, each: rowHeight });
  const rest = useRef<HTMLDivElement>(null);
  /** What's scrolled to its very end as rows are asked for: their own heights move the end, and it follows. */
  const atEnd = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const scroller = atEnd.current;
    atEnd.current = null;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }, [count]);
  const left = Math.max(0, rows.length - count);
  const room = Math.max(0, total - Math.min(count, rows.length));
  // Watched afresh after each step, as an observer tells of what it watches
  // when it starts to: rows are added until there are enough.
  useEffect(() => {
    const element = rest.current;
    if (!element || !left) return;
    const scroller = element.closest("[data-drawer-scroll]");
    const observer = new IntersectionObserver(
      ([{ isIntersecting, boundingClientRect, rootBounds }]) => {
        if (!isIntersecting || !rootBounds) return;
        if (scroller && scroller.scrollTop > 0 && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 2) atEnd.current = scroller;
        const drawn = element.previousElementSibling?.getBoundingClientRect().height ?? 0;
        const each = drawn / count || rowHeight;
        const more = Math.ceil((rootBounds.bottom - boundingClientRect.top) / each) + spareRows;
        startTransition(() => setDrawn({ count: count + more, each }));
      },
      { root: scroller, rootMargin: `0px 0px ${nearing}px` },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [count, left, rowHeight]);
  // The browser's own search finds what's drawn: all of it, then.
  useEffect(() => {
    if (!room) return;
    const find = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f")
        flushSync(() => setDrawn((drawn) => ({ ...drawn, count: Infinity })));
    };
    window.addEventListener("keydown", find);
    return () => window.removeEventListener("keydown", find);
  }, [room]);
  const shown = useMemo(() => (count < rows.length ? rows.slice(0, count) : rows), [rows, count]);
  return {
    shown,
    rest: room > 0 && (
      // No anchor for the scroll: rows added over it would take what shows along.
      <div ref={rest} className="shrink-0 [overflow-anchor:none]" style={{ height: Math.round(room * each) }} aria-hidden="true" data-list-rest="" />
    ),
  };
}
