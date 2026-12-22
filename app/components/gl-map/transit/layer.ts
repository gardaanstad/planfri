/**
 * The transit layer in the renderer: it reads its own files, makes and
 * places everything itself, and is only told how it stands (`TransitShow`):
 * the tone, which view, the lines to bring out, the picked and hovered
 * stations. The page's thread neither reads the network to draw it nor
 * places a name, so the map moves as freely with it as without.
 *
 * Lines (lines.ts) go under the base map's labels, stations and names
 * (marks.ts, placed by places.ts, lettered by letters.ts) over them, and the
 * live vehicles (vehicles.ts), which the page places, over all. Its code
 * comes with the first `show` (renderer.ts).
 */
import { ladderAt, speedModes, textOn, type TransitMode, type TransitRailways } from "../../../lib/transit";
import { paperRgb, transitDashes, transitPalette, type TransitTone, buildingDashes, quietMarks, quietStrength, speedQuietStrength } from "../../../lib/transit-look";
import { type Corridor, cutAlong, readConstruction, readCorridors, readRailways, readSpeeds, readStations, type StationPoint, type Stretch } from "../../../lib/transit-network";
import { loadNetworkIndex, type TransitNetworkIndex } from "../../../lib/transit-index";
import { type Camera, cornerOf } from "../camera";
import type { GroundDashes } from "../dashes";
import type { Fades } from "../fades";
import { bindTexture, compile, newTexture, type Program, type Px } from "../gl";
import type { Mark } from "../label-layer";
import { Letters } from "./letters";
import { type DrawnLine, Lines, type LinesLook, rgbOf } from "./lines";
import {
  badgesFrom,
  badgeSpacing,
  casing,
  frequencyPaint,
  frequencyWidth,
  markPalette,
  modeOrder,
  modesIn,
  pillScale,
  pillThicknessAt,
  platesFrom,
  plateSpacing,
  railwaysFrom,
  railwaySpacing,
  railwaysUntil,
  showsFrom,
  speedPaint,
  strandSpacing,
  strandWidth,
  trackEdge,
  trackFill,
  trackMargin,
  tripsAnHour,
  type TransitView,
} from "./look";
import { type Badge, hoveredBit, lineBadge, Marks, pickedBit, plate, tag } from "./marks";
import { cellsAbout, LineGrid, type NameToPlace, place, type Placing, stepOf } from "./places";
import * as shaders from "./shaders";
import { Vehicles, type VehiclesShow } from "./vehicles";
import { plainer, wayOf, wholeCorridors } from "./whole";
import { collapseVehicleStrands } from "../../transit-vehicle-glide";

/** How the layer stands, as the page tells it. */
export type TransitShow = {
  tone: TransitTone;
  view: TransitView;
  /** Modes left out. */
  hidden: TransitMode[];
  /** Projects share the map: the network steps back. */
  quiet: boolean;
  /** Lines brought out (Entur's ids), the rest faded back. */
  lines: string[] | null;
  /** Their codes, which their corridors' badges are down to. */
  codes: string[] | null;
  /** The picked stations' stop places, and the one under the pointer. */
  picked: string[];
  hovered: string | null;
  /** What railways being built are drawn in, but for the speed view. */
  building: string;
  /** A project's track, marked under its lines: each corridor's id and how far along it from and to, in the project's colour. */
  track: { id: string; pieces: [id: number, from: number, to: number][]; color: string } | null;
};

/** What the page hears of it: that it's drawn; and the names on the map at a step, for the pointer: `id, x, y, half width, half height` for each, from their stations. */
export type TransitHeard = { type: "drawn" } | { type: "names"; names: Float32Array };

type Read = {
  corridors: Corridor[];
  stations: StationPoint[];
  names: StationPoint[];
  /** How many lines call at each station, by its name's id. */
  calls: Map<number, number>;
  letters: Letters;
  grid: LineGrid;
};
/** Up to this zoom lines are drawn plainer. */
const farUntil = 10;

