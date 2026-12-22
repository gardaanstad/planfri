"use client";

/**
 * The filters' sheet and popover (filter-sheet.tsx), loaded apart: neither
 * shows as the page opens. A phone's sheet loads as it opens (or ahead
 * while the page is idle); the desktop popover as the pointer comes over
 * its button or focus reaches it, and a press that comes before its code
 * opens it once that is in.
 */
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { lazyPart } from "./lazy-part";

export const filterPart = lazyPart(() => import("./filter-sheet"));
export const FilterSheet = filterPart.component((filters) => filters.default);
// Only ever among the filters, drawn once their code is in.
export const FilterGroup = filterPart.component((filters) => filters.FilterGroup);
export const CategoryFilter = filterPart.component((filters) => filters.CategoryFilter);
export const StatusFilter = filterPart.component((filters) => filters.StatusFilter);
const Popover = filterPart.component((filters) => filters.FilterPopover);

export function FilterPopover(props: ComponentProps<Popover>) {
  const { anchor } = props;
  const [armed, setArmed] = useState(() => !!filterPart.loaded);
  // Answering its button's presses itself.
  const [ready, setReady] = useState(false);
  // A press before then, to pass on once it is.
  const pressed = useRef(false);
  useEffect(() => {
    const button = anchor.current;
    if (ready || !button) return;
    const arm = () => {
      setArmed(true);
      void filterPart.load().catch(() => {});
    };
    const press = (event: MouseEvent) => {
      event.preventDefault();
      arm();
      pressed.current = true;
    };
    const intents = ["pointerenter", "pointerdown", "focus"] as const;
    for (const type of intents) button.addEventListener(type, arm);
    button.addEventListener("click", press);
    return () => {
      for (const type of intents) button.removeEventListener(type, arm);
      button.removeEventListener("click", press);
    };
  }, [anchor, ready]);
  const mounted = () => {
    setReady(true);
    if (!pressed.current) return;
    pressed.current = false;
    // After this press's listener has gone.
    requestAnimationFrame(() => anchor.current?.click());
  };
  if (!armed) return null;
  return <Popover {...props} onMounted={mounted} />;
}

type Popover = typeof import("./filter-sheet").FilterPopover;
