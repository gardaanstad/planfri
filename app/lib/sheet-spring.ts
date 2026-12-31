/*
 * How a phone's sheet answers the finger as it is let go: the speed it had,
 * whether it goes away, and the way it leaves or settles from there. The
 * drawers (drawer-swipe.ts) and the modal sheets (use-swipe-dismiss.ts)
 * share it all.
 */

/**
 * A finger's speed as it lets go is read over its last moments, each for
 * less the longer ago it was (by half in some 17 ms). Between its last two
 * moves alone, which a busy page runs together or a lift drags out, a flick
 * could count as none; over all of them alike, a finger slowing down was let
 * go faster than it went, and the sheet lurched off, and one speeding up
 * braked.
 */
const speedWindow = 90;
const speedFades = 25;
/** Moves come this often: longer since the last, it has stood still since, and past `heldStill` has no speed. */
const moveEvery = 16;
const heldStill = 80;
/** Moves closer than this say too little of a speed. */
const speedSpan = 12;

/** A finger's last moves, for its speed as it lets go. */
export function fingerSpeed() {
  let samples: { y: number; time: number }[] = [];
  return {
    start(y: number, time: number) {
      samples = [{ y, time }];
    },
    move(y: number, time: number) {
      // Told of at once with the one before it: the later of the two.
      if (samples.at(-1)?.time === time) samples.pop();
      samples.push({ y, time });
      while (samples.length > 2 && time - samples[1].time > speedWindow) samples.shift();
    },
    /** In px/ms, down positive, let go at `time`. */
    at(time: number) {
      const last = samples.at(-1);
      if (!last || time - last.time > heldStill) return 0;
      const stood = Math.max(0, time - last.time - moveEvery);
      /** What still counts of the moments up to `ago` ms before it let go. */
      const counts = (ago: number) => Math.exp(-ago / speedFades);
      let sum = 0;
      let weights = 1 - counts(stood);
      for (let index = samples.length - 1; index > 0; index--) {
        const [from, to] = [samples[index - 1], samples[index]];
        const ago = stood + last.time - to.time;
        const weight = counts(ago) - counts(ago + to.time - from.time);
        sum += (weight * (to.y - from.y)) / (to.time - from.time);
        weights += weight;
      }
      // Told of within a moment, all of it.
      const span = last.time - samples[0].time;
      return weights ? (sum / weights) * Math.min(1, span / speedSpan) : 0;
    },
  };
}

/**
 * Let go, a sheet settles as a critically damped spring would, set off at
 * the finger's speed, as native sheets do: position
 * 1 − (1 + (k − u)s)·e^(−ks) over its slide's time s, u its start speed over
 * the slide's average. As a cubic-bézier (fitted offline, within 2%), so the
 * compositor runs it in every browser: `cubic-bezier(x1, u·x1, x2, 1)`, by u
 * (and within 0 to 1, past which Safari's takes none).
 */
const springStiffness = 7;
const springCurves: readonly (readonly [u: number, x1: number, x2: number])[] = [
  [0, 0.17, 0.12],
  [0.5, 0.18, 0.13],
  [1, 0.19, 0.14],
  [1.5, 0.2, 0.16],
  [2, 0.21, 0.19],
  [2.5, 0.22, 0.23],
  [3, 0.22, 0.28],
  [3.5, 0.22, 0.34],
  [4, 0.2, 0.35],
  [4.5, 0.19, 0.37],
  [5, 0.18, 0.38],
  [5.5, 0.17, 0.38],
  [6, 0.16, 0.37],
  [6.5, 0.15, 0.35],
  [7, 0.15, 0.38],
];

/** The spring's curve set off at `u` times its average speed (0 to `springStiffness`). */
function springCurve(u: number) {
  const step = springCurves[1][0];
  const at = Math.min(springCurves.length - 1, Math.max(0, u / step));
  const [, a1, a2] = springCurves[Math.floor(at)];
  const [, b1, b2] = springCurves[Math.ceil(at)];
  const share = at - Math.floor(at);
  const x1 = a1 + (b1 - a1) * share;
  const x2 = a2 + (b2 - a2) * share;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return `cubic-bezier(${round(x1)},${round(Math.min(1, u * x1))},${round(x2)},1)`;
}

/**
 * How a sheet `distance` px from where it settles gets there, let go at
 * `toward` px/ms: the spring's curve, over `duration` ms, or less from a
 * flick faster than the spring's own start.
 */
export function springTiming(distance: number, toward: number, duration: number) {
  // As the slide's speed over its average.
  const start = (toward * duration) / distance;
  const length =
    start > springStiffness ? Math.max(duration / 2, (springStiffness * distance) / toward) : duration;
  return {
    duration: Math.round(length),
    easing: springCurve(Math.min(springStiffness, Math.max(0, start))),
  };
}

/** Dragged past half its height, a sheet goes away as it's let go… */
const closeFraction = 0.5;
/** …or flung down at this speed, in px/ms. */
const closeVelocity = 0.5;
/** Its speed over the whole drag counts at least this long. */
const minDragMs = 50;
/** Dragged no further than this, it hasn't been. */
const minDrag = 10;

/**
 * Whether a sheet `height` px tall, dragged `moved` px of the `offset` it is
 * down in `time` ms, goes away as it's let go at `velocity` px/ms (down
 * positive): flung, or more than half gone, and not on its way back up.
 */
export function letGoAway(
  { offset, moved, height, time, velocity }: { offset: number; moved: number; height: number; time: number; velocity: number },
) {
  return (
    velocity >= closeVelocity ||
    (moved / Math.max(time, minDragMs) >= closeVelocity && velocity >= 0) ||
    (offset > Math.max(height * closeFraction, minDrag) && velocity > -closeVelocity)
  );
}

/** Let go to leave, it is gone in no more than this and no less. */
const maxLeaveMs = 300;
const minLeaveMs = 90;

/** How a sheet `remaining` px from gone leaves, let go at `velocity`: on at that speed, easing out. */
export function leaveTiming(remaining: number, velocity: number) {
  const duration = Math.round(
    Math.min(maxLeaveMs, Math.max(minLeaveMs, (remaining / Math.max(velocity, 0.01)) * 1.3)),
  );
  const start = Math.min(3, Math.max(0, (velocity * duration) / Math.max(remaining, 1)));
  return { duration, easing: `cubic-bezier(0.3,${+(0.3 * start).toFixed(3)},0.7,0.95)` };
}
