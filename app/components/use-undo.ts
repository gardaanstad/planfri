import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";

/** As far back as an editor goes. */
const most = 60;

/**
 * An editor's own steps back and on again: `remember` what's there before
 * each change, those of one kind in quick succession (a name typed, a slider
 * moved) as one, and `undo` puts the last of it back, `redo` what was undone.
 * ⌘/Ctrl+Z and ⌘/Ctrl+Shift+Z do too, wherever focus went, as long as the
 * editor (`scope`, on its frame) was the last thing used; but in a text
 * field, which has its own.
 */
export function useUndo<T>(value: T, put: (value: T) => void) {
  const steps = useRef<{ back: T[]; on: T[] }>({ back: [], on: [] });
  const last = useRef<{ kind?: string; at: number }>({ at: 0 });
  const [can, setCan] = useState({ undo: false, redo: false });
  const now = useRef(value);
  useLayoutEffect(() => {
    now.current = value;
  });
  // Whether it's what was pressed, focused or changed last.
  const used = useRef(false);
  const step = (back: T[], on: T[]) => {
    steps.current = { back, on };
    setCan({ undo: back.length > 0, redo: on.length > 0 });
  };

  const remember = (kind?: string) => {
    used.current = true;
    const at = performance.now();
    const same = kind !== undefined && last.current.kind === kind && at - last.current.at < 1200;
    last.current = { kind, at };
    if (!same) step([...steps.current.back.slice(1 - most), now.current], []);
  };
  /** What comes of itself, not by hand (a street read), was there in every step. */
  const amend = (change: (value: T) => T) => {
    steps.current = { back: steps.current.back.map(change), on: steps.current.on.map(change) };
  };
  const go = (way: "back" | "on") => {
    const { back, on } = steps.current;
    const from = way === "back" ? back : on;
    if (!from.length) return;
    // Nothing may be what there was.
    const to = from[from.length - 1];
    last.current = { at: 0 };
    if (way === "back") step(back.slice(0, -1), [...on, now.current]);
    else step([...back, now.current], on.slice(0, -1));
    now.current = to;
    put(to);
  };
  const undo = () => go("back");
  const redo = () => go("on");

  const id = useId();
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!used.current || !(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== "z") return;
    if ((event.target as Element).closest?.("textarea, input:not([type=range])")) return;
    // Before the map's drawing takes it, with focus left there.
    event.preventDefault();
    event.stopPropagation();
    if (event.shiftKey) redo();
    else undo();
  });
  useEffect(() => {
    const onUse = ({ target }: Event) => {
      used.current = (target as Element).closest?.("[data-undoes]")?.getAttribute("data-undoes") === id;
    };
    const key = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("pointerdown", onUse, true);
    window.addEventListener("focusin", onUse, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", onUse, true);
      window.removeEventListener("focusin", onUse, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [id]);

  return { remember, amend, undo, redo, canUndo: can.undo, canRedo: can.redo, scope: { "data-undoes": id } };
}
