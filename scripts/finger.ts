/**
 * A finger on a page, and what the page looks like on each frame it draws, in
 * Chromium and WebKit alike: for trying out what moves on a phone. Open the
 * page as a phone, with its motion on (browse.ts):
 *
 *   const b = await browse({ phone: true, motion: true, webkit: true });
 *   const page = await b.open("/");
 *   const finger = await fingerOn(page);
 *   const tops = await eachFrame(
 *     page,
 *     (selector) => document.querySelector(selector)?.getBoundingClientRect().top,
 *     "[data-explorer-drawer]",
 *     () => finger.drag({ x: 120, y: 370 }, { x: 120, y: 80 }),
 *   );
 *
 * Its moves aren't waited for, as a real finger doesn't wait for the page: a
 * page held up gets several as one. A drag's first move only sets where it
 * starts from (iOS sends it some 10 px late; Chromium swallows some 15).
 */
import type { Page } from "@playwright/test";

export type Point = { x: number; y: number };
export type Finger = {
  down(at: Point): Promise<void>;
  move(to: Point): Promise<void>;
  up(): Promise<void>;
  /** From one point to another in `ms`, held there `hold` ms, then let go unless `keep`. */
  drag(from: Point, to: Point, options?: { ms?: number; hold?: number; keep?: boolean }): Promise<void>;
};

export async function fingerOn(page: Page): Promise<Finger> {
  const send = page.context().browser()?.browserType().name() === "webkit" ? synthetic(page) : await chromiums(page);
  const finger: Finger = {
    down: (at) => send("touchstart", at),
    move: (to) => send("touchmove", to),
    up: () => send("touchend", null),
    async drag(from, to, { ms = 260, hold = 0, keep = false } = {}) {
      await finger.down(from);
      const began = performance.now();
      for (;;) {
        await Bun.sleep(14);
        const share = Math.min(1, (performance.now() - began) / ms);
        await finger.move({ x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share });
        if (share === 1) break;
      }
      if (hold) await Bun.sleep(hold);
      if (!keep) await finger.up();
    },
  };
  return finger;
}

type Send = (type: "touchstart" | "touchmove" | "touchend", at: Point | null) => Promise<void>;

/** Real touches, which the browser scrolls and taps by too. */
async function chromiums(page: Page): Promise<Send> {
  const session = await page.context().newCDPSession(page);
  const names = { touchstart: "touchStart", touchmove: "touchMove", touchend: "touchEnd" } as const;
  return async (type, at) => {
    void session.send("Input.dispatchTouchEvent", { type: names[type], touchPoints: at ? [at] : [] }).catch(() => {});
  };
}

/** Events alone: Playwright's WebKit takes no touches but taps, so nothing scrolls by these. */
function synthetic(page: Page): Send {
  let last: Point = { x: 0, y: 0 };
  return async (type, at) => {
    last = at ?? last;
    await page.evaluate(
      ([type, x, y]) => {
        const held = window as unknown as { fingerOn?: Element | null };
        held.fingerOn ??= document.elementFromPoint(x, y);
        const target = held.fingerOn;
        if (!target) return;
        const touch = { identifier: 1, target, clientX: x, clientY: y };
        const touches = type === "touchend" ? [] : [touch];
        const event = new Event(type, { bubbles: true, cancelable: true, composed: true });
        target.dispatchEvent(Object.assign(event, { touches, targetTouches: touches, changedTouches: [touch] }));
        if (type === "touchend") held.fingerOn = null;
      },
      [type, last.x, last.y] as const,
    );
  };
}

/** What `look` says of the page on each frame it draws while `run` runs. `look` runs in the page: it sees only its argument. */
export async function eachFrame<Arg, Seen>(page: Page, look: (arg: Arg) => Seen, arg: Arg, run: () => Promise<void>): Promise<Seen[]> {
  await page.evaluate(`(() => {
    const look = ${look};
    const frames = { seen: [], on: true };
    window.framesSeen = frames;
    const tick = () => {
      if (!frames.on) return;
      frames.seen.push(look(${JSON.stringify(arg)}));
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })()`);
  await run();
  return (await page.evaluate("(() => { framesSeen.on = false; return framesSeen.seen; })()")) as Seen[];
}
