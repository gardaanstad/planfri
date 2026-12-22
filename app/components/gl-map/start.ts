/**
 * The renderer started on a canvas, in a worker (worker.ts) or on the
 * page's own thread (engine.ts): what it needs read, in the order that has
 * the map up soonest, and what it's told meanwhile held for it.
 */
import { atlasFile, bakeVersion, type Manifest, type Tone } from "../../lib/baked-tiles";
import { early } from "../../lib/early";
import { type Camera, keyOf } from "./camera";
import type { Command } from "./commands";
import { type Drawn, GlRenderer } from "./renderer";
import { fetchBakedTile } from "./sources";
import { tilesOf } from "./tiles";
import type { TransitHeard } from "./transit/layer";

/**
 * A file of the baked map's, read whole, asked for again after a failure
 * (twice at most), past the cache.
 */
async function read<T>(url: string, body: (response: Response) => Promise<T>, tries = 3): Promise<T> {
  try {
    // On the page's thread, what its head asked for already.
    const response = await (tries < 3 ? fetch(url, { cache: "no-cache" }) : early(url));
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return await body(response);
  } catch (error) {
    if (tries <= 1) throw error;
    await new Promise((resolve) => setTimeout(resolve, 200));
    return read(url, body, tries - 1);
  }
}

/** What the baked overview opens with: its manifest, its letters, and the opening view's tiles, by name, as they come. */
export type BaseFiles = { manifest: Manifest; atlas: Promise<ImageBitmap>; tiles: Map<string, Promise<ArrayBuffer | null>> };

/** Reads them: the tiles are asked for as soon as the manifest says which there are. */
async function openBase(base: string, camera: Camera): Promise<BaseFiles> {
  // Read as bytes, not as a blob: Chromium fails a blob read of a response
  // the page's preload of it (server/production.ts) is still bringing in,
  // as that comes in ("Failed to fetch"), and the atlas then came again
  // over the network: on a phone, the map's code is often in first.
  const atlas = read(`${base}${atlasFile}`, (response) =>
    response.arrayBuffer().then((bytes) => createImageBitmap(new Blob([bytes]), { premultiplyAlpha: "none", colorSpaceConversion: "none" })),
  );
  // Failing is heard of where it's waited for.
  atlas.catch(() => {});
  const manifest = await read(`${base}manifest.json`, (response) => response.json() as Promise<Manifest>);
  // A worktree's, from before the code was changed.
  if (manifest.version !== bakeVersion) throw new Error("The overview was baked by other code: bun scripts/bake.ts");
  const baked = new Set(manifest.tiles);
  const { first } = tilesOf(manifest, camera);
  const names = first.map(keyOf).filter((name) => baked.has(name));
  const tiles = new Map(names.map((name) => [name, fetchBakedTile(`${base}tiles/${name}.pft`)]));
  for (const tile of tiles.values()) tile.catch(() => {});
  return { manifest, atlas, tiles };
}

/** What a renderer is started on; `base` is where the baked base map is served, null for none (the specs' builds). */
export type Opening = { canvas: HTMLCanvasElement | OffscreenCanvas; base: string | null; tone: Tone; camera: Camera; dpr: number };

/** What whoever started it hears. */
export type Heard = {
  /** It draws from now; `streets`, whether the street map past the baked overview too. */
  onReady: (streets: boolean) => void;
  /** It can't, or can no more: no WebGL2, no base map served, its context lost. */
  onError: (error: unknown) => void;
  /** Something new can be drawn. */
  onChange: () => void;
  /** Road plates' images are needed ("plates" brings them). */
  onPlates: (ids: string[]) => void;
  /** The transit layer's drawn, or its names are placed anew. */
  onTransit: (message: TransitHeard) => void;
};

export class Started {
  private renderer: GlRenderer | null = null;
  /** What it was told before there was a renderer. */
  private held: Command[] = [];
  private gone = false;

  constructor(opening: Opening, private heard: Heard) {
    this.open(opening).catch((error) => this.end(error));
  }

  private async open({ canvas, base, tone, camera, dpr }: Opening) {
    // The tiles asked for before the context is made: in Chromium a worker's
    // waits for the page's thread, which is busy hydrating as the map starts,
    // and the network needn't.
    const files = base ? await openBase(base, camera) : null;
    if (this.gone) return;
    // Throws where there's no WebGL2.
    const renderer = new GlRenderer(canvas, base, this.heard, () => this.end("WebGL context lost"));
    this.renderer = renderer;
    for (const command of [{ type: "tone", tone }, { type: "size", camera, dpr }, ...this.held.splice(0)] satisfies Command[]) renderer.tell(command);
    await renderer.init(files);
    if (this.gone) return;
    // The view's other tiles asked for at once, before any frame is drawn.
    renderer.prefetch();
    this.heard.onReady(renderer.streetsDrawn);
  }

  private end(error: unknown) {
    if (this.gone) return;
    this.gone = true;
    this.renderer = null;
    this.heard.onError(error);
  }

  tell(command: Command) {
    if (this.renderer) this.renderer.tell(command);
    else if (!this.gone) this.held.push(command);
  }

  /** Draws a frame, if it can yet. */
  draw(): Drawn | null {
    return this.renderer?.ready ? this.renderer.draw() : null;
  }
  /** Draws the vehicles alone, over the map as it stands (`GlRenderer.glide`). */
  glide(): number | null {
    return this.renderer?.glide() ?? null;
  }
  get ready() {
    return Boolean(this.renderer?.ready);
  }

  destroy() {
    this.gone = true;
    this.renderer?.destroy();
    this.renderer = null;
  }
}
