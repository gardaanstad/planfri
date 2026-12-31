/**
 * How things look, in a table the shaders read (shaders.ts's `look`): a row
 * for each batch of a tile's, or each stroke of the projects', worked out
 * for the frame's zoom. With a look a uniform, each batch of each tile was a
 * draw of its own, some 250 a frame over a city, and nine tenths of the
 * GPU's time; from a table, a tile's lines are drawn a few hundred batches
 * at a time.
 *
 * A row's three texels: a fill's colour; a line's colour, then half its
 * width with half a device pixel past it, how far its edge fades (below zero
 * where its ends are round), its dashes' fade and its offset (below zero,
 * how far from its middle an outline is hollow), then its
 * dashes (dashes.ts); a label's ink, its halo, then its size (of 24px), its
 * halo's edge and that edge's softness, and its ink's.
 */
import { type BatchDef, colorAt, sampleAt, type Tone } from "../../lib/baked-tiles";
import type { GroundDashes } from "./dashes";
import { newTexture, premultiply, type Rgba, bindTexture } from "./gl";

/** Rows across the texture, and texels a row (shaders.ts's `look`). */
const across = 64;
const texels = 3;
const floats = texels * 4;

export class Looks {
  private data = new Float32Array(across * floats);
  private texture: WebGLTexture;
  /** Rows of rows the texture has room for. */
  private depth = 0;
  private changed = false;

  constructor(private gl: WebGL2RenderingContext) {
    this.texture = newTexture(gl, false);
  }

  /** Sets a row's numbers, four a texel; those not given are 0. */
  set(row: number, values: readonly number[]) {
    const at = row * floats;
    if (at + floats > this.data.length) {
      const more = new Float32Array(Math.max(this.data.length * 2, Math.ceil((row + 1) / across) * across * floats));
      more.set(this.data);
      this.data = more;
    }
    const { data } = this;
    for (let i = 0; i < floats; i++) {
      const value = Math.fround(values[i] ?? 0);
      if (data[at + i] === value) continue;
      data[at + i] = value;
      this.changed = true;
    }
  }

  /** The table for a program's draws, on the GPU as it stands. */
  use(uniforms: Record<string, WebGLUniformLocation | null>, unit = 2) {
    const { gl } = this;
    bindTexture(gl, unit, this.texture, uniforms.u_looks);
    const depth = this.data.length / floats / across;
    if (depth !== this.depth) {
      this.depth = depth;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, across * texels, depth, 0, gl.RGBA, gl.FLOAT, this.data);
    } else if (this.changed) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, across * texels, depth, gl.RGBA, gl.FLOAT, this.data);
    this.changed = false;
  }

  destroy() {
    this.gl.deleteTexture(this.texture);
  }
}

/** A line's look: its width in CSS pixels, how soft its edge is past a device pixel's, its dashes as `GroundDashes.values` gives them. */
export const lineLook = (
  color: Rgba,
  width: number,
  dpr: number,
  { blur = 0, round = false, offset = 0, dashes = [0, 0, 0, 0, 0] }: { blur?: number; round?: boolean; offset?: number; dashes?: readonly number[] },
) => [...color, width / 2 + 0.5 / dpr, (blur + 1 / dpr) * (round ? -1 : 1), dashes[4], offset, dashes[0], dashes[1], dashes[2], dashes[3]];

/** What the base map's looks depend on besides its batches. */
export type BaseLook = {
  tone: Tone;
  /** MapLibre's zoom. */
  zoom: number;
  dpr: number;
  dashes: GroundDashes;
  /** How strong a layer's lines or names are, where others lie over them (1, its own strength); a layer at 0 doesn't show. */
  strength: (layer: string) => number;
  /** What those are, for telling whether they've changed. */
  strengths: string;
};

/**
 * Where the base map's layers lie among streets drawn to scale: the land
 * and what grows on it (0) under a road's verges; water and squares (1)
 * over those, under sidewalks and paths; houses, and the rails and borders
 * after them (2), over these and under the carriageways, so a sidewalk
 * tucks in under a house's walls.
 */
const levelOf = (layer: string) => (/^(background|landcover|landuse)/.test(layer) ? 0 : /^(building|railway|boundary)/.test(layer) ? 2 : 1);

/** A source of tiles' batches as looks, and which of them show at the zoom. */
export class BatchLooks {
  readonly looks: Looks;
  /** By batch. */
  private shown: boolean[] = [];

  constructor(gl: WebGL2RenderingContext) {
    this.looks = new Looks(gl);
  }

  /** Its level among streets drawn to scale (`levelOf`). */
  private levels: number[] = [];
  /** What it was last worked out for. */
  private workedOut = "";

  shows = (batch: number) => this.shown[batch];
  /** Which show of those from a level to another; of all, not told. */
  showsIn = (levels?: readonly [from: number, to: number]) => (levels ? (batch: number) => this.shown[batch] && this.levels[batch] >= levels[0] && this.levels[batch] <= levels[1] : this.shows);

  /** Works them out for a frame; as they were where nothing they depend on has changed, as it hasn't while the map only moves. */
  update(batches: readonly BatchDef[], { tone, zoom, dpr, dashes, strength, strengths }: BaseLook) {
    const by = dashes.changing ? "" : `${batches.length} ${tone} ${zoom} ${dpr} ${strengths}`;
    if (by && by === this.workedOut) return;
    this.workedOut = by;
    for (let row = this.levels.length; row < batches.length; row++) this.levels[row] = levelOf(batches[row].layer);
    for (const [row, batch] of batches.entries()) {
      const shown = (this.shown[row] = zoom >= batch.minzoom && zoom < batch.maxzoom && strength(batch.layer) > 0);
      if (!shown || batch.kind === "background") continue;
      const paint = batch.paint[tone];
      const number = (name: string, at = zoom) => sampleAt(paint[name] as number[], at);
      const color = (name: string, opacity: number) => premultiply(colorAt(paint[name] as number[][], zoom), opacity);
      if (batch.kind === "fill") this.looks.set(row, color("fill-color", number("fill-opacity")));
      else if (batch.kind === "line") {
        this.looks.set(
          row,
          lineLook(color("line-color", number("line-opacity") * strength(batch.layer)), number("line-width"), dpr, {
            blur: number("line-blur"),
            round: batch.cap === "round",
            // In widths, a width no less than a pixel.
            dashes: dashes.values(batch.dashes, (at) => Math.max(number("line-width", at - 1), 1)),
          }),
        );
      } else {
        // MapLibre's signed-distance text: its halo and gamma.
        const size = number("text-size") / 24;
        const halo = number("text-halo-width");
        const edge = 0.105 / dpr;
        const opacity = number("text-opacity") * strength(batch.layer);
        this.looks.set(row, [
          ...color("text-color", opacity),
          ...color("text-halo-color", halo > 0 ? opacity : 0),
          size,
          (6 - halo / size) / 8,
          ((number("text-halo-blur") * 1.19) / 8 + edge) / size,
          edge / size,
        ]);
      }
    }
  }
}
