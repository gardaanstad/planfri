import { expect, test } from "bun:test";
import { citySpots, countyPaths } from "../../app/lib/norway-picture";
import { placeInView, places, placesAt } from "../../app/lib/places";

test("a view is named for the place most of its projects are in; each city is its own place", () => {
  const oslo = placesAt([59.91, 10.75]);
  const baerum = placesAt([59.9, 10.53]);
  const bergen = placesAt([60.39, 5.32]);
  const vestland = placesAt([61.2, 6.0]);
  expect(placeInView([oslo, oslo, baerum], 12)).toBe("Oslo");
  expect(placeInView([baerum, baerum, oslo], 12)).toBe("Bærum");
  // None holding most of them: the one holding the most, a main city first.
  expect(placeInView([oslo, baerum], 12)).toBe("Oslo");
  expect(placeInView([oslo, baerum, baerum, bergen, bergen], 12)).toBe("Bergen");
  expect(placeInView([oslo, oslo], 12)).toBe("Oslo");
  // A city and its county is the city's, not both.
  expect(placeInView([bergen, bergen, vestland], 12)).toBe("Bergen");
  // Zoomed out, only the place named already stays named.
  expect(placeInView([oslo, baerum], 10, "", 11)).toBe("");
  expect(placeInView([oslo, baerum], 10, "Oslo", 10)).toBe("Oslo");
  // A view with no projects in it is in the place around it that has some.
  const withProjects = new Set(["Oslo", "Bergen", "Vestland"]);
  const around = (center: [number, number]) => ({ center, withProjects });
  expect(placeInView([], 16, "", 16, around([59.99, 10.86]))).toBe("Oslo");
  expect(placeInView([], 16, "", 16, around([60.37, 5.33]))).toBe("Bergen");
  expect(placeInView([], 16, "", 16, around([61.5, 6.5]))).toBe("Vestland");
  expect(placeInView([], 16, "", 16, around([63.41, 10.4]))).toBe("");
  expect(placeInView([], 10, "", 11, around([59.99, 10.86]))).toBe("");
  expect(placeInView([], 10, "Oslo", 10, around([59.99, 10.86]))).toBe("Oslo");
  expect(placesAt([58.85, 5.74])).toEqual([
    "Sandnes",
    "Rogaland",
  ]);
  expect(placesAt([58.97, 5.73])[0]).toBe("Stavanger");
});

test("the place menu's picture has every place (else: bun scripts/norway-picture.ts)", () => {
  for (const { name, kind } of places) expect(kind === "city" ? citySpots[name] : countyPaths[name], name).toBeDefined();
});
