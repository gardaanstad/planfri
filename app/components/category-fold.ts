import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { reducedMotion } from "../lib/media";

/** As long and as soft as the popover's cards ease (category-filter.tsx). */
const timing = { duration: 250, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };
const motion = "category-fold";

/** Where a group is drawn, and how much of its chips shows. */
type Drawn = { top: number; shown: number; opacity: number };
type Snapshot = { at: number; sheet: number; groups: Map<HTMLElement, Drawn> };

/** A press's look is played from at once or not at all. */
const fresh = 500;

/** A group's own: its row, then the box easing its chips in, which clips them. */
const parts = (group: HTMLElement) => {
  const box = group.children[1] as HTMLElement;
  const clip = box.firstElementChild as HTMLElement;
  return { box, clip, chips: clip.firstElementChild as HTMLElement };
};

function look(root: HTMLElement, sheet: HTMLElement): Snapshot {
  const groups = new Map<HTMLElement, Drawn>();
  for (const group of root.querySelectorAll<HTMLElement>("[data-category-group]")) {
    const { clip } = parts(group);
    const style = getComputedStyle(clip);
    const lifted = style.transform === "none" ? 0 : new DOMMatrixReadOnly(style.transform).m42;
    groups.set(group, {
      top: group.getBoundingClientRect().top,
      shown: Math.max(0, clip.offsetHeight + lifted),
      opacity: Number(style.opacity),
    });
  }
  return { at: performance.now(), sheet: sheet.getBoundingClientRect().top, groups };
}

/**
 * A phone's filter sheet as a category opens into its card or closes, by
 * transforms and opacity alone, which the compositor plays: it stands on the
 * screen's bottom, so easing the card's height laid out and painted all of
 * it on every frame, beside the map, and stuttered on phones.
 *
 * Everything is laid out where it ends at once, then drawn from where it
 * was: the sheet slides from its old top, each group follows the change in
 * its own place, and a card's chips, and its outline, are uncovered from the
 * top by a box moving one way and what is in it the other.
 *
 * `opened` says which are open; a change of it plays from what a press in the
 * sheet last found (whatever it pressed: a category, or "Nullstill").
 */
export function useCategoryFold(root: RefObject<HTMLElement | null>, opened: string, enabled: boolean) {
  const before = useRef<Snapshot | null>(null);
  const settle = useRef<() => void>(() => {});
  useEffect(() => {
    const list = root.current;
    const sheet = list?.closest<HTMLElement>("[data-fold-sheet]");
    const holder = sheet?.parentElement;
    if (!enabled || !list || !sheet || !holder) return;
    // On the way down, so before the press changes anything.
    const press = () => {
      before.current = reducedMotion() ? null : look(list, sheet);
    };
    holder.addEventListener("click", press, { capture: true });
    return () => holder.removeEventListener("click", press, { capture: true });
  }, [root, enabled]);
  useEffect(() => () => settle.current(), []);

  useLayoutEffect(() => {
    const from = before.current;
    before.current = null;
    const list = root.current;
    const sheet = list?.closest<HTMLElement>("[data-fold-sheet]");
    // Whatever still plays ends as it stands: it goes on from there, or, not
    // asked for by a press, is there at once.
    settle.current();
    if (!from || !list || !sheet || performance.now() - from.at > fresh) return;

    const moves: Animation[] = [];
    const undo: (() => void)[] = [];
    const set = (element: HTMLElement, styles: Record<string, string>) => {
      for (const [name, value] of Object.entries(styles)) element.style.setProperty(name, value);
      undo.push(() => Object.keys(styles).forEach((name) => element.style.removeProperty(name)));
    };
    const move = (element: Element, start: number, end: number, opacity?: [number, number]) => {
      if (Math.abs(start - end) < 0.5 && !opacity) return;
      moves.push(
        element.animate(
          [
            { transform: `translateY(${start}px)`, ...(opacity && { opacity: opacity[0] }) },
            { transform: `translateY(${end}px)`, ...(opacity && { opacity: opacity[1] }) },
          ],
          // One closing stays closed till it is let go of, below.
          { ...timing, id: motion, fill: "forwards" },
        ),
      );
    };

    // Read as it is laid out now, before anything is written.
    const now = look(list, sheet);
    const shift = from.sheet - now.sheet;
    const cards = [...now.groups].flatMap(([group, { top, shown: height }]) => {
      const was = from.groups.get(group);
      if (!was) return [];
      const { paddingLeft, borderTopWidth, borderRadius } = getComputedStyle(group);
      const row = group.children[0].getBoundingClientRect();
      return [
        {
          group,
          was,
          open: group.dataset.open === "true",
          height,
          offset: was.top - top - shift,
          tall: group.offsetHeight,
          under: row.bottom - top - Number.parseFloat(borderTopWidth),
          paddingLeft,
          borderRadius,
        },
      ];
    });
    // Rows under a card that closes are drawn past the sheet's edge, over the
    // surface under it, till they're back in it: so long as nothing scrolls.
    const cuts = [...sheet.querySelectorAll<HTMLElement>("[data-fold-cut]")];
    const scrolls = cuts.some((cut) => cut.scrollHeight > cut.clientHeight + 1 && getComputedStyle(cut).overflowY === "auto");
    if (shift < 0 && !scrolls) for (const cut of cuts) set(cut, { overflow: "visible" });

    move(sheet, shift, 0);
    for (const { group, was, open, height, offset, tall, under, paddingLeft, borderRadius } of cards) {
      move(group, offset, 0);
      const full = open ? height : was.shown;
      const end = open ? height : 0;
      if (Math.abs(was.shown - end) < 0.5) continue;
      const { box, clip, chips } = parts(group);
      set(group, { position: "relative", "border-color": "transparent" });
      if (!open) {
        // Closing, its chips are laid out as they were, over the rows.
        set(box, {
          position: "absolute",
          "inset-inline": paddingLeft,
          top: `${under}px`,
          "grid-template-rows": "1fr",
          visibility: "visible",
          opacity: "1",
        });
        set(clip, { height: `${full}px` });
      }
      const opacity: [number, number] = [open ? (was.shown ? was.opacity : 0) : was.opacity, open ? 1 : 0];
      move(clip, was.shown - full, end - full, opacity);
      move(chips, full - was.shown, full - end);
      // Its outline, uncovered with them; its own waits.
      const cover = document.createElement("div");
      cover.setAttribute("aria-hidden", "true");
      cover.style.cssText = `position:absolute;inset:-1px -1px auto;height:${open ? tall : tall + full}px;overflow:hidden;pointer-events:none`;
      const line = document.createElement("div");
      line.style.cssText = `position:absolute;inset:0;border:1px solid var(--color-border);border-radius:${borderRadius}`;
      cover.append(line);
      group.append(cover);
      undo.push(() => cover.remove());
      move(cover, was.shown - full, end - full, opacity);
      move(line, full - was.shown, full - end);
    }

    const done = () => {
      if (settle.current !== done) return;
      settle.current = () => {};
      for (const animation of moves) animation.cancel();
      undo.reverse().forEach((run) => run());
    };
    settle.current = done;
    void Promise.allSettled(moves.map((animation) => animation.finished)).then(done);
  }, [root, opened]);
}