type Programs = { lines: Program; box: Program; letter: Program };

/** What it reads, kept for the visit: turned off and on again, it's drawn from the same. */
const once = <T>(read: () => Promise<T>) => {
  let kept: Promise<T> | null = null;
  return () => (kept ??= read());
};
const files = { corridors: once(readCorridors), stations: once(readStations), speeds: once(readSpeeds), construction: once(readConstruction), railways: once(readRailways) };

export class TransitLayer {
  private stands: TransitShow | null = null;
  private programs: Programs;
  private read: Read | null = null;
  private marks: Marks | null = null;
  private index: TransitNetworkIndex | null = null;
  private speeds: Stretch[] | null = null;
  private building: Stretch[] | null = null;
  private railways: TransitRailways | null = null;
  /** The sets of lines made, by what they're of and the tone they're coloured for. */
  private sets = new Map<string, Lines>();
  private placings = new Map<string, Placing<Badge>>();
  private placedFor = "";
  /** Some of the step's squares are still to be placed. */
  private placing = false;
  /** The view coming in, and the one going out, by when the change began. */
  private turning: { from: TransitView; at: number } | null = null;
  /** How far the rest is faded back while lines are brought out: on its way from `from` since `at`. */
  private dimming = { to: 0, from: 0, at: -1e9 };
  /** The project's track marked, or the last, going out, and since when it has been so. */
  private track: { is: NonNullable<TransitShow["track"]>; shown: boolean; at: number } | null = null;
  private states: WebGLTexture;
  /** Room for every feature's, by its id. */
  private stateData = new Uint16Array(1024);
  private gone = false;
  /** Counts up as what the base map's labels keep clear of changes. */
  version = 0;

  constructor(
    private gl: WebGL2RenderingContext,
    private fades: Fades,
    private heard: (message: TransitHeard) => void,
    private onChange: () => void,
  ) {
    const making = [
      compile(gl, shaders.linesVertex, shaders.linesFragment),
      compile(gl, shaders.boxVertex, shaders.boxFragment),
      compile(gl, shaders.letterVertex, shaders.letterFragment),
    ];
    const [lines, box, letter] = making.map((make) => make());
    this.programs = { lines, box, letter };
    this.states = newTexture(gl, false);
    this.putStates();
    void this.open();
  }

  private async open() {
    const [corridors, { stations, names }, index, letters] = await Promise.all([files.corridors(), files.stations(), loadNetworkIndex().catch(() => null), Letters.on(this.gl)]);
    if (this.gone) return;
    this.index = index;
    // How many lines call at each, to name the busiest first.
    const calls = new Map<number, number>();
    for (const features of index?.lines.values() ?? []) for (const id of features.keys()) calls.set(id, (calls.get(id) ?? 0) + 1);
    this.read = { corridors, stations, names, calls, letters, grid: new LineGrid(corridors) };
    this.marks = new Marks(this.gl, this.programs, letters, stations, this.fades);
    this.lettered();
    const last = [...corridors, ...stations, ...names].reduce((most, { id }) => Math.max(most, id), 0);
    this.stateData = new Uint16Array(1024 * Math.ceil((last + 1) / 1024));
    this.setStates();
    this.onChange();
    void files.railways().then((railways) => {
      this.railways = railways;
      this.replace();
    });
    void files.construction().then((building) => {
      this.building = building;
      this.onChange();
    });
  }

  /** How it stands from now. */
  show(next: TransitShow) {
    const before = this.stands;
    this.stands = next;
    // A corridor drawn as one line has its vehicles on it, not on strands.
    collapseVehicleStrands(next.view !== "lines");
    if (before && before.view !== next.view) this.turning = { from: before.view, at: this.fades.now() };
    const { track } = this;
    const now = this.fades.now();
    if (next.track && next.track.id !== track?.is.id) this.track = { is: next.track, shown: true, at: this.fades.turned(true, 0, now) };
    else if (track && track.shown !== Boolean(next.track)) this.track = { is: track.is, shown: !track.shown, at: this.fades.turned(!track.shown, this.fades.opacity(track.shown, track.at, now), now) };
    if (next.view === "speeds" && !this.speeds)
      void files.speeds().then((speeds) => {
        this.speeds = speeds;
        this.replace();
      });
    this.setStates();
  }

