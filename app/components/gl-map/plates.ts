/**
 * Road plates: placed on the roads in view once the map is still (as
 * road-style.ts places them for MapLibre), their images drawn by the page,
 * which has the fonts, and packed into an atlas of their own. The labels
 * have their say on which show (label-layer.ts).
 */
import type { Tone } from "../../lib/baked-tiles";
import { type NumberedRoad, type PlacedSign, placeSigns, roadSignId } from "../road-style";
import { type Camera, pointOfWorld, worldOfPoint } from "./camera";
import type { Fades } from "./fades";
import { newAtlas, type Program, type Px, quadCorners, Quads, setPlaces, bindTexture, worldParts } from "./gl";
import type { GpuTile } from "./tiles";

/** A road plate's image, drawn by the page (which has the fonts): at `ratio` pixels a CSS pixel. */
export type PlateImage = { id: string; bitmap: ImageBitmap; ratio: number };

/** A plate that could show: which one it is, whatever the tone; its image and size in CSS pixels, its place on the world (zoom 0's pixels), its rank (main roads first). */
export type Plate = { key: string; id: string; w: number; h: number; x: number; y: number; rank: number };

/** Room kept round a plate, as MapLibre's `icon-padding`. */
export const platePadding = 4;
const atlasSize = { width: 1024, height: 512 };
/** A plate's image in the atlas: its corner and size there, and its size in CSS pixels. */
type Packed = { x: number; y: number; w: number; h: number; pw: number; ph: number };

export class PlateLayer {
  private placed: (PlacedSign & { world: [number, number] })[] = [];
  /** Where each number's plates are, for the next placing to keep them there. */
  private before = new Map<string, GeoJSON.Position[]>();
  private images = new Map<string, Packed>();
  private wanted = new Set<string>();
  private asking: string[] = [];
  private atlas: WebGLTexture;
  private shelf = { x: 0, y: 0, h: 0 };
  private quads: Quads;
  /** Those to be seen: each showing from a time, or gone by one (fades.ts). */
  private seen = new Map<string, { plate: Plate; shown: boolean; at: number }>();
  /** When the last of their fades ends. */
  private until = 0;
  /** Counts up as what could show changes. */
  version = 0;
  /** Asks the page for plates' images (`add` brings them). */
  onWanted: (ids: string[]) => void = () => {};

  constructor(
    private gl: WebGL2RenderingContext,
    private program: Program,
    private fades: Fades,
  ) {
    this.atlas = newAtlas(gl, "colors", atlasSize);
    this.quads = new Quads(gl, program, { stride: 40, attributes: { a_world: [4, "FLOAT", 0], a_corner: [2, "FLOAT", 16], a_tex: [2, "FLOAT", 24], a_fade: [2, "FLOAT", 32] } });
  }

  /** The plates for the roads of the tiles drawn, those up before kept where they are. */
  place(drawn: readonly GpuTile[], camera: Camera) {
    const roads: NumberedRoad[] = [];
    for (const { key, header } of drawn) {
      const tileWorld = 256 / 2 ** key.z;
      const unit = tileWorld / header.extent;
      for (const road of header.roads ?? [])
        roads.push({
          ref: road.ref,
          roadClass: road.class,
          network: road.network,
          lines: road.lines.map((line) => {
            const out: GeoJSON.Position[] = [];
            for (let i = 0; i < line.length; i += 2) {
              const [lat, lng] = pointOfWorld(key.x * tileWorld + line[i] * unit, key.y * tileWorld + line[i + 1] * unit);
              out.push([lng, lat]);
            }
            return out;
          }),
        });
    }
    this.placed = placeSigns(roads, camera.zoom - 1, this.before).map((sign) => ({ ...sign, world: worldOfPoint(sign.at[1], sign.at[0]) }));
    this.before = new Map();
    for (const { ref, at } of this.placed) this.before.set(ref, [...(this.before.get(ref) ?? []), at]);
    this.version++;
  }

