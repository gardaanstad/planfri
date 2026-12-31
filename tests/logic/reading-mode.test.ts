import { expect, test } from "bun:test";
import { keyScroll } from "../../app/components/reading-mode";

const press = (key: string, shiftKey = false) => keyScroll({ key, shiftKey }, 800);

test("the keys that scroll a page say how far, and no others", () => {
  expect(press("ArrowDown")).toBe(40);
  expect(press("ArrowUp")).toBe(-40);
  // A page keeps a few lines of the last in sight.
  expect(press("PageDown")).toBe(720);
  expect(press(" ")).toBe(press("PageDown"));
  expect(press(" ", true)).toBe(press("PageUp"));
  expect(press("Home")).toBe(-Infinity);
  expect(press("End")).toBe(Infinity);
  for (const key of ["ArrowLeft", "Enter", "Tab", "a", "/"]) expect(press(key)).toBeNull();
});
