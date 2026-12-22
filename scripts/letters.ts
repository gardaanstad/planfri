/**
 * Makes the letters the base map's names are drawn with (assets/letters/):
 * IBM Plex Sans, the site's own face, from its files in assets/fonts/, as
 * signed distances at 24px, the form MapLibre's fonts take (fontnik's
 * glyphs.proto), a file a font. The bake packs from them those the overview
 * uses, and those Norway's streets are named with (scripts/bake/glyphs.ts).
 * The map's own signs (a peak's, a station's) are drawn among them.
 *
 *   bun scripts/letters.ts
 *
 * Drawn large in a browser and measured there: how far each of a letter's
 * pixels is from its edge. Only needed again for another face, or letters
 * not among these.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { chromium } from "@playwright/test";
import { type Glyph, glyphBorder, parseGlyphPbf, writeGlyphPbf } from "../app/components/gl-map/glyphs";
import { fontFile, mapFonts, mapSigns } from "../app/lib/map-fonts";

const root = join(import.meta.dir, "..");
/** Latin, with its accents and what the Sámi and the Baltic languages add, and the marks around them. */
const ranges: [number, number][] = [
  [0x20, 0x7e],
  [0xa0, 0x24f],
  [0x2010, 0x2015],
  [0x2018, 0x201e],
  [0x2026, 0x2026],
  [0x2032, 0x2033],
];
const codes = [...ranges.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, i) => from + i)), ...Object.values(mapSigns).map((sign) => sign.codePointAt(0)!)];
/** The map's signs, letters of its own among the font's: each one's width, and its shape up from the baseline, as SVG has it, at 24px. */
const signs: Record<string, { width: number; path: string }> = {
  [mapSigns.peak]: { width: 16, path: "M8 -14.5 L15.5 -1.5 Q15.8 -1 15.2 -1 L0.8 -1 Q0.2 -1 0.5 -1.5 Z" },
  // A ring, for the line it's on to show it's a stop.
  [mapSigns.station]: { width: 18, path: "M9 -17.5 a9 9 0 1 0 0.001 0 Z M9 -13 a4.5 4.5 0 1 1 -0.001 0 Z" },
  [mapSigns.hospital]: { width: 18, path: "M6 -18 H12 V-12 H18 V-6 H12 V0 H6 V-6 H0 V-12 H6 Z" },
  [mapSigns.airport]: {
    width: 26,
    path: "M13 -24.5 C14.6 -24.5 15.2 -22.6 15.2 -20.8 V-15.2 L25.5 -8.6 V-5.8 L15.2 -9.2 V-3.6 L18.4 -1 V1 L13 -0.6 L7.6 1 V-1 L10.8 -3.6 V-9.2 L0.5 -5.8 V-8.6 L10.8 -15.2 V-20.8 C10.8 -22.6 11.4 -24.5 13 -24.5 Z",
  },
};

type Drawn = { id: number; width: number; height: number; left: number; top: number; advance: number; data: number[] };

