import { expect, test } from "bun:test";
import { seedProjects } from "../../scripts/seed-data";
import { districtCategory } from "../../app/lib/categories";
import { type Drawn, drawnOf, hitAt, Tier } from "../../app/components/map-projects";
import { worldOf } from "../../app/components/map-view";
import { apart } from "../fixtures";

test("a press on the map finds what's drawn on top", () => {
  const seed = seedProjects[0];
  const at: [number, number] = [62, 9];
  const cross = (id: string, status: "planned" | "proposed", overrides: Partial<typeof seed> = {}) =>
    drawnOf({
      ...apart(seed, { id, status, geometryType: "line", categories: [], ...overrides }),
      geometry: [
        [at[0] - 0.01, at[1]],
        [at[0] + 0.01, at[1]],
      ],
    });
  const decided = cross("decided", "planned");
  const proposed = cross("proposed", "proposed");
  const other = cross("other", "proposed");
  const area = drawnOf(apart(seed, { id: "area", status: "planned", categories: [] }));
  const district = drawnOf(apart(seed, { id: "district", status: "planned", categories: [districtCategory] }));
  const point = worldOf(at);
  const zoom = 15;
  const entry = (drawn: ReturnType<typeof drawnOf>, shape: Tier, dot: Tier = Tier.Hidden, order = 0) => ({
    drawn,
    shape,
    dot,
    grown: false,
    order,
  });
  const hit = (...candidates: ReturnType<typeof entry>[]) => hitAt(point, zoom, candidates, 9);
  // A decided alignment over a proposal; a hovered proposal over the other
  // proposals, still under what's decided; an open one over all.
  expect(hit(entry(proposed, Tier.Base), entry(decided, Tier.Base))?.drawn.project.id).toBe("decided");
  expect(hit(entry(proposed, Tier.Raised), entry(other, Tier.Base, Tier.Hidden, 1))?.drawn.project.id).toBe(
    "proposed",
  );
  expect(hit(entry(decided, Tier.Base), entry(proposed, Tier.Raised))?.drawn.project.id).toBe("decided");
  expect(hit(entry(decided, Tier.Base), entry(proposed, Tier.Top))?.drawn.project.id).toBe("proposed");
  // An alignment over an area, an area over a district's inside.
  expect(hit(entry(area, Tier.Base), entry(decided, Tier.Base))?.drawn.project.id).toBe("decided");
  expect(hit(entry(district, Tier.Base), entry(area, Tier.Base))).toMatchObject({ part: "shape" });
  expect(hit(entry(district, Tier.Base))).toMatchObject({ part: "inside" });
  // A dot over every shape.
  /** The same, but for where some of it lies. */
  const as = (drawn: Drawn, changed: Partial<Drawn>) => Object.create(drawn, Object.getOwnPropertyDescriptors(changed)) as Drawn;
  const dotted = as(decided, { anchor: point });
  expect(hit(entry(area, Tier.Top), entry(dotted, Tier.Hidden, Tier.Base))).toMatchObject({ part: "dot" });
  // A pointer's reach: 9 pixels misses a line 12 away, a finger's 24 doesn't.
  const off: [number, number] = [point[0] + 12 / 2 ** zoom, point[1]];
  expect(hitAt(off, zoom, [entry(decided, Tier.Base)], 9)).toBeNull();
  expect(hitAt(off, zoom, [entry(decided, Tier.Base)], 24)?.drawn.project.id).toBe("decided");
  // Of two lines within a finger's reach, the nearer, though the other lies
  // on top where they meet; a dot too, a little to its side.
  const beside = as(decided, { world: decided.world.map(([x, y]): [number, number] => [x + 20 / 2 ** zoom, y]), box: decided.box && ([decided.box[0], decided.box[1], decided.box[2] + 20 / 2 ** zoom, decided.box[3]] as typeof decided.box) });
  expect(hitAt(point, zoom, [entry(beside, Tier.Base), entry(proposed, Tier.Base)], 24)?.drawn.project.id).toBe("proposed");
  const near = as(decided, { anchor: [point[0] + 16 / 2 ** zoom, point[1]] });
  expect(hitAt(point, zoom, [entry(near, Tier.Hidden, Tier.Base)], 24)).toMatchObject({ part: "dot" });
  expect(hitAt(point, zoom, [entry(near, Tier.Hidden, Tier.Base)], 9)).toBeNull();
  // A line a little off over the district it runs through, a mouse's or a finger's.
  expect(hitAt([point[0] + 8 / 2 ** zoom, point[1]], zoom, [entry(district, Tier.Base), entry(decided, Tier.Base)], 9)?.drawn.project.id).toBe("decided");
});