  /** The plates placed that have their images; those that don't are asked for, together, once this placing is done. */
  ready(tone: Tone): Plate[] {
    const plates: Plate[] = [];
    for (const { ref, abroad, rank, world } of this.placed) {
      const id = roadSignId(tone, abroad, ref);
      const image = this.images.get(id);
      if (image) plates.push({ key: `${abroad}|${ref}|${world[0]},${world[1]}`, id, w: image.w, h: image.h, x: world[0], y: world[1], rank });
      else if (!this.wanted.has(id)) {
        this.wanted.add(id);
        if (!this.asking.length) queueMicrotask(() => this.onWanted(this.asking.splice(0)));
        this.asking.push(id);
      }
    }
    return plates;
  }

  /** Images the page drew, packed on shelves as tall as their first; a full atlas starts again, its plates asked for anew. */
  add(images: PlateImage[]) {
    const { gl, shelf } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    for (const { id, bitmap, ratio } of images) {
      const { width, height } = bitmap;
      if (shelf.x + width + 1 > atlasSize.width) {
        shelf.x = 0;
        shelf.y += shelf.h + 1;
        shelf.h = 0;
      }
      if (shelf.y + height > atlasSize.height) {
        this.images.clear();
        this.wanted.clear();
        Object.assign(shelf, { x: 0, y: 0, h: 0 });
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, shelf.x, shelf.y, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
        this.images.set(id, { x: shelf.x, y: shelf.y, w: width / ratio, h: height / ratio, pw: width, ph: height });
        shelf.x += width + 1;
        shelf.h = Math.max(shelf.h, height);
      }
      bitmap.close();
    }
    this.version++;
  }

  /** The plates to show: those new fade in, those no longer among them out. */
  show(plates: Plate[]) {
    const now = this.fades.now();
    const { seen } = this;
    let changed = false;
    const turn = (key: string, plate: Plate, shown: boolean) => {
      const one = seen.get(key);
      if (one?.shown === shown && one.plate.id === plate.id) return;
      const at = one?.shown === shown ? one.at : this.fades.turned(shown, one ? this.fades.opacity(one.shown, one.at, now) : 0, now);
      seen.set(key, { plate, shown, at });
      this.until = Math.max(this.until, shown ? at + this.fades.length : at);
      changed = true;
    };
    const wanted = new Map(plates.map((plate) => [plate.key, plate]));
    for (const [key, { plate, shown, at }] of seen) {
      if (wanted.has(key)) continue;
      if (shown) turn(key, plate, false);
      else if (now >= at) changed = seen.delete(key);
    }
    for (const [key, plate] of wanted) turn(key, plate, true);
    if (changed) this.build();
  }

  /** Six vertices a plate: its place on the world; the corner from there (CSS pixels); where that lies in the atlas; its fade. */
  private build() {
    const data: number[] = [];
    for (const { plate, shown, at: time } of this.seen.values()) {
      const { id, x, y } = plate;
      const image = this.images.get(id);
      if (!image) continue;
      const at = worldParts(x, y);
      for (let c = 0; c < 12; c += 2) {
        const cx = quadCorners[c];
        const cy = quadCorners[c + 1];
        data.push(...at, (cx * image.w) / 2, (cy * image.h) / 2, image.x + (cx > 0 ? image.pw : 0), image.y + (cy > 0 ? image.ph : 0), shown ? 1 : 0, time);
      }
    }
    this.quads.set(new Float32Array(data));
  }

  /** `resting`: the map is still, so plates lie on whole device pixels. Says whether any is still fading. */
  draw(camera: Camera, px: Px, resting: boolean) {
    if (!this.quads.count) return false;
    const now = this.fades.now();
    const { gl } = this;
    const { program, uniforms } = this.program;
    gl.useProgram(program);
    setPlaces(gl, this.program, camera, px);
    bindTexture(gl, 0, this.atlas, uniforms.u_icons);
    gl.uniform2f(uniforms.u_atlas_size, atlasSize.width, atlasSize.height);
    gl.uniform2f(uniforms.u_snap, resting ? gl.drawingBufferWidth : 0, gl.drawingBufferHeight);
    this.fades.set(gl, uniforms.u_clock, now);
    this.quads.draw();
    return now < this.until;
  }
}
