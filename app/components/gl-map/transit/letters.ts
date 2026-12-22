/**
 * The letters the transit layer's names and badges are written with: the
 * page's own typeface (the base map's names are in another, so a station
 * reads apart from a place), each letter drawn once on a small canvas and
 * kept as distances to its edge, sharp at any size and with a halo for
 * nothing. Works in a worker, which has the font for itself: the page's
 * own file, from the browser's cache.
 */
import latinExtended from "../../../../web/fonts/plex-sans-latin-ext.woff2?url";
import latin from "../../../../web/fonts/plex-sans-latin.woff2?url";
import { newAtlas } from "../gl";

/** The size letters are drawn at for the atlas, and the room around each for its distances. */
const drawnAt = 32;
const room = 8;
/** A letter's distances run a full step from three quarters of this out to a quarter in, in pixels. */
const reach = 8;
const cell = { width: 48, height: 48 };
const atlasSize = { width: 1024, height: 1024 };
const weights = { heavy: 620, light: 470, badge: 600 };
export type Weight = keyof typeof weights;

type Letter = { advance: number; x: number; y: number; w: number; h: number; left: number };
/** A letter in its place in a line: its middle from the line's start and its own middle height, half its size, and where it lies in the atlas. */
export type PlacedLetter = { x: number; y: number; w: number; h: number; tex: [number, number, number, number] };

type Canvas2d = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
const family = "Planfri transit";

/** The font for this scope, loaded once; where it can't be, the system's own. */
let font: Promise<string> | null = null;
function fontIn() {
  font ??= (async () => {
    const scope = globalThis as unknown as { fonts?: FontFaceSet; document?: Document };
    const fonts = scope.document?.fonts ?? scope.fonts;
    if (!fonts || typeof FontFace === "undefined") return "sans-serif";
    const face = (url: string, unicodeRange?: string) => {
      const made = new FontFace(family, `url(${new URL(url, location.href).href})`, { weight: "100 700", ...(unicodeRange && { unicodeRange }) });
      fonts.add(made);
      return made.load();
    };
    try {
      // Sami names' letters are in the second.
      await Promise.all([face(latin), face(latinExtended, "U+0100-02FF").catch(() => {})]);
      return `"${family}", sans-serif`;
    } catch {
      return "sans-serif";
    }
  })();
  return font;
}

export class Letters {
  readonly texture: WebGLTexture;
  readonly size = atlasSize;
  private letters = new Map<string, Letter>();
  private kerns = new Map<string, number>();
  private next = 0;
  private context: Canvas2d;
  private set = "";
  /** Work space for the distances (`distances`). */
  private grid = new Float64Array(cell.width * cell.height);
  private inner = new Float64Array(cell.width * cell.height);

  private constructor(
    private gl: WebGL2RenderingContext,
    private family: string,
  ) {
    this.texture = newAtlas(gl, "distances", atlasSize);
    const canvas = typeof OffscreenCanvas === "undefined" ? Object.assign(document.createElement("canvas"), cell) : new OffscreenCanvas(cell.width, cell.height);
    const context = (canvas as OffscreenCanvas).getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("No canvas for letters");
    this.context = context;
    context.textBaseline = "alphabetic";
  }

  static async on(gl: WebGL2RenderingContext) {
    return new Letters(gl, await fontIn());
  }

  private use(weight: Weight) {
    if (this.set === weight) return;
    this.context.font = `${weights[weight]} ${drawnAt}px ${this.family}`;
    this.set = weight;
  }

