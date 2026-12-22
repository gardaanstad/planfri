/** The sheets' cubic-bezier(0.22, 1, 0.36, 1), by bisection on its x: for what's drawn anew each frame. */
export function slideEase(t: number) {
  const bezier = (p1: number, p2: number, s: number) => 3 * (1 - s) ** 2 * s * p1 + 3 * (1 - s) * s ** 2 * p2 + s ** 3;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (bezier(0.22, 0.36, mid) < t) lo = mid;
    else hi = mid;
  }
  return bezier(1, 1, (lo + hi) / 2);
}
