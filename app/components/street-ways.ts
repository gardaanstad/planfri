/**
 * The streets themselves, on the page: which one lies under the pointer,
 * where a plan is crossed, the ways a section is read off. The tiles come packed (street-source.ts), and the ways of one are
 * taken out the first time something asks about a place in it: taking out
 * every tile's as it came held the page some 40 ms each on a phone.
 */
import type { Point } from "../lib/data";
import { drawnLine, isLaid } from "../lib/map-drawing/lines";
import { laneOffsets } from "../lib/street";
import { roadBeside } from "../lib/street-cut";
import { type StreetLine, extentOf, isCrossing } from "../lib/street-geometry";
import { type W, metresPerWorld, nearest, pointOf, worldOf } from "../lib/street-line";
import { streetZoom } from "../lib/street-look";
import { readStreets } from "../lib/street-pack";
import { type Laying, goneRoads, laid } from "../lib/street-replaced";
import type { StreetNet } from "../lib/street-net";
import { type LaidPlans, StreetStore } from "../lib/street-store";
import { packedTileUrl, type StreetWay, tileKey, tileWorld } from "../lib/street-tiles";
import type { StreetTilePlace } from "./street-maker";
import { streetSource, tilesOf } from "./street-source";

/** How far to the side of a plan's press the street it takes the place of may lie, in metres. */
const underPlan = 25;

/** How many stretches of plans the roads round are kept of. */
const netsKept = 24;
/** The tile a place in world pixels is in. */
const tileAt = ([x, y]: W) => tileKey(Math.floor(x / tileWorld), Math.floor(y / tileWorld));

class StreetWays {
  /** The ways of the tiles something has asked about. */
  private store = new StreetStore();
  private showing = new Map<symbol, readonly Laying[]>();
  private plans: readonly Laying[] = [];
  /** Each of them as it lies on the ground, by what it's laid out from: the same goes on as it is, for its tiles to stand and nothing to be worked out again. */
  private lying = new Map<string, LaidPlans>();
  /** All of them, to be pressed there. */
  private ground: LaidPlans = [];

  /**
   * The plans a map shows (none: it's gone, or shows today's): what of
   * today's streets they take the place of is left out. Two maps at once,
   * one taking over from the other, show the same.
   */
  replace(id: symbol, shown: readonly Laying[] | null) {
    if (shown) this.showing.set(id, shown);
    else this.showing.delete(id);
    const plans = [...this.showing.values()].at(-1) ?? [];
    if (plans === this.plans) return;
    const before = this.lying;
    const now = new Map(plans.map((plan) => [JSON.stringify(plan), plan] as const).map(([key, plan]) => [key, before.get(key) ?? laid([plan])]));
    this.plans = plans;
    const changed = [...[...before].filter(([key]) => !now.has(key)), ...[...now].filter(([key]) => !before.has(key))].flatMap(([, those]) => those);
    if (!changed.length) return;
    this.lying = now;
    this.ground = [...now.values()].flat();
    this.store.replace(this.ground);
    streetSource.plan(plans, changed.map(({ box }) => box), goneRoads(plans));
  }

  /** The ways of tiles the page no longer keeps go, once there are some. */
  private letGo() {
    if (this.lookedAt === streetSource.read) return;
    this.lookedAt = streetSource.read;
    this.store.drop([...this.store.keys()].filter((key) => streetSource.bytesOf(key) === undefined));
  }
  private lookedAt = -1;

  /** The ways of the tiles round a place taken out of what came, those that have. */
  private take(at: W, reach: number) {
    this.letGo();
    const keys = tilesOf([at[0] - reach, at[1] - reach, at[0] + reach, at[1] + reach]).map(({ x, y }) => tileKey(x, y));
    for (const key of keys) {
      const bytes = streetSource.bytesOf(key);
      if (bytes && !this.store.has(key)) this.store.take(key, readStreets(bytes));
    }
    return keys;
  }

