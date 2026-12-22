/** A box on screen or on the world, in pixels: its left, top, right and bottom. */
export type Box = [number, number, number, number];

const cell = 128;

/** Boxes placed, found by the cells of a grid they lie over: whether another has room among them. */
export class BoxGrid {
  private cells = new Map<number, Box[]>();

  free(box: Box) {
    for (let x = Math.floor(box[0] / cell); x <= Math.floor(box[2] / cell); x++)
      for (let y = Math.floor(box[1] / cell); y <= Math.floor(box[3] / cell); y++) {
        const placed = this.cells.get(x * 1_000_003 + y);
        if (!placed) continue;
        for (const other of placed) if (box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1]) return false;
      }
    return true;
  }

  add(box: Box) {
    for (let x = Math.floor(box[0] / cell); x <= Math.floor(box[2] / cell); x++)
      for (let y = Math.floor(box[1] / cell); y <= Math.floor(box[3] / cell); y++) {
        const key = x * 1_000_003 + y;
        const placed = this.cells.get(key);
        if (placed) placed.push(box);
        else this.cells.set(key, [box]);
      }
  }
}