/** Runs in the page: each letter as its distances. */
function draw({ codes, signs, border, face }: { codes: number[]; signs: Record<string, { width: number; path: string }>; border: number; face: string }): Drawn[] {
  /** The size measured at, in its pixels a pixel of the letters'. */
  const fine = 16;
  /** MapLibre's form: 192 on the edge, 24 a pixel. */
  const [edge, perPixel] = [192, 255 / 8];
  /** Where the baseline lies under a line's top: OpenFreeMap's fonts', which labels are placed by. */
  const baseline = 26;
  const size = 24;
  const canvas = document.createElement("canvas");
  const side = (canvas.width = canvas.height = 64 * fine);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.font = `${size * fine}px "${face}"`;
  context.textBaseline = "alphabetic";
  const [originX, originY] = [16 * fine, 40 * fine];
  /** Squared distances to the nearest pixel at 0, along a line of them (Felzenszwalb and Huttenlocher). */
  const nearest = (f: Float64Array, n: number, out: Float64Array, v: Int32Array, z: Float64Array) => {
    let k = 0;
    v[0] = 0;
    z[0] = -Infinity;
    z[1] = Infinity;
    for (let q = 1; q < n; q++) {
      let s = 0;
      do {
        const r = v[k];
        s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2;
      } while (s <= z[k] && --k > -1);
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      const r = v[k];
      out[q] = f[r] + (q - r) * (q - r);
    }
  };
  const field = (inside: (i: number) => boolean, w: number, h: number) => {
    const grid = new Float64Array(w * h);
    for (let i = 0; i < grid.length; i++) grid[i] = inside(i) ? 0 : 1e12;
    const most = Math.max(w, h);
    const [f, d, v, z] = [new Float64Array(most), new Float64Array(most), new Int32Array(most), new Float64Array(most + 1)];
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
      nearest(f, h, d, v, z);
      for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) f[x] = grid[y * w + x];
      nearest(f, w, d, v, z);
      for (let x = 0; x < w; x++) grid[y * w + x] = d[x];
    }
    return grid;
  };
  const out: Drawn[] = [];
  for (const id of codes) {
    const letter = String.fromCodePoint(id);
    const sign = signs[letter];
    const advance = sign ? sign.width : Math.round(context.measureText(letter).width / fine);
    context.clearRect(0, 0, side, side);
    if (sign) {
      context.setTransform(fine, 0, 0, fine, originX, originY);
      context.fill(new Path2D(sign.path));
      context.resetTransform();
    } else context.fillText(letter, originX, originY);
    const { data } = context.getImageData(0, 0, side, side);
    let [x0, y0, x1, y1] = [side, side, -1, -1];
    for (let y = 0; y < side; y++)
      for (let x = 0; x < side; x++)
        if (data[(y * side + x) * 4 + 3] > 127) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
    if (x1 < 0) {
      out.push({ id, width: 0, height: 0, left: 0, top: -baseline, advance, data: [] });
      continue;
    }
    // Its box in the letters' own pixels, whole ones.
    const left = Math.floor((x0 - originX) / fine);
    const right = Math.ceil((x1 + 1 - originX) / fine);
    const top = Math.floor((y0 - originY) / fine);
    const bottom = Math.ceil((y1 + 1 - originY) / fine);
    const [width, height] = [right - left, bottom - top];
    const [cols, rows] = [width + 2 * border, height + 2 * border];
    // As much round it as the distances reach.
    const [fromX, fromY] = [originX + (left - border) * fine, originY + (top - border) * fine];
    const [w, h] = [cols * fine, rows * fine];
    const inside = (i: number) => data[((fromY + Math.floor(i / w)) * side + fromX + (i % w)) * 4 + 3] > 127;
    const toInk = field(inside, w, h);
    const toPaper = field((i) => !inside(i), w, h);
    const values: number[] = [];
    for (let row = 0; row < rows; row++)
      for (let col = 0; col < cols; col++) {
        // The pixel's middle lies between four of the fine ones.
        let distance = 0;
        for (const [dx, dy] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) {
          const i = (row * fine + fine / 2 + dy) * w + col * fine + fine / 2 + dx;
          distance += (toInk[i] ? Math.sqrt(toInk[i]) - 0.5 : 0.5 - Math.sqrt(toPaper[i])) / 4;
        }
        values.push(Math.max(0, Math.min(255, Math.round(edge - (distance / fine) * perPixel))));
      }
    out.push({ id, width, height, left, top: -top - baseline, advance, data: values });
  }
  return out;
}

/** To an eighth of a pixel, which no one sees, and nothing past a halo's reach: a third fewer bytes. */
const coarse = (value: number) => (value < 40 ? 0 : Math.min(255, Math.round(value / 4) * 4));

const dir = join(root, "assets", "letters");
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const [font, { file }] of Object.entries(mapFonts)) {
    const bytes = readFileSync(join(root, "assets", "fonts", file)).toString("base64");
    const has = await page.evaluate(
      async ([face, bytes]) => {
        const loaded = new FontFace(face, `url(data:font/ttf;base64,${bytes})`);
        document.fonts.add(await loaded.load());
        return true;
      },
      [font, bytes] as const,
    );
    if (!has) throw new Error(`${file} doesn't load`);
    const drawn = await page.evaluate(draw, { codes, signs, border: glyphBorder, face: font });
    const glyphs = drawn.map(({ id, data, ...metrics }): Glyph => {
      const [width, height] = [metrics.width + 2 * glyphBorder, metrics.height + 2 * glyphBorder];
      return { id, metrics, bitmap: { width, height, data: data.length ? Uint8Array.from(data, coarse) : new Uint8Array(width * height) } };
    });
    const packed = gzipSync(writeGlyphPbf(glyphs), { level: 9 });
    writeFileSync(join(dir, fontFile(font)), packed);
    const read = parseGlyphPbf(writeGlyphPbf(glyphs));
    console.log(`${font}: ${read.length} letters, ${Math.round(packed.length / 1024)} kB; H ${JSON.stringify(read.find(({ id }) => id === 72)?.metrics)}`);
  }
} finally {
  await browser.close();
}
