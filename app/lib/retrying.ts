/** How long until each new try, the last again and again. */
const waits = [2_000, 5_000, 15_000, 60_000];

/**
 * Reads what a page can't do without for the rest of the visit: tried again
 * after a failure, waiting longer each time, until it comes or `signal`
 * ends it (then it never settles).
 */
export async function retrying<T>(read: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      const value = await read();
      if (!signal.aborted) return value;
    } catch {
      // Below: again in a while.
    }
    await new Promise<void>((resolve) => {
      if (signal.aborted) return;
      const timer = setTimeout(resolve, waits[Math.min(tries, waits.length - 1)]);
      signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    });
  }
}