  /** The ways round a place, of the tiles that have come: a tile holds those some way past its edge too. */
  *linesAt(at: W, metres = 40): Generator<StreetLine> {
    const seen = new Set<number>();
    for (const key of this.take(at, metres / metresPerWorld(pointOf(at)[0])))
      for (const id of this.store.idsIn(key)) {
        const line = seen.has(id) ? undefined : this.store.lines.get(id);
        seen.add(id);
        if (line) yield line;
      }
  }

  /** A way by its id, where it passes a place. */
  lineAt(id: number, at: W) {
    this.take(at, 0);
    return this.store.lines.get(id);
  }

  /** Where the roads by some places meet, `metres` off at most, of the tiles that have come: those alone, for what crosses a plan. Kept for the last few, as a plan's strips are dragged. */
  netRound(places: readonly W[], metres: number) {
    const key = [this.comeRound(places), metres, ...places].join(" ");
    let net = this.nets.get(key);
    if (!net) this.nets.set(key, (net = this.netMade(places, metres)));
    if (this.nets.size > netsKept) this.nets.delete(this.nets.keys().next().value!);
    return net;
  }
  private nets = new Map<string, StreetNet>();
  private netMade(places: readonly W[], metres: number) {
    const store = new StreetStore(this.ground);
    const reach = metres / metresPerWorld(pointOf(places[0])[0]);
    const near = ({ tags, line }: StreetWay) => {
      if (!tags.highway || /^(footway|cycleway|path|steps|pedestrian)$/.test(tags.highway)) return false;
      const [west, north, east, south] = extentOf(line.flatMap((degrees, i) => (i % 2 ? [] : [worldOf([degrees, line[i + 1]])])));
      return places.some(([x, y]) => x > west - reach && x < east + reach && y > north - reach && y < south + reach);
    };
    for (const key of new Set(places.map(tileAt))) {
      const bytes = streetSource.bytesOf(key);
      if (bytes) store.take(key, { ways: readStreets(bytes).ways.filter(near), trees: [] });
    }
    // And the roads projects have drawn there.
    for (const [i, { drawn, box: [west, north, east, south] }] of this.ground.entries()) {
      if (!drawn || drawn.road.kind === "path" || isLaid(drawn.road) || !places.some(([x, y]) => x > west - reach && x < east + reach && y > north - reach && y < south + reach)) continue;
      const line = drawnLine(drawn.road, -1 - i, drawn.status);
      if (line) store.net.add(line);
    }
    return store.net;
  }
  /** Which of the tiles some places are in are wanted, and have come: what's worked out of the streets there stands till this changes. */
  comeRound(points: readonly W[]) {
    const come = [...new Set(points.map(tileAt))].flatMap((key) => {
      const bytes = streetSource.bytesOf(key);
      return bytes === undefined ? [] : bytes ? key : `${key}?`;
    });
    // And by what other plans take the place of.
    return come.length ? `${come.join()} ${streetSource.plansRound}` : "";
  }

  /** Whether a plan takes a way's place there. */
  hidesAt(line: StreetLine, along: number) {
    return this.store.net.hides(line, along);
  }