  private letter(character: string, weight: Weight): Letter {
    const key = weight + character;
    let letter = this.letters.get(key);
    if (letter) return letter;
    this.use(weight);
    const { context, gl } = this;
    const metrics = context.measureText(character);
    const left = Math.ceil(metrics.actualBoundingBoxLeft);
    const ascent = Math.ceil(metrics.actualBoundingBoxAscent);
    const w = Math.min(cell.width, Math.ceil(metrics.actualBoundingBoxRight) + left + room * 2);
    const h = Math.min(cell.height, ascent + Math.ceil(metrics.actualBoundingBoxDescent) + room * 2);
    const place = this.next++;
    const across = Math.floor(atlasSize.width / (cell.width + 1));
    const x = (place % across) * (cell.width + 1);
    const y = Math.floor(place / across) * (cell.height + 1);
    letter = { advance: metrics.width, x, y, w, h, left: room + left };
    this.letters.set(key, letter);
    // A space has nothing to draw, and a full atlas nowhere to draw it.
    if (w <= room * 2 || y + h > atlasSize.height) return Object.assign(letter, { w: 0, h: 0 });
    context.clearRect(0, 0, cell.width, cell.height);
    context.fillStyle = "#000";
    context.fillText(character, room + left, room + ascent);
    const field = this.distances(context.getImageData(0, 0, w, h).data, w, h);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, gl.RED, gl.UNSIGNED_BYTE, field);
    // Its height from the baseline, for `line` to set it by.
    this.tops.set(letter, room + ascent);
    return letter;
  }
  private tops = new Map<Letter, number>();

  /** Each pixel's distance to the letter's edge, as a byte: 191 on it, more inside (TinySDF's way, by two passes of Felzenszwalb's transform). */
  private distances(pixels: Uint8ClampedArray, w: number, h: number) {
    const { grid, inner } = this;
    const far = 1e20;
    for (let i = 0; i < w * h; i++) {
      const covered = pixels[i * 4 + 3] / 255;
      const off = 0.5 - covered;
      grid[i] = covered === 1 ? 0 : covered === 0 ? far : Math.max(0, off) ** 2;
      inner[i] = covered === 1 ? far : covered === 0 ? 0 : Math.max(0, -off) ** 2;
    }
    squaredDistances(grid, w, h);
    squaredDistances(inner, w, h);
    const field = new Uint8Array(w * h);
    for (let i = 0; i < field.length; i++) field[i] = Math.max(0, Math.min(255, 255 * (0.75 - (Math.sqrt(grid[i]) - Math.sqrt(inner[i])) / reach)));
    return field;
  }

  /** What two letters side by side are closer than their widths say. */
  private kern(a: string, b: string, weight: Weight) {
    const key = weight + a + b;
    let kern = this.kerns.get(key);
    if (kern === undefined) {
      this.use(weight);
      kern = this.context.measureText(a + b).width - this.letter(a, weight).advance - this.letter(b, weight).advance;
      this.kerns.set(key, kern);
    }
    return kern;
  }

  /** A line's width at a size. */
  width(text: string, weight: Weight, size: number) {
    let width = 0;
    let before = "";
    for (const character of text) {
      width += this.letter(character, weight).advance + (before ? this.kern(before, character, weight) : 0);
      before = character;
    }
    return (width * size) / drawnAt;
  }

  /** A line's letters at a size, from its start, their middles set about the middle of its capitals. */
  line(text: string, weight: Weight, size: number): PlacedLetter[] {
    const scale = size / drawnAt;
    const out: PlacedLetter[] = [];
    let at = 0;
    let before = "";
    // Plex's capitals are 0.698 of its size tall.
    const middle = 0.349 * drawnAt;
    for (const character of text) {
      const letter = this.letter(character, weight);
      if (before) at += this.kern(before, character, weight);
      if (letter.w) {
        const top = this.tops.get(letter)!;
        out.push({
          x: (at - letter.left + letter.w / 2) * scale,
          y: (letter.h / 2 - top + middle) * scale,
          w: (letter.w / 2) * scale,
          h: (letter.h / 2) * scale,
          tex: [letter.x, letter.y, letter.w, letter.h],
        });
      }
      at += letter.advance;
      before = character;
    }
    return out;
  }

  /** Pixels on the map to one of the atlas's, at a size. */
  scaleAt = (size: number) => size / drawnAt;

  destroy() {
    this.gl.deleteTexture(this.texture);
  }
}

const most = Math.max(cell.width, cell.height);
const f = new Float64Array(most);
const v = new Uint16Array(most);
const z = new Float64Array(most + 1);
function squaredDistances(data: Float64Array, width: number, height: number) {
  for (let x = 0; x < width; x++) along(data, x, width, height);
  for (let y = 0; y < height; y++) along(data, y * width, 1, width);
}
/** One row or column's squared distances, the lower envelope of a parabola from each of its pixels. */
function along(data: Float64Array, offset: number, stride: number, length: number) {
  v[0] = 0;
  z[0] = -1e20;
  z[1] = 1e20;
  f[0] = data[offset];
  for (let q = 1, k = 0; q < length; q++) {
    f[q] = data[offset + q * stride];
    let s: number;
    do {
      const r = v[k];
      s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2;
    } while (s <= z[k] && --k > -1);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = 1e20;
  }
  for (let q = 0, k = 0; q < length; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    data[offset + q * stride] = f[r] + (q - r) ** 2;
  }
}
