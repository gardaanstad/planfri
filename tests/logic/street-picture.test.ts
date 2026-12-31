import { expect, test } from "bun:test";
import { todayRgba } from "../../app/components/street-palette";
import { type MapDrawing, placeOf, usualLanes } from "../../app/lib/map-drawing/model";
import { drawingCaption, viewsOf } from "../../app/lib/map-drawing/views";
import { type W, worldOf } from "../../app/lib/street-line";
import { MeshBuilder } from "../../app/lib/street-draw";
import { orderOf, streetPaints } from "../../app/lib/street-look";
import { type Sheet, paintStreets, pictureFrame, pictureNames } from "../../app/lib/street-picture";
import { tileWorld } from "../../app/lib/street-tiles";
import { e99 } from "../street-fixtures";

const at = (east: number, north: number) => placeOf(e99.place(east, north));
const view = { at: at(0, 0), reach: 60 };

/** A sheet that remembers each path it fills, and whether its shapes are all wound alike. */
function recorder() {
  const filled: { colour: string; shapes: W[][] }[] = [];
  let shapes: W[][] = [];
  const sheet: Sheet = {
    fillStyle: "",
    beginPath: () => void (shapes = []),
    moveTo: (x, y) => void shapes.push([[x, y]]),
    lineTo: (x, y) => void shapes.at(-1)!.push([x, y]),
    closePath: () => {},
    fill: () => void filled.push({ colour: String(sheet.fillStyle), shapes }),
  };
  return { sheet, filled };
}
const areaOf = (points: readonly W[]) => points.reduce((sum, [x, y], i) => sum + x * points[(i + 1) % points.length][1] - points[(i + 1) % points.length][0] * y, 0) / 2;

test("a picture shows as far as it's told, with every tile's edge between two pixels", () => {
  const frame = pictureFrame(view, { width: 411, height: 274, ratio: 2 });
  expect([frame.width, frame.height]).toEqual([822, 548]);
  const [north, south] = [worldOf(at(0, 60)), worldOf(at(0, -60))].map(([, y]) => (y - frame.box[1]) * frame.scale);
  expect(north).toBeCloseTo(0, -1);
  expect(south).toBeCloseTo(548, -1);
  const tile = tileWorld * frame.scale;
  expect(tile).toBeCloseTo(Math.round(tile), 6);
  const edge = (Math.ceil(frame.box[0] / tileWorld) * tileWorld - frame.box[0]) * frame.scale;
  expect(edge).toBeCloseTo(Math.round(edge), 3);
});

test("meshes are drawn lowest first, one path a paint, all of it wound one way, and what's far off left out", () => {
  const mesh = new MeshBuilder();
  const place = (east: number, north: number): W => worldOf(at(east, north));
  mesh.strip(orderOf(0, "asphalt"), [place(-5, -40), place(-5, 40)], [place(5, -40), place(5, 40)], "asphalt");
  // The other way round, beside it.
  mesh.strip(orderOf(0, "asphalt"), [place(15, -40), place(15, 40)], [place(5, -40), place(5, 40)], "asphalt");
  mesh.fan(orderOf(0, "ground"), [place(-20, -20), place(20, -20), place(20, 20), place(-20, 20)], "walk");
  mesh.fan(orderOf(0, "ground"), [place(900, 900), place(920, 900), place(920, 920)], "green");
  mesh.round(orderOf(0, "trees"), place(10, 0), 3 / 1e6, { turn: 1 }, "tree");
  const { sheet, filled } = recorder();
  const frame = pictureFrame(view, { width: 400, height: 300 });
  const rgba = todayRgba("light", 18, new Float32Array(streetPaints.length * 4));
  paintStreets(sheet, [mesh.build("m")], frame, rgba);
  expect(filled).toHaveLength(3);
  const [walk, asphalt, tree] = filled;
  expect(walk.shapes).toHaveLength(2);
  expect(asphalt.shapes).toHaveLength(4);
  expect(tree.shapes[0].length).toBeGreaterThan(12);
  expect(tree.colour).toEndWith(",0.9)");
  for (const { shapes } of [walk, asphalt]) expect(new Set(shapes.map((shape) => Math.sign(areaOf(shape)))).size).toBe(1);
  // 40 m by 40 m, on the picture's own scale.
  const perMetre = 300 / 120;
  expect(walk.shapes.reduce((sum, shape) => sum + Math.abs(areaOf(shape)), 0) / (40 * perMetre) ** 2).toBeCloseTo(1, 1);
  // One part alone.
  const ground = recorder();
  paintStreets(ground.sheet, [mesh.build("m")], frame, rgba, { drawn: (order) => order < orderOf(0, "kerb") });
  expect(ground.filled).toHaveLength(1);
});

test("a street is named once along its longest straight, upright, where there's room, and clear of a place's name", () => {
  const frame = pictureFrame(view, { width: 400, height: 300 });
  const street = (name: string, ...points: [number, number][]) => ({ name, points: points.map(([east, north]) => worldOf(at(east, north))) });
  const names = pictureNames(
    [street("Lang gate", [70, 20], [-70, 20]), street("Lang gate", [-70, 20], [-70, 0]), street("Kort", [0, -50], [4, -50]), street("Langt borte", [900, 0], [900, 400])],
    [{ name: "Plassen", at: worldOf(at(0, 20)) }],
    frame,
  );
  expect(names.map(({ text, kind }) => [text, kind])).toEqual([["Plassen", "place"], ["Lang gate", "street"]]);
  expect(Math.abs(names[1].angle)).toBeLessThan(2);
  expect(Math.abs(names[1].x - names[0].x)).toBeGreaterThan(40);
});

test("a drawing's page shows the places it names, or the one with most in it, and says what one would notice", () => {
  const drawing: MapDrawing = {
    roads: [{ id: "r-1", kind: "street", level: 0, line: [at(0, -20), at(0, 20)], lanes: usualLanes("street") }],
    areas: [{ id: "f-1", surface: "paving", ring: [at(10, 0), at(50, 0), at(50, 40), at(10, 40)] }, { id: "f-2", surface: "grass", ring: [at(12, 2), at(20, 2), at(20, 9)] }],
    lines: [{ id: "l-1", kind: "crossing", line: [at(-3, 0), at(3, 0)] }, { id: "l-2", kind: "trees", every: 10, line: [at(10, 0), at(10, 41)] }],
    things: [{ id: "t-1", kind: "tree", at: at(30, 20) }, { id: "t-2", kind: "bench", at: at(31, 20) }],
  };
  const [one, ...others] = viewsOf(drawing);
  expect(others).toEqual([]);
  expect(one.name).toBeUndefined();
  expect(one.reach).toBeLessThan(45);
  expect(worldOf(one.at)[0]).toBeCloseTo(worldOf(at(23.5, 0))[0], 5);
  const views = [{ id: "v-1", name: "Torget", at: at(30, 20), reach: 50 }];
  expect(viewsOf({ ...drawing, views })).toEqual(views);
  expect(viewsOf(undefined)).toEqual([]);
  expect(drawingCaption(drawing)).toBe("1 vei · plass og gress · 1 gangfelt · 6 trær");
  expect(drawingCaption({ roads: [], areas: drawing.areas!.slice(0, 1) })).toBe("Plass");
});
