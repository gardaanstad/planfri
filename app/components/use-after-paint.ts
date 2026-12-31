"use client";
import { startTransition, useEffect, useState, useSyncExternalStore } from "react";
import { afterPaint } from "../lib/after-paint";

const never = () => () => {};

/**
 * False as something opens, true once its first frame has been painted: for
 * what can follow a frame or two after, so what was pressed answers sooner.
 * True from the start where the server drew it, or when `now`.
 */
export function useAfterPaint(now = false) {
  const hydrating = useSyncExternalStore(never, () => false, () => true);
  const [painted, setPainted] = useState(now || hydrating);
  useEffect(() => {
    if (painted) return;
    return afterPaint(() => startTransition(() => setPainted(true)));
  }, [painted]);
  return painted;
}
