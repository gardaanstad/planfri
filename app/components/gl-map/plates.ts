/**
 * Road plates: placed on the roads in view once the map is still (as
 * road-style.ts places them for MapLibre), their images drawn by the page
 * as they're asked for, at the screen's own pixels: shrunk from others, a
 * number wavered as the map moved. The labels have their say on which show
 * (label-layer.ts).
 */
import type { Tone } from "../../lib/baked-tiles";
import { type GoneRoad, isGone } from "../../lib/street-gone";
import { type NumberedRoad, type PlacedSign, placeSigns, roadSignId } from "../road-style";
import { pointOf, worldOf } from "../map-view";
import { ImageAtlas, type PageImage, pushQuad } from "./atlas";
import type { Camera } from "./camera";
import type { Fades } from "./fades";
import { type Program, type Px, Quads, setPlaces, worldParts } from "./gl";
import type { GpuTile } from "./tiles";

/** A plate that could show: which one it is, whatever the tone; its image and size in CSS pixels, its place on the world (zoom 0's pixels), its rank (main roads first). */
export type Plate = { key: string; id: string; w: number; h: number; x: number; y: number; rank: number };

/** Room kept round a plate, as MapLibre's `icon-padding`. */
export const platePadding = 4;

export class PlateLayer {
  private placed: (PlacedSign & { world: [number, number] })[] = [];
  /** Where each number's plates are, for the next placing to keep them there. */
  private before = new Map<string, GeoJSON.Position[]>();
  /** Images asked for, and those to ask for now. */
  private wanted = new Set<string>();
  private asking: string[] = [];
  private atlas: ImageAtlas;
  private quads: Quads;
  /** Those to be seen: each showing from a time, or gone by one (fades.ts). */
  private seen = new Map<string, { plate: Plate; shown: boolean; at: number }>();
  /** When the last of their fades ends. */
  private until = 0;
  /** When the map came to rest, NaN while it moves: the plates ease onto whole pixels from then. */
  private restedAt = -Infinity;
  /** Counts up as what could show changes. */
  version = 0;
  /** Whether none show: the transit layer is on, whose lines are what's read. */
  set off(off: boolean) {
    if (off === this.none) return;
    this.none = off;
    this.version++;
  }
  private none = false;
  /** Asks the page for plates' images (`add` brings them). */
  onWanted: (ids: string[]) => void = () => {};

  constructor(
    private gl: WebGL2RenderingContext,
    private program: Program,
    private fades: Fades,
    /** Device pixels to a CSS pixel, which their images are drawn at. */
    private ratio: number,
  ) {
    this.atlas = new ImageAtlas(gl, { width: 1024, height: 512 });
    this.quads = new Quads(gl, program, { stride: 40, attributes: { a_world: [4, "FLOAT", 0], a_corner: [2, "FLOAT", 16], a_tex: [2, "FLOAT", 24], a_fade: [2, "FLOAT", 32] } });
  }

  /** The plates for the roads of the tiles drawn, those up before kept where they are; none by a road a plan takes the place of (`gone`). */
  place(drawn: readonly GpuTile[], camera: Camera, gone: readonly GoneRoad[] = []) {
    const roads: NumberedRoad[] = [];
    for (const { key, header } of drawn) {
      const tileWorld = 256 / 2 ** key.z;
      const unit = tileWorld / header.extent;
      for (const road of header.roads ?? [])
        roads.push({
          ref: road.ref,
          roadClass: road.class,
          network: road.network,
          lines: road.lines.flatMap((line) => {
            const out: GeoJSON.Position[][] = [[]];
            for (let i = 0; i < line.length; i += 2) {
              const at: [number, number] = [key.x * tileWorld + line[i] * unit, key.y * tileWorld + line[i + 1] * unit];
              if (gone.length && isGone(road.ref, at, gone)) {
                out.push([]);
                continue;
              }
              const [lat, lng] = pointOf(at);
              out[out.length - 1].push([lng, lat]);
            }
            return out.filter((part) => part.length > 1);
          }),
        });
    }
    this.placed = placeSigns(roads, camera.zoom - 1, this.before).map((sign) => ({ ...sign, world: worldOf([sign.at[1], sign.at[0]]) }));
    this.before = new Map();
    for (const { ref, at } of this.placed) this.before.set(ref, [...(this.before.get(ref) ?? []), at]);
    this.version++;
  }

  /** The plates placed that have their images; those that don't are asked for, together, once this placing is done. */
  ready(tone: Tone): Plate[] {
    const plates: Plate[] = [];
    if (this.none) return plates;
    for (const { ref, abroad, rank, world } of this.placed) {
      const id = roadSignId(tone, abroad, ref);
      const image = this.atlas.get(id);
      if (image) plates.push({ key: `${abroad}|${ref}|${world[0]},${world[1]}`, id, w: image.w, h: image.h, x: world[0], y: world[1], rank });
      else if (!this.wanted.has(id)) {
        this.wanted.add(id);
        if (!this.asking.length) queueMicrotask(() => this.onWanted(this.asking.splice(0)));
        this.asking.push(id);
      }
    }
    return plates;
  }

  /** Images the page drew; those let go of to make room are asked for again. */
  add(images: PageImage[]) {
    // Not one on its way as the screen's ratio changed: it's asked for again.
    if (this.atlas.add(images.filter(({ ratio }) => ratio === this.ratio))) this.wanted.clear();
    this.version++;
  }

  /** The screen has another pixel ratio (the page zoomed, or on another screen): their images are asked for again, for that. */
  setRatio(ratio: number) {
    if (ratio === this.ratio) return;
    this.ratio = ratio;
    this.atlas.clear();
    this.wanted.clear();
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

  private build() {
    const data: number[] = [];
    for (const { plate, shown, at } of this.seen.values()) {
      const image = this.atlas.get(plate.id);
      if (image) pushQuad(data, worldParts(plate.x, plate.y), image, [shown ? 1 : 0, at]);
    }
    this.quads.set(new Float32Array(data));
  }

  /** `resting`: the map is still, so plates come to lie on whole device pixels. Says whether any is still fading, or on its way there. */
  draw(camera: Camera, px: Px, resting: boolean) {
    const now = this.fades.now();
    if (!resting) this.restedAt = NaN;
    else if (Number.isNaN(this.restedAt)) this.restedAt = now;
    if (!this.quads.count) return false;
    const onto = resting ? this.fades.opacity(true, this.restedAt, now) : 0;
    const { gl } = this;
    const { program, uniforms } = this.program;
    gl.useProgram(program);
    setPlaces(gl, this.program, camera, px);
    this.atlas.use(this.program);
    gl.uniform3f(uniforms.u_snap, gl.drawingBufferWidth, gl.drawingBufferHeight, onto);
    this.fades.set(gl, uniforms.u_clock, now);
    this.quads.draw();
    return now < this.until || (resting && onto < 1);
  }
}
