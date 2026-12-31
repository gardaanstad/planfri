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

export type ReadingMode = { reading: boolean; toggle: () => void };

/** The explorer's reading mode, for the switches in its panels and menus. */
export const ReadingContext = createContext<ReadingMode | null>(null);

export const useReading = () => use(ReadingContext);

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
