/**
 * What the page needs of the transit network, read and worked out in a
 * worker of its own (asked by transit-ask.ts): what the pointer finds
 * things in, and the track each project made (lib/transit-projects.ts).
 * Some megabytes read back and gone through, a third of a second of a phone's
 * time or more, for what's asked of it a press at a time. The renderer
 * reads its own (gl-map/transit/layer.ts).
 */
import type { TransitHistory, TransitMode, TransitRailways } from "../lib/transit";
import { type Corridor, readConstruction, readCorridors, readHistory, readRailways, readSpeeds, readStations, type StationPoint, type Stretch } from "../lib/transit-network";
import { type Drawing, type ProjectTrack, trackFinder } from "../lib/transit-projects";
import { snapCorridors } from "../lib/transit-snap";

/** As the page has it: its points a part of one array with the others', handed over whole. */
type Handed<Line> = Omit<Line, "points"> & { points: ArrayLike<number> };
/** A corridor without what only its drawing needs. */
export type PageCorridor = Handed<Omit<Corridor, "badge" | "joints">>;
export type PageStretch = Handed<Stretch>;
/** A stretch of the network by when it opened, there from then until it closed. */
export type Then = { mode: TransitMode; points: ArrayLike<number>; box: readonly number[]; name: string | null; opened: number; closed: number | null };
/** What the pointer finds things in; `then`: the network by when it opened. */
export type PageNetwork = { corridors: PageCorridor[]; stations: StationPoint[]; names: StationPoint[]; building: PageStretch[]; then: Then[]; railways: TransitRailways };

/** What it's asked for, and with what. */
export type TransitAsk = { network: null; speeds: null; tracks: Drawing[] };
export type TransitAnswer = { network: PageNetwork; speeds: PageStretch[]; tracks: (ProjectTrack | null)[] };
export type ToTransit = { [K in keyof TransitAsk]: { id: number; ask: K; of: TransitAsk[K] } }[keyof TransitAsk];
export type FromTransit = { id: number; answer?: TransitAnswer[keyof TransitAnswer]; error?: string };

/** Their points moved to one array, for the page to have without a copy made of each. */
function onOneArray(...lists: { points: ArrayLike<number> }[][]) {
  const items = lists.flat();
  const all = new Float64Array(items.reduce((sum, { points }) => sum + points.length, 0));
  let from = 0;
  for (const item of items) {
    const own = all.subarray(from, (from += item.points.length));
    own.set(item.points);
    item.points = own;
  }
  return all.buffer;
}

const boxOf = (points: ArrayLike<number>) => {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i += 2) {
    box[0] = Math.min(box[0], points[i]);
    box[1] = Math.min(box[1], points[i + 1]);
    box[2] = Math.max(box[2], points[i]);
    box[3] = Math.max(box[3], points[i + 1]);
  }
  return box;
};

function stretchesThen(corridors: Corridor[], { lines, opened, others }: TransitHistory): Then[] {
  const byId = new Map(corridors.map((corridor) => [corridor.id, corridor]));
  return [
    ...opened.flatMap(([id, from, to, year, line]): Then[] => {
      const corridor = byId.get(id);
      if (!corridor) return [];
      const points = corridor.points.slice(from * 2, to * 2 + 2);
      return [{ mode: corridor.mode, points, box: boxOf(points), name: lines[line], opened: year, closed: null }];
    }),
    ...others.map(([opened, closed, points, name, , mode]) => ({ mode, points, box: boxOf(points), name, opened, closed: closed || null })),
  ];
}

let read: Promise<Corridor[]> | null = null;
const corridorsOnce = () => (read ??= readCorridors());
let finder: Promise<ReturnType<typeof trackFinder>> | null = null;

const answers: { [K in keyof TransitAsk]: (of: TransitAsk[K]) => Promise<[TransitAnswer[K], Transferable[]]> } = {
  async network() {
    const [read, { stations, names }, building, history, railways] = await Promise.all([corridorsOnce(), readStations(), readConstruction(), readHistory().catch(() => null), readRailways()]);
    if (history) for (const station of stations) station.opened = history.stations[station.id];
    const corridors = read.map(({ id, mode, shift, strands, points, box, trips, section }): PageCorridor => ({ id, mode, shift, strands, points, box, trips, section }));
    const then = history ? stretchesThen(read, history) : [];
    return [{ corridors, stations, names, building, then, railways }, [onOneArray(corridors, building, then)]];
  },
  async speeds() {
    const speeds = await readSpeeds();
    return [speeds, [onOneArray(speeds)]];
  },
  async tracks(drawings) {
    const { trackOf } = await (finder ??= corridorsOnce().then((corridors) => trackFinder(snapCorridors(corridors))));
    return [drawings.map(trackOf), []];
  },
};

const scope = self as unknown as { postMessage: (message: FromTransit, transfer?: Transferable[]) => void; onmessage: ((event: MessageEvent<ToTransit>) => void) | null };
scope.onmessage = ({ data: { id, ask, of } }) => {
  (answers[ask] as (of: unknown) => Promise<[TransitAnswer[keyof TransitAnswer], Transferable[]]>)(of).then(
    ([answer, transfer]) => scope.postMessage({ id, answer }, transfer),
    (error) => scope.postMessage({ id, error: String(error) }),
  );
};
