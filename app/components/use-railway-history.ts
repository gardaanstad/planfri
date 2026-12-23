"use client";
import { useEffect, useState } from "react";
import type { TransitHistory } from "../lib/transit";

let kept: Promise<TransitHistory> | null = null;
let known: TransitHistory | null = null;
const read = () =>
  (kept ??= import("../lib/transit-network")
    .then(({ readHistory }) => readHistory())
    .then((history) => (known = history)));

/** When the railways opened, and those gone (lib/transit-history.ts): a small file, read once the page has a moment; null until then. */
export function useRailwayHistory() {
  const [history, setHistory] = useState(known);
  useEffect(() => {
    if (history) return;
    let gone = false;
    const start = () =>
      void read()
        .then((history) => !gone && setHistory(history))
        // The time rail and the list go without.
        .catch(() => (kept = null));
    const idle = typeof requestIdleCallback === "function";
    const soon = idle ? requestIdleCallback(start, { timeout: 4000 }) : window.setTimeout(start, 1500);
    return () => {
      gone = true;
      if (idle) cancelIdleCallback(soon);
      else window.clearTimeout(soon);
    };
  }, [history]);
  return history;
}
