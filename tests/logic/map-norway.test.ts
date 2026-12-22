import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { partsOf, type SourceFeature, type SourceLayer } from "../../app/components/gl-map/vector/mvt";
import { knownOfNorway, type Norway } from "../../app/components/gl-map/vector/norway";

// What the base map knows of Norway that its tiles don't say
// (assets/norway.json, gl-map/vector/norway.ts).

const norway = JSON.parse(readFileSync("assets/norway.json", "utf8")) as Norway;
const extent = 4096;
/** A place in a tile at a zoom: which, and where in it. */
function placed(lat: number, lon: number, z: number) {
  const s = Math.sin((lat * Math.PI) / 180);
  const x = ((lon + 180) / 360) * 2 ** z;
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z;
  const id = { z, x: Math.floor(x), y: Math.floor(y) };
  return { id, at: [(x - id.x) * extent, (y - id.y) * extent] };
}
const feature = (type: SourceFeature["type"], part: number[]): SourceFeature => ({ type, id: undefined, properties: { class: "city" }, geometry: 0, parts: [part] });
const layerOf = (...features: SourceFeature[]): SourceLayer => ({ extent, bytes: new Uint8Array(0), features });

test("places are abroad beyond the border, by land and by sea", () => {
  const abroad = (lat: number, lon: number) => {
    const { id, at } = placed(lat, lon, 7);
    const place = layerOf(feature(1, at));
    knownOfNorway(new Map([["place", place]]), id, norway);
    return "abroad" in place.features[0].properties;
  };
  const at = (places: Record<string, [number, number]>) => Object.entries(places).filter(([, [lat, lon]]) => abroad(lat, lon)).map(([name]) => name);
  expect(at({ Halden: [59.12, 11.39], Kongsvinger: [60.19, 12.0], Røros: [62.57, 11.38], Narvik: [68.44, 17.43], Kautokeino: [69.01, 23.04], Kirkenes: [69.73, 30.05], Kristiansand: [58.15, 8.0], Utsira: [59.31, 4.88] })).toEqual([]);
  const away = { Strömstad: [58.94, 11.17], Arvika: [59.65, 12.59], Östersund: [63.18, 14.64], Kiruna: [67.86, 20.23], Enontekiö: [68.38, 23.64], Skagen: [57.72, 10.58], Lerwick: [60.15, -1.14], Murmansk: [68.97, 33.07] } as Record<string, [number, number]>;
  expect(at(away)).toEqual(Object.keys(away));
});

test("a road over the border is cut there, its two parts whole between them", () => {
  // The E18 from Ørje to Årjäng, in one tile.
  const [from, to] = [placed(59.48, 11.6, 9), placed(59.4, 11.95, 9)];
  expect(from.id).toEqual(to.id);
  const roads = layerOf(feature(2, [...from.at, ...to.at]));
  knownOfNorway(new Map([["transportation", roads]]), from.id, norway);
  expect(roads.features.map(({ properties }) => "abroad" in properties)).toEqual([false, true]);
  const [home, away] = roads.features.map((one) => partsOf(roads, one)[0]);
  expect(home.slice(0, 2)).toEqual(from.at);
  expect(home.slice(-2)).toEqual(away.slice(0, 2));
  expect(away.slice(-2)).toEqual(to.at);
});

test("the land's names come in one tile each, on lines that hold them", () => {
  const { id } = placed(61.1, 6.2, 6);
  const found: string[] = [];
  for (let x = id.x - 3; x <= id.x + 8; x++)
    for (let y = id.y - 12; y <= id.y + 4; y++) {
      const tile = new Map<string, SourceLayer>();
      knownOfNorway(tile, { z: 6, x, y }, norway);
      for (const one of tile.get("norway")?.features ?? []) {
        found.push(one.properties.name as string);
        const [line] = partsOf(tile.get("norway")!, one);
        const middle = Math.floor(line.length / 4) * 2;
        expect(line[middle]).toBeGreaterThanOrEqual(0);
        expect(line[middle]).toBeLessThan(extent);
        // Where the name stands, no letter's width turns as sharply as the style lets it (40 degrees).
        const quarter = Math.floor(line.length / 8) * 2;
        for (let i = Math.max(4, quarter); i < line.length - quarter; i += 2) {
          const turn = Math.atan2(line[i + 1] - line[i - 1], line[i] - line[i - 2]) - Math.atan2(line[i - 1] - line[i - 3], line[i - 2] - line[i - 4]);
          expect(Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)))).toBeLessThan(0.5);
        }
      }
    }
  const due = norway.names.filter(({ from }) => from <= 7).map(({ name }) => name);
  expect(new Set(found)).toEqual(new Set(due));
  expect(found.filter((name) => name === "Sognefjorden")).toHaveLength(1);
});
