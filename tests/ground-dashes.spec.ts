import { expect, test } from "@playwright/test";
import { GroundDashes } from "../app/components/gl-map/dashes";

/** What `set` hands the line programs: the pattern laid now, the one fading out, and its weight. */
function laid(dashes: GroundDashes, pattern: readonly number[] | undefined, widthAt?: (zoom: number) => number) {
  const values: Record<string, number[]> = {};
  const gl = {
    uniform4f: (at: string, ...v: number[]) => (values[at] = v),
    uniform1f: (at: string, v: number) => (values[at] = [v]),
  } as unknown as WebGL2RenderingContext;
  dashes.set(gl, { u_dashes: "u_dashes", u_dash_fade: "u_dash_fade" } as never, pattern, widthAt);
  const [on, off, fromOn, fromOff] = values.u_dashes;
  return { on, off, from: [fromOn, fromOff], fade: values.u_dash_fade[0] };
}

const at = (zoom: number) => ({ x: 0, y: 0, zoom, width: 1, height: 1 });

test("dashes grow with the map between whole zooms, so they hold to the ground", () => {
  const dashes = new GroundDashes();
  dashes.update(at(11.7), 0);
  const first = laid(dashes, [6, 5]);
  // Laid at zoom 12, its nearest whole one.
  expect(first.on).toBeCloseTo(6 * 2 ** -0.3);
  for (const zoom of [11.85, 12, 12.3, 12.55]) {
    dashes.update(at(zoom), 0);
    const now = laid(dashes, [6, 5]);
    // A dash's length on the ground (pixels over the map's scale) stays.
    expect(now.on / 2 ** zoom).toBeCloseTo(first.on / 2 ** 11.7);
    expect(now.off / 2 ** zoom).toBeCloseTo(first.off / 2 ** 11.7);
    expect(now.fade).toBe(0);
  }
  // Measured in widths, at the width the line has at the anchor.
  dashes.update(at(12.3), 0);
  expect(laid(dashes, [2, 1], (zoom) => zoom - 10).on).toBeCloseTo(2 * 2 * 2 ** 0.3);
  // A solid line has none.
  expect(laid(dashes, undefined)).toMatchObject({ on: 0, off: 0, fade: 0 });
});

test("past 0.6 of a step the pattern is laid again, the old one fading out", () => {
  const dashes = new GroundDashes();
  dashes.update(at(12.4), 0);
  dashes.update(at(12.6), 0);
  const before = laid(dashes, [6, 5]);
  dashes.update(at(12.65), 1000);
  const crossing = laid(dashes, [6, 5]);
  expect(crossing.on).toBeCloseTo(6 * 2 ** -0.35);
  expect(crossing.from[0]).toBeCloseTo(before.on * 2 ** 0.05);
  expect(crossing.fade).toBe(1);
  expect(dashes.fading).toBe(true);
  dashes.update(at(12.65), 1150);
  expect(laid(dashes, [6, 5]).fade).toBeCloseTo(0.5);
  dashes.update(at(12.65), 1300);
  expect(laid(dashes, [6, 5]).fade).toBe(0);
  expect(dashes.fading).toBe(false);
  // Back under the half step it stays laid at 13, not flipping to and fro.
  dashes.update(at(12.45), 1400);
  expect(laid(dashes, [6, 5]).on).toBeCloseTo(6 * 2 ** -0.55);
});

test("a fade asks for frames only while a dashed line draws, and never after a jump or with motion reduced", () => {
  const dashes = new GroundDashes();
  dashes.update(at(12), 0);
  dashes.update(at(12.7), 10);
  laid(dashes, undefined);
  expect(dashes.fading).toBe(false);
  // A jump of more than a step: the new pattern at once.
  dashes.update(at(5), 20);
  expect(laid(dashes, [6, 5]).fade).toBe(0);
  dashes.fade = 0;
  dashes.update(at(5.7), 30);
  expect(laid(dashes, [6, 5]).fade).toBe(0);
});
