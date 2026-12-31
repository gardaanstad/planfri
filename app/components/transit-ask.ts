/** Asks the transit network's own worker (transit-worker.ts), which is there while there's something to ask it, and a little after. */
import type { FromTransit, ToTransit, TransitAnswer, TransitAsk } from "./transit-worker";

type Waiting = { done: (answer: never) => void; failed: (error: Error) => void };
let worker: Worker | null = null;
const waiting = new Map<number, Waiting>();
let asked = 0;
let leaving: ReturnType<typeof setTimeout> | undefined;
/** How long it's kept with nothing to do, in milliseconds: the projects' tracks are asked for soon after the network. */
const lingers = 10_000;

function drop(error?: Error) {
  clearTimeout(leaving);
  worker?.terminate();
  worker = null;
  for (const { failed } of waiting.values()) failed(error ?? new Error("The transit worker's gone"));
  waiting.clear();
}

function start() {
  const made = new Worker(new URL("./transit-worker.ts", import.meta.url), { type: "module" });
  made.onmessage = ({ data: { id, answer, error } }: MessageEvent<FromTransit>) => {
    const ask = waiting.get(id);
    waiting.delete(id);
    if (error === undefined) ask?.done(answer as never);
    else ask?.failed(new Error(error));
    if (!waiting.size) leaving = setTimeout(drop, lingers);
  };
  // Its code gone (a deploy since the page was loaded), or failing.
  made.onerror = (event) => drop(new Error(event.message || "The transit worker failed"));
  return made;
}

export function askTransit<K extends keyof TransitAsk>(ask: K, of: TransitAsk[K]): Promise<TransitAnswer[K]> {
  return new Promise((done, failed) => {
    clearTimeout(leaving);
    worker ??= start();
    const id = ++asked;
    waiting.set(id, { done, failed });
    worker.postMessage({ id, ask, of } as ToTransit);
  });
}

/** An answer kept for the visit, or asked for again if it failed. */
export const askedOnce = <T>(ask: () => Promise<T>) => {
  let kept: Promise<T> | null = null;
  return () =>
    (kept ??= ask().catch((error) => {
      kept = null;
      throw error;
    }));
};
