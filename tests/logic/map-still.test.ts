import { expect, test } from "bun:test";
import manifest from "../../app/components/map-still.json";
import { stillInputs } from "../../scripts/map-still-inputs";

test("the map's still is drawn from the map as it is", () => {
  // Otherwise the map's first view jumps as it takes over from its still.
  expect(manifest.inputs, "the still is stale: draw it again with `bun scripts/map-still.ts`").toBe(stillInputs());
});