  /** More to place is in: every step's is worked out anew. */
  private replace() {
    this.placings.clear();
    this.measured = null;
    this.placedFor = "";
    this.onChange();
  }

  // -------------------------------------------------------------------------
  // What's brought out, picked or under the pointer: bits by feature.

  private setStates() {
    const { stands, index, read } = this;
    if (!stands || !read) return;
    const data = this.stateData.fill(0);
    let lit = false;
    // The views that draw a corridor whole have no line of it to bring out, but for its corridors.
    for (const line of stands.lines ?? [])
      for (const [id, bits] of index?.lines.get(line) ?? []) {
        data[id] |= bits & 255 || 1;
        lit = true;
      }
    const mark = (stop: string, bit: number) => {
      for (const id of index?.stations.get(stop) ?? []) data[id] |= bit;
    };
    for (const stop of stands.picked) mark(stop, pickedBit);
    if (stands.hovered) mark(stands.hovered, hoveredBit);
    this.dimTo(lit ? 1 : 0);
    // Let go, what was brought out stays lit until the rest is back.
    if (!lit && this.dimming.from > 0) for (const id of this.litBefore) data[id] |= this.litBits.get(id) ?? 0;
    if (lit) {
      this.litBits = new Map();
      for (let id = 0; id < data.length; id++) if (data[id] & 255) this.litBits.set(id, data[id] & 255);
      this.litBefore = [...this.litBits.keys()];
    }
    this.putStates();
  }
  private litBefore: number[] = [];
  private litBits = new Map<number, number>();