  /**
   * The street drawn under a point (world pixels) at a zoom: of the ways
   * whose strips reach it, within `slack` CSS pixels, one it lies on
   * itself before one it's only near, a road before a path, then the
   * nearest middle line. Crossings, drawn only as their stripes, never. On
   * a plan laid out there, the street it takes the place of, though that
   * isn't drawn: whichever still is comes first.
   */
  streetAt(at: W, zoom: number, slack = 3): StreetLine | undefined {
    if (zoom < streetZoom.from) return undefined;
    const scale = 2 ** zoom;
    const planned = Boolean(this.planAt(at));
    let best: { line: StreetLine; rank: number; distance: number } | undefined;
    // The widest street reaches some 30 m from its line, and the slack past it.
    for (const line of this.linesAt(at, 40 + (slack / scale) * metresPerWorld(pointOf(at)[0]))) {
      if (isCrossing(line) || !line.lanes.length) continue;
      const near = nearest(line, at);
      const hidden = this.hidesAt(line, near.along);
      if (hidden && !planned) continue;
      const strips = laneOffsets(line.lanes, line.centre);
      const left = strips[0].from;
      const right = strips[strips.length - 1].to;
      // A plan is pressed anywhere on it, however narrow today's street under it is.
      const slackMetres = hidden && line.road ? underPlan : slack / scale / line.perMetre;
      const inside = near.offset >= left && near.offset <= right && near.beyond <= 0;
      if (!inside && !(near.offset >= left - slackMetres && near.offset <= right + slackMetres && near.beyond <= slackMetres)) continue;
      // One in a tunnel only where there's none over it, and of those a plan takes the place of its road.
      const rank = (hidden ? 4 + (line.road ? 0 : 4) : 0) + (inside ? 0 : 2) + (line.road ? 0 : 1) + (line.tunnel ? 12 : 0);
      const distance = Math.abs(near.offset) + near.beyond;
      if (!best || rank < best.rank || (rank === best.rank && distance < best.distance)) best = { line, rank, distance };
    }
    return best?.line;
  }

  /** The street a way is part of at a place: the road it runs beside as its sidewalk or the like, or the way itself. */
  streetOf(line: StreetLine, at: W): StreetLine {
    return line.road ? line : (roadBeside(this.linesAt(at), line, at) ?? line);
  }

  /** The planned layout laid on the ground at a place, if any. */
  planAt(at: W) {
    return this.ground.find(({ reach, ground }) => {
      if (!reach) return false;
      const foot = nearest(ground, at);
      return foot.beyond <= 0 && foot.offset >= reach[0] && foot.offset <= reach[1];
    });
  }

  /** The ways in the tiles round some places, read as needed, for a section read off the map. */
  async around(points: readonly Point[], metres: number): Promise<StreetLine[]> {
    const places = new Map<string, StreetTilePlace>();
    for (const point of points) {
      const at = worldOf(point);
      const reach = metres / metresPerWorld(point[0]);
      for (const { x, y } of tilesOf([at[0] - reach, at[1] - reach, at[0] + reach, at[1] + reach])) places.set(tileKey(x, y), { key: tileKey(x, y), x, y });
    }
    const queue = [...places.values()];
    const came = new Map<string, Uint8Array>();
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (let place = queue.shift(); place; place = queue.shift()) {
          const bytes = streetSource.bytesOf(place.key) ?? (await tileBytes(place));
          if (bytes) came.set(place.key, bytes);
        }
      }),
    );
    if (!came.size && places.size) throw new Error("OpenStreetMap svarer ikke akkurat nå.");
    const ids = new Set<number>();
    for (const [key, bytes] of came) {
      this.store.take(key, readStreets(bytes));
      for (const id of this.store.idsIn(key)) ids.add(id);
    }
    const lines = [...ids].flatMap((id) => this.store.lines.get(id) ?? []);
    // What no map shows isn't kept: whoever asked holds the ways.
    this.store.drop([...came.keys()].filter((key) => streetSource.bytesOf(key) === undefined));
    return lines;
  }
}

/** A tile as it comes, asked for by the page itself; none where it can't be had. */
async function tileBytes({ x, y }: StreetTilePlace) {
  const response = await fetch(packedTileUrl(x, y)).catch(() => null);
  return response?.ok ? new Uint8Array(await response.arrayBuffer()) : null;
}

/** The page's one. */
export const streetWays = new StreetWays();

/**
 * The ways round some places, as a section read off the map
 * needs them: their tiles and those within `metres` of them read (or as
 * kept), whether the map draws them or not. Rejects only where OpenStreetMap answered for
 * none of them.
 */
export const streetsAround = (points: readonly Point[], metres = 60) => streetWays.around(points, metres);
