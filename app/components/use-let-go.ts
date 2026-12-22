import { useEffect, useEffectEvent } from "react";

/** What's held or picked now, the last of it last. */
const held: (() => void)[] = [];

/** Escape lets go of the last thing picked or held, before a panel or the map takes it to close. */
function onKey(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
  // An open menu or dialog closes first.
  if (document.querySelector('dialog[open], [data-slot="choice-trigger"][aria-expanded="true"]')) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  held.at(-1)?.();
}

/** While `on`, Escape does `letGo`: of what's in hand, then a point, then the road it's on, each picked later than the next. */
export function useLetGo(on: boolean, letGo: () => void) {
  const go = useEffectEvent(letGo);
  useEffect(() => {
    if (!on) return;
    const one = () => go();
    if (!held.length) window.addEventListener("keydown", onKey, true);
    held.push(one);
    return () => {
      held.splice(held.indexOf(one), 1);
      if (!held.length) window.removeEventListener("keydown", onKey, true);
    };
  }, [on]);
}