  private putStates() {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.states);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16UI, 1024, this.stateData.length / 1024, 0, gl.RED_INTEGER, gl.UNSIGNED_SHORT, this.stateData);
  }

  private dimTo(to: number) {
    const { dimming } = this;
    if (dimming.to === to) return;
    this.dimming = { to, from: this.dim(), at: this.fades.now() };
  }
  private dim(now = this.fades.now()) {
    const { to, from, at } = this.dimming;
    const passed = Math.min(1, (now - at) / this.fades.length);
    return from + (to - from) * passed * (2 - passed);
  }

  // -------------------------------------------------------------------------
  // The lines.

  /** A set of lines, made once for each of what it's coloured by. */
  private set(key: string, lines: () => DrawnLine[], weaves?: (mode: TransitMode) => boolean) {
    let set = this.sets.get(key);
    if (!set) {
      // The other tone's isn't needed at once: made again if it is.
      for (const [other, old] of this.sets)
        if (other.split(" ")[0] === key.split(" ")[0]) {
          old.destroy();
          this.sets.delete(other);
        }
      this.sets.set(key, (set = new Lines(this.gl, this.programs.lines, lines(), weaves)));
    }
    return set;
  }

  private linesOf(view: TransitView, tone: TransitTone, zoom: number): Lines | null {
    // Far out, without the bends that show only closer in: a tenth of the points.
    const far = zoom < farUntil;
    const plain = far ? (points: readonly number[]) => plainer(points, 0.3 / 2 ** farUntil) : null;
    const { corridors } = this.read!;
    const name = `${view}${far ? "-far" : ""}`;
    if (view === "lines")
      return this.set(
        name,
        () => wholeCorridors(corridors, plain).map(({ id, mode, strands, way, places }) => ({ id, mode, way, strands: strands.map(({ color }, i) => ({ color, at: far ? i - (strands.length - 1) / 2 : places[i] })) })),
        // The rest are of one colour each, or dashed.
        (mode) => !transitPalette[tone].one[mode] && mode !== "ferry" && mode !== "cable",
      );
    if (view === "frequency")
      return this.set(`${name} ${tone}`, () =>
        // Rarest first, so where they cross the busiest is whole.
        wholeCorridors(corridors.filter(({ mode }) => speedModes.includes(mode)).map((corridor) => ({ ...corridor, joints: null })), plain)
          .sort((a, b) => a.trips - b.trips)
          .map(({ id, mode, way, trips }) => ({ id, mode, way, strands: [{ at: 0, color: frequencyPaint(tone, trips) }], weight: frequencyWidth(tripsAnHour(trips)) })),
      );
    if (!this.speeds) return null;
    return this.set(`${name} ${tone}`, () =>
      this.speeds!.map(({ mode, points, speed, section }) => ({ id: this.corridorOf(section), mode, way: wayOf(plain ? plain(points) : points), strands: [{ at: 0, color: speedPaint(tone, speed) }] })),
    );
  }

  /** A corridor a stretch lies on, by its entry in sections.json: its pieces are one corridor's, their lines the same. */
  private corridorOf(section: number | null) {
    if (!this.bySection) this.bySection = new Map(this.read!.corridors.map(({ section, id }) => [section, id]));
    return section === null ? 0 : (this.bySection.get(section) ?? 0);
  }
  private bySection: Map<number | null, number> | null = null;

  private look(view: TransitView, camera: Camera, opacity: number, dim: number): LinesLook {
    const { tone, quiet, hidden } = this.stands!;
    const palette = transitPalette[tone];
    const edge = ladderAt(casing, camera.zoom);
    const lines = view === "lines";
    return {
      width: (mode, zoom) => strandWidth(view, mode, zoom),
      spacing: (mode) => strandSpacing(view, mode, camera.zoom),
      edge: (mode) => (mode === "ferry" ? 0 : edge),
      shows: (mode) => this.shows(view, mode, camera.zoom, hidden),
      one: (mode) => (lines && palette.one[mode] ? rgbOf(palette.one[mode]!) : null),
      dashes: (mode) => (lines ? transitDashes[mode] : undefined),
      edgeColor: rgbOf(palette.casing),
      paper: paperRgb[tone].map((c) => c / 255) as [number, number, number],
      keep: quiet ? (lines ? quietStrength : speedQuietStrength) : 1,
      lift: lines && tone === "dark" ? 0.42 : 0,
      dim,
      opacity,
    };
  }

  /** How much of a mode shows at a zoom: coming in over half a step. */
  private shows(view: TransitView, mode: TransitMode, zoom: number, hidden: TransitMode[]) {
    if (hidden.includes(mode) || !modesIn(view).includes(mode)) return 0;
    return Math.max(0, Math.min(1, (zoom - showsFrom[mode]) * 2.5 + 1));
  }

  /** Draws the lines: over the base map's shapes, under its labels. */
  drawLines(camera: Camera, px: Px, dpr: number, dashes: GroundDashes) {
    const { stands, read, gl } = this;
    if (!stands || !read) return;
    const now = this.fades.now();
    const dim = this.dim(now);
    gl.useProgram(this.programs.lines.program);
    this.useStates(this.programs.lines);
    if (this.building?.length) {
      const { view, tone, building } = stands;
      const lines = view === "speeds" ? `building ${tone}` : "building";
      const set = this.set(`${lines}`, () => this.building!.map(({ mode, points, speed }) => ({ id: 0, mode, way: wayOf(points), strands: [{ at: 0, color: view === "speeds" ? speedPaint(tone, speed) : building }] })));
      const look = this.look("speeds", camera, 1, dim);
      set.draw(camera, px, dpr, dashes, { ...look, dashes: () => buildingDashes, keep: 1 });
    }
    this.drawTrack(camera, px, dpr, dashes, now);
    // As the view changes, the one going fades out under the one coming.
    const { turning } = this;
    const turned = turning ? Math.min(1, (now - turning.at) / this.fades.length) : 1;
    const coming = this.linesOf(stands.view, stands.tone, camera.zoom);
    if (turning && (turned < 1 || !coming)) this.linesOf(turning.from, stands.tone, camera.zoom)?.draw(camera, px, dpr, dashes, this.look(turning.from, camera, coming ? 1 - turned : 1, dim));
    else this.turning = null;
    coming?.draw(camera, px, dpr, dashes, this.look(stands.view, camera, turned, dim));
    if (!this.told) {
      this.told = true;
      this.heard({ type: "drawn" });
    }
  }
  private told = false;

  /** A project's track, in its colour under the lines on it: an edge, and a paler fill within. Says whether it's on its way in or out. */
  private drawTrack(camera: Camera, px: Px, dpr: number, dashes: GroundDashes, now: number) {
    const { track, stands, read } = this;
    if (!track || !stands || !read) return;
    const opacity = this.fades.opacity(track.shown, track.at, now);
    if (opacity <= 0 && !track.shown) return void (this.track = null);
    const { tone, view } = stands;
    const whole = view === "lines";
    const { zoom } = camera;
    const set = this.set(`track ${track.is.id} ${whole}`, () => {
      const byId = new Map(read.corridors.map((corridor) => [corridor.id, corridor]));
      return track.is.pieces.flatMap(([id, from, to]) => {
        const corridor = byId.get(id);
        const points = corridor ? cutAlong(corridor.points, from, to) : [];
        return corridor && points.length > 2 ? [{ id: 0, mode: corridor.mode, way: wayOf(points), strands: [], band: { across: whole ? corridor.strands.length : 1, at: whole ? corridor.shift : 0 } }] : [];
      });
    });
    const color = rgbOf(track.is.color);
    const paper = paperRgb[tone].map((c) => c / 255);
    const pale = color.map((c, i) => paper[i] + (c - paper[i]) * trackFill[tone]) as [number, number, number];
    const look: LinesLook = { ...this.look(view, camera, opacity, 0), shows: () => 1 };
    const margin = ladderAt(trackMargin, zoom);
    // Each opaque but for its fade, so where its pieces meet doesn't show.
    set.draw(camera, px, dpr, dashes, { ...look, edge: () => margin + ladderAt(trackEdge, zoom), edgeColor: color });
    set.draw(camera, px, dpr, dashes, { ...look, edge: () => margin, edgeColor: pale });
  }

  private useStates = ({ uniforms }: Program) => bindTexture(this.gl, 5, this.states, uniforms.u_states);

  // -------------------------------------------------------------------------
  // The stations, names and badges.

  /** Places the step's names and badges, and writes out those about the view, before the base map's labels are placed around them. */
  update(camera: Camera) {
    const { stands, read, marks } = this;
    if (!stands || !read || !marks) return;
    const zoom = Math.max(4, Math.min(19, stepOf(camera.zoom)));
    marks.setLook(stands.tone, stands.view);
    // Lines brought out name their stations before the rest.
    const lines = this.index && stands.lines?.length ? stands.lines : null;
    const look = [zoom, stands.view, stands.tone, stands.hidden.join(), lines?.join(), lines && stands.codes?.join()].join(" ");
    // The view and half of one around it, as they're written out (marks.ts).
    const { left, top, scale } = cornerOf(camera);
    const [w, h] = [camera.width, camera.height];
    const cells = cellsAbout([(left - w / 2) / scale, (top - h / 2) / scale, (left + w * 1.5) / scale, (top + h * 1.5) / scale], zoom);
    const key = `${look} ${cells.join(" ")}`;
    if (key !== this.placedFor) {
      // As many squares as are gone through and back.
      if (this.placings.size > 200) this.placings.clear();
      // A few milliseconds of a frame at a time: until all are placed, those
      // of the step before stay up.
      const until = performance.now() + 4;
      const placings: Placing<Badge>[] = [];
      for (const cell of cells) {
        const of = `${look} ${cell}`;
        let placing = this.placings.get(of);
        if (!placing) {
          if (performance.now() > until) break;
          this.placings.set(of, (placing = place<Badge>({ ...this.toPlace(look, zoom, lines), cell })));
        }
        placings.push(placing);
      }
      this.placing = placings.length < cells.length;
      if (!this.placing) {
        this.placedFor = key;
        this.showPlaced(placings, zoom);
      }
    } else this.placing = false;
    if (!marks.update(camera)) return;
    this.version++;
    this.keepClear = [...marks.marks, ...this.lineMarks(marks.around, zoom)];
    this.named = new Set(marks.names);
  }

  /** Shows the squares' names and badges, and tells the page which names they are. */
  private showPlaced(placings: Placing<Badge>[], zoom: number) {
    const placing = { names: placings.flatMap(({ names }) => names), badges: placings.flatMap(({ badges }) => badges) };
    this.marks!.show(placing, zoom, this.fades.now());
    const names = new Float32Array(placing.names.length * 5);
    placing.names.forEach(({ name, x, y }, i) => names.set([name.station.id, x, y, name.width / 2, name.height / 2], i * 5));
    this.heard({ type: "names", names });
  }

  /** What the base map's labels keep clear of: the stations, what's placed, and the lines; and the names on the map already, which it leaves to them. */
  keepClear: Mark[] = [];
  named: Set<string> = new Set();

  /** Boxes along the lines about the view, as wide as they are. */
  private lineMarks([x0, y0, x1, y1]: readonly number[], zoom: number): Mark[] {
    const { view, hidden } = this.stands!;
    // At the step's end, as close as it gets before they're placed again.
    const apart = 14 / 2 ** (zoom + 0.5);
    const out: Mark[] = [];
    for (const { mode, strands, points } of this.read!.corridors) {
      if (!this.shows(view, mode, zoom + 0.5, hidden)) continue;
      const half = (strandWidth(view, mode, zoom) + (view === "lines" ? strands.length - 1 : 0) * strandSpacing(view, mode, zoom)) / 2 + 1;
      let next = 0;
      for (let i = 2; i < points.length; i += 2) {
        const [ax, ay, bx, by] = [points[i - 2], points[i - 1], points[i], points[i + 1]];
        const length = Math.hypot(bx - ax, by - ay);
        if (Math.max(ax, bx) < x0 || Math.min(ax, bx) > x1 || Math.max(ay, by) < y0 || Math.min(ay, by) > y1) {
          next = 0;
          continue;
        }
        for (; next < length; next += apart) out.push([ax + ((bx - ax) * next) / length, ay + ((by - ay) * next) / length, -half, -half, half, half]);
        next -= length;
      }
    }
    return out;
  }

  /** All there is to place at a step, measured once for every square of it. */
  private toPlace(look: string, zoom: number, brought: string[] | null) {
    if (this.measured?.look !== look) this.measured = { look, input: this.measure(zoom, brought) };
    return this.measured.input;
  }
  private measured: { look: string; input: Omit<Parameters<typeof place<Badge>>[0], "cell"> } | null = null;

  private measure(zoom: number, brought: string[] | null): Omit<Parameters<typeof place<Badge>>[0], "cell"> {
    const { corridors, stations, names, calls, letters, grid } = this.read!;
    const { view, tone, hidden } = this.stands!;
    const shown = (mode: TransitMode) => this.shows(view, mode, zoom, hidden) >= 1;
    const lines = view === "lines";
    const width = new Map(modeOrder.map((mode) => [mode, { half: strandWidth(view, mode, zoom) / 2, spacing: strandSpacing(view, mode, zoom) }]));
    const lit = new Set<number>();
    for (const line of brought ?? []) for (const id of this.index!.lines.get(line)?.keys() ?? []) lit.add(id);
    const toPlace: NameToPlace[] = names
      // Brought out, a line's stations are named two steps sooner, and the others not at all.
      .filter(({ id, mode, from }) => (brought ? lit.has(id) && zoom >= from - 2.5 : shown(mode) && zoom >= from))
      .map((station) => ({ station, first: Boolean(brought), calls: calls.get(station.id) ?? 0, ...this.marks!.measure(station, zoom) }));
    return {
      zoom,
      stations: stations.filter(({ from, mode }) => zoom >= from && shown(mode)).map((station) => (lines ? station : { ...station, strands: 1, shift: 0 })),
      pill: ({ mode, rank }) => ({ spacing: width.get(mode)!.spacing, thickness: pillThicknessAt(mode, zoom) * pillScale(rank) }),
      names: toPlace.map((name) => (lines ? name : { ...name, station: { ...name.station, strands: 1, shift: 0 } })),
      badges: [
        ...(view === "speeds" ? this.plates(zoom, letters, tone) : view === "frequency" ? this.frequencies(zoom, letters, tone) : this.badges(zoom, letters, tone, corridors, shown, brought ? lit : null)),
        ...(brought ? [] : this.railwayNames(zoom, letters, tone, corridors, shown)),
      ],
      lines: grid,
      halfWidth: (line) => {
        const { mode, strands } = corridors[line];
        if (!shown(mode) || mode === "ferry") return 0;
        const { half, spacing } = width.get(mode)!;
        return half + ((lines ? strands.length - 1 : 0) * spacing) / 2;
      },
    };
  }

  /** The lines' codes along their corridors: of those brought out alone, while any are. */
  private badges(zoom: number, letters: Letters, tone: TransitTone, corridors: Corridor[], shown: (mode: TransitMode) => boolean, brought: Set<number> | null): Badge[] {
    const one = transitPalette[tone].one;
    const codes = brought && new Set(this.stands!.codes);
    return corridors.flatMap((corridor) => {
      const { id, mode, badge, points, box } = corridor;
      if (!badge || zoom < badgesFrom[mode] || !shown(mode) || (brought && !brought.has(id))) return [];
      const chips = codes ? badge.split(",").filter((chip) => codes.has(chip.split("~")[0])) : badge.split(",");
      if (!chips.length) return [];
      return [{ id, key: `${id}`, points, box, spacing: badgeSpacing, ...lineBadge(letters, chips, (hex) => (/^#8a9096$/i.test(hex) ? hex : (one[mode] ?? hex)), textOn) }];
    });
  }

  /** The railways' names, as tags in the trains' colour. */
  private railwayNames(zoom: number, letters: Letters, tone: TransitTone, corridors: Corridor[], shown: (mode: TransitMode) => boolean): Badge[] {
    // Until the trains' codes, or the plates, take over.
    if (!this.railways || zoom < railwaysFrom || zoom >= (this.stands!.view === "lines" ? railwaysUntil : platesFrom.rail) || !shown("rail")) return [];
    const byId = new Map(corridors.map((corridor) => [corridor.id, corridor]));
    const color = transitPalette[tone].one.rail!;
    return this.railways.flatMap(([name, edge, from, to]) => {
      const corridor = byId.get(edge);
      if (!corridor) return [];
      return [{ id: edge, key: `${name} ${edge} ${from}`, points: corridor.points.slice(from * 2, to * 2 + 2), box: corridor.box, spacing: railwaySpacing, ...tag(letters, name, color, markPalette[tone].ground) }];
    });
  }

  private plates(zoom: number, letters: Letters, tone: TransitTone): Badge[] {
    return (this.speeds ?? [])
      .map((stretch, id) => ({ ...stretch, id }))
      .filter(({ mode, plate, speed }) => plate && speed && zoom >= platesFrom[mode] && !this.stands!.hidden.includes(mode))
      .sort((a, b) => b.speed - a.speed)
      .map(({ id, speed, points, box }) => ({ id: 0, key: `${id}`, points, box, spacing: plateSpacing, ...plate(letters, `${speed}`, "km/t", speedPaint(tone, speed), textOn) }));
  }

  private frequencies(zoom: number, letters: Letters, tone: TransitTone): Badge[] {
    return this.read!.corridors
      .filter(({ mode, trips }) => trips && zoom >= platesFrom[mode] && !this.stands!.hidden.includes(mode))
      .sort((a, b) => b.trips - a.trips)
      .map(({ id, trips, points, box }) => ({ id, key: `${id}`, points, box, spacing: plateSpacing * 1.4, ...plate(letters, frequencyLabel(trips), "/t", frequencyPaint(tone, trips), textOn) }));
  }

  /** Draws the stations, badges and names: over the base map's labels. Says whether anything's still on its way. */
  drawMarks(camera: Camera, px: Px, dpr: number) {
    const { stands, marks } = this;
    if (!stands || !marks) return false;
    const now = this.fades.now();
    const dim = this.dim(now);
    const fading = marks.draw(
      camera,
      px,
      dpr,
      {
        view: stands.view,
        shows: (mode) => this.shows(stands.view, mode, camera.zoom, stands.hidden),
        dim,
        quiet: stands.quiet ? quietMarks : 1,
      },
      this.useStates,
    );
    const dimming = now - this.dimming.at < this.fades.length;
    // The rest is back: what was brought out needn't stay lit.
    if (!dimming && !this.dimming.to && this.litBefore.length) {
      this.litBefore = [];
      this.litBits.clear();
      this.dimming.from = 0;
      this.setStates();
    }
    const marking = this.track && this.fades.opacity(this.track.shown, this.track.at, now) !== Number(this.track.shown);
    return fading || dimming || this.placing || Boolean(this.turning) || Boolean(marking);
  }

  // -------------------------------------------------------------------------
  // The live vehicles.

  private vehicles: Vehicles | null = null;

  /** Those there are now, or null while they're hidden. */
  showVehicles(show: VehiclesShow | null) {
    if (!show) {
      this.vehicles?.destroy();
      this.vehicles = null;
      return;
    }
    if (!this.vehicles) {
      this.vehicles = new Vehicles(this.gl, this.onChange);
      this.lettered();
    }
    this.vehicles.show(show);
  }
  /** Their codes are written as the badges are, once there are vehicles and letters both. */
  private lettered() {
    if (this.read) this.vehicles?.write({ ...this.programs, letters: this.read.letters, states: this.useStates, fades: this.fades });
  }
  get vehiclesGlide() {
    return this.vehicles?.gliding ?? false;
  }
  get vehiclesDrawn() {
    return this.vehicles?.drawn ?? 0;
  }
  /** Draws them, over all else; how long until they're to be drawn again (`Vehicles.draw`). */
  drawVehicles(camera: Camera, px: Px, dpr: number) {
    // Half a pixel of the screen's.
    return this.stands ? (this.vehicles?.draw(camera, px, dpr, this.stands.tone, 0.5 / dpr) ?? Infinity) : Infinity;
  }

  destroy() {
    this.gone = true;
    this.vehicles?.destroy();
    this.marks?.destroy();
    this.read?.letters.destroy();
    for (const set of this.sets.values()) set.destroy();
    this.sets.clear();
    this.gl.deleteTexture(this.states);
    for (const { program } of Object.values(this.programs)) this.gl.deleteProgram(program);
  }
}

/** Trips an hour each way in as few figures as tell them apart. */
const frequencyLabel = (trips: number) => {
  const perHour = tripsAnHour(trips);
  return perHour >= 1.5 ? `${Math.round(perHour)}` : perHour >= 0.75 ? "1" : perHour >= 0.35 ? "½" : "<½";
};
