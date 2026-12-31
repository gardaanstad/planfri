/**
 * The transit layer in the renderer: it reads its own files, makes and
 * places everything itself, and is only told how it stands (`TransitShow`):
 * the tone, which view (or the network at rest, part of the map), the year,
 * the lines to bring out, the picked and hovered stations. The page's thread neither reads the network to draw it nor
 * places a name, so the map moves as freely with it as without.
 *
 * Lines (lines.ts) go under the base map's labels, stations and names
 * (marks.ts, placed by places.ts, lettered by letters.ts) over them, and the
 * live vehicles (vehicles.ts), which the page places, over all. Its code
 * comes with the first `show` (renderer.ts).
 */
import { streetZoom } from "../../../lib/street-look";
import { ladderAt, speedModes, textOn, type TransitHistory, type TransitMode, type TransitRailways } from "../../../lib/transit";
import { paperRgb, transitDashes, transitPalette, type TransitTone, buildingDashes, quietMarks, quietStrength, speedQuietStrength } from "../../../lib/transit-look";
import { type Corridor, cutAlong, readConstruction, readCorridors, readFar, readHistory, readRailways, readSpeeds, readStations, type StationPoint, stationsOn, type Stretch } from "../../../lib/transit-network";
import { loadNetworkIndex, type TransitNetworkIndex } from "../../../lib/transit-index";
import { type Camera, cornerOf } from "../camera";
import type { GroundDashes } from "../dashes";
import type { Fades } from "../fades";
import { bindTexture, compile, newTexture, type Program, type Px } from "../gl";
import type { Mark } from "../label-layer";
import { underNames } from "../sizes";
import { Letters } from "./letters";
import { type DrawnLine, Lines, type LinesLook, rgbOf } from "./lines";
import {
  badgesFrom,
  badgeSpacing,
  casing,
  freshPaint,
  freshYears,
  frequencyPaint,
  frequencyWidth,
  laterIn,
  markPalette,
  modesIn,
  openCasing,
  openWidth,
  outlineGap,
  outlineWidth,
  pillScale,
  pillThicknessAt,
  platesFrom,
  plateSpacing,
  railwaysFrom,
  railwaySpacing,
  railwaysUntil,
  restCloseIn,
  restPaint,
  restStrength,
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
  /** The map is near enough for all of it: until then, only the railways as they're drawn far out are read. */
  near: boolean;
  /** The year it's shown as it was, or will be, in; null today. */
  year: number | null;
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
  /** The open project's track, drawn whole over the network while no line is brought out, its stations named; else outlined round those that are. */
  opened: TransitShow["track"];
  /** All the track finished projects made, outlined: its pieces as `track`'s, and what they're of, to tell them from others. */
  made: { of: string; pieces: [id: number, from: number, to: number][]; color: string } | null;
  /** The projects' names, written on the map among the others at rest; `of` tells one set from another. */
  titles: { of: string; names: ProjectTitle[] } | null;
  /** The open project: its name alone is on the map, and what the others made steps back. */
  open: string | null;
};

/** A project's name, as a station's is told. */
export type ProjectTitle = StationPoint & { project: string };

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
const thisYear = () => new Date().getFullYear();
/** Up to this zoom lines are drawn plainer. */
const farUntil = 10;
/** The one strand of a line at rest: its colour is its mode's (`restPaint`). */
const atRest: DrawnLine["strands"] = [{ at: 0, color: "#000000" }];
/** Up to this one, the railways at rest are drawn from their file for far out (transit-history.ts's `farDetail`). */
const drawnFarUntil = 8.5;

/** A project's track shown, or the last, going out, and since when it has been so. */
type Shown = { is: NonNullable<TransitShow["track"]>; shown: boolean; at: number } | null;

type Programs = { lines: Program; box: Program; letter: Program };

/** What it reads, kept for the visit: turned off and on again, it's drawn from the same. */
const once = <T>(read: () => Promise<T>) => {
  let kept: Promise<T> | null = null;
  return () => (kept ??= read());
};
const files = { corridors: once(readCorridors), stations: once(readStations), speeds: once(readSpeeds), construction: once(readConstruction), railways: once(readRailways), history: once(readHistory), far: once(readFar) };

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
  /** The year shown, on its way from another since `at`. */
  private years = { to: thisYear(), from: thisYear(), at: -1e9 };
  private history: TransitHistory | null = null;
  /** The railways as they're drawn far out, and when they came: they fade in over the map's first view. */
  private far: { lines: DrawnLine[]; at: number } | null = null;
  private opening = false;
  /** The project's track marked, and the open one's. */
  private track: Shown = null;
  private opened: Shown = null;
  /** The open project's stations and their names, by id. */
  private stationsOf: { id: string; ids: Set<number> } | null = null;
  /** Lines are brought out, or on their way back: not only a project's stations. */
  private bringing = false;
  /** Since when there's track to outline: it fades in as it's first found. */
  private madeAt: number | null = null;
  private states: WebGLTexture;
  /** Room for every feature's, by its id. */
  private stateData = new Uint16Array(1024);
  private gone = false;
  /** Counts up as what the base map's labels keep clear of changes. */
  version = 0;
  /** The projects' groups and dots, which names keep clear of, and how many times they've changed. */
  private around: { marks: readonly Mark[]; version: number } = { marks: [], version: 0 };
  setAround(marks: readonly Mark[]) {
    this.around = { marks, version: this.around.version + 1 };
  }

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
    void files.far().then((railways) => {
      if (this.gone) return;
      this.far = { lines: railways.map(({ opened, closed, points }) => ({ id: 0, mode: "rail", way: wayOf(points), strands: atRest, opened, closed: closed || undefined })), at: this.fades.now() };
      this.onChange();
    });
  }

  private async open() {
    const [corridors, { stations, names }, index, letters, history] = await Promise.all([
      files.corridors(),
      files.stations(),
      loadNetworkIndex().catch(() => null),
      Letters.on(this.gl),
      // Without it, all there is today shows in every year.
      files.history().catch(() => null),
    ]);
    if (this.gone) return;
    this.index = index;
    this.history = history;
    if (history) for (const station of [...stations, ...names]) station.opened = history.stations[station.id];
    // How many lines call at each, to name the busiest first.
    const calls = new Map<number, number>();
    for (const features of index?.lines.values() ?? []) for (const id of features.keys()) calls.set(id, (calls.get(id) ?? 0) + 1);
    this.read = { corridors, stations, names, calls, letters, grid: new LineGrid(corridors) };
    this.marks = new Marks(this.gl, this.programs, letters, stations, this.fades, this.roomFor(corridors, stations, names));
    this.lettered();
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

  /** Room for every feature's state, and one more for the projects' names; says which that is. */
  private roomFor(...features: { id: number }[][]) {
    this.titleId = features.flat().reduce((most, { id }) => Math.max(most, id), 0) + 1;
    this.stateData = new Uint16Array(1024 * Math.ceil((this.titleId + 1) / 1024));
    return this.titleId;
  }
  private titleId = 0;

  /** The network at rest: part of the map, which stays as it is around it. */
  get atRest() {
    return this.stands?.view === "rest" && !this.turning;
  }
  /** How much of the railways it draws at a zoom, 0 to 1, for the base map's own to give way. */
  covers(zoom: number) {
    if (!this.stands || !(this.far || this.read)) return 0;
    return this.shows(this.stands.view, "rail", zoom, this.stands.hidden);
  }
  /** Another year than this that it shows, or null. */
  get away() {
    return this.atRest ? this.stands!.year : null;
  }

  /** How it stands from now. */
  show(next: TransitShow) {
    const before = this.stands;
    this.stands = next;
    // A corridor drawn as one line has its vehicles on it, not on strands.
    collapseVehicleStrands(next.view !== "lines");
    if (next.near && !this.opening) {
      this.opening = true;
      void this.open();
    }
    if (before && before.view !== next.view) this.turning = { from: before.view, at: this.fades.now() };
    const now = this.fades.now();
    if (!next.made) this.madeAt = null;
    else this.madeAt ??= now;
    const year = next.year ?? thisYear();
    if (year !== this.years.to) this.years = { to: year, from: before ? this.year(now) : year, at: now };
    this.track = this.turned(this.track, next.track, now);
    this.opened = this.turned(this.opened, next.opened, now);
    if (next.view === "speeds" && !this.speeds)
      void files.speeds().then((speeds) => {
        this.speeds = speeds;
        this.replace();
      });
    this.setStates();
  }

  /** A project's track as the page has it now: a new one comes in, one let go of goes out. */
  private turned(before: Shown, next: TransitShow["track"], now: number): Shown {
    if (next && next.id !== before?.is.id) return { is: next, shown: true, at: this.fades.turned(true, 0, now) };
    if (!before || before.shown === Boolean(next)) return before;
    return { is: before.is, shown: !before.shown, at: this.fades.turned(!before.shown, this.fades.opacity(before.shown, before.at, now), now) };
  }

  /** The stations the open project's track runs through, while it's that which is brought out rather than lines. */
  private openStations(): Set<number> | null {
    const { stands, read } = this;
    if (!stands?.opened || stands.lines?.length || !read) return null;
    const { id, pieces } = stands.opened;
    if (this.stationsOf?.id !== id) this.stationsOf = { id, ids: new Set(stationsOn([...read.stations, ...read.names], read.corridors, pieces).map((station) => station.id)) };
    return this.stationsOf.ids;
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
    if (lit) this.bringing = true;
    // An open project's track is drawn over the network: of that, its stations alone are brought out.
    const own = this.openStations();
    if (own) {
      this.bringing = false;
      lit = true;
      for (const id of own) data[id] |= 1;
      data[this.titleId] |= 1;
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

  /**
   * Lines were on their way in or out as they were last drawn (the year's, or
   * the railways' far out, just read): another frame is to follow. Told as
   * they're drawn, so that the last one always has them whole.
   */
  private coming = false;

  /** The year shown now, on its way to the one chosen: lines come in and go as it passes them. */
  private year(now = this.fades.now()) {
    const { to, from, at } = this.years;
    return from + (to - from) * Math.min(1, (now - at) / this.fades.length);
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
    const corridors = this.read?.corridors ?? [];
    const name = `${view}${far ? "-far" : ""}`;
    // Far out, and until the rest is read, from the file made for it.
    if (view === "rest" && this.far && (zoom < drawnFarUntil || !this.read)) return this.set("far", () => this.far!.lines);
    if (!this.read) return null;
    if (view === "rest")
      return this.set(name, () => wholeCorridors(this.stretches(), plain).map(({ id, mode, way, opened, closed }) => ({ id, mode, way, strands: atRest, opened, closed })));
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

  /** The network at rest: each corridor one line, in stretches that opened at a time, and the track the network hasn't. */
  private stretches(): Corridor[] {
    const byCorridor = new Map<number, [from: number, to: number, year: number][]>();
    for (const [id, from, to, year] of this.history?.opened ?? []) {
      const own = byCorridor.get(id);
      if (own) own.push([from, to, year]);
      else byCorridor.set(id, [[from, to, year]]);
    }
    const one = { shift: 0, strands: [{ at: 0, color: "#000000", lines: [] }], badge: null, trips: 0, joints: null };
    const lines: Corridor[] = [];
    for (const [opened, closed, points, , , mode] of this.history?.others ?? []) lines.push({ ...one, id: 0, mode, points, box: [0, 0, 0, 0], section: null, opened, closed: closed || undefined });
    for (const { id, mode, points, box, section } of this.read!.corridors) {
      const add = (from: number, to: number, opened?: number) => to > from && lines.push({ ...one, id, mode, points: points.slice(from * 2, to * 2 + 2), box, section, opened });
      let at = 0;
      for (const [from, to, year] of (byCorridor.get(id) ?? []).sort((a, b) => a[0] - b[0])) {
        add(at, from);
        add(from, to, year);
        at = to;
      }
      add(at, points.length / 2 - 1);
    }
    return lines;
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
    const rest = view === "rest";
    const edge = ladderAt(casing, camera.zoom) * (rest ? 0.6 : 1);
    const lines = view === "lines";
    return {
      width: (mode, zoom) => strandWidth(view, mode, zoom),
      spacing: (mode) => strandSpacing(view, mode, camera.zoom),
      edge: (mode) => (mode === "ferry" ? 0 : edge),
      shows: (mode) => this.shows(view, mode, camera.zoom, hidden) * (rest ? restCloseIn(mode, camera.zoom) : 1),
      one: (mode) => (rest ? rgbOf(restPaint[tone][mode]) : lines && palette.one[mode] ? rgbOf(palette.one[mode]!) : null),
      dashes: (mode) => (lines ? transitDashes[mode] : undefined),
      edgeColor: rgbOf(palette.casing),
      paper: paperRgb[tone].map((c) => c / 255) as [number, number, number],
      keep: quiet && !rest ? (lines ? quietStrength : speedQuietStrength) : 1,
      lift: lines && tone === "dark" ? 0.42 : 0,
      dim,
      opacity,
      // Only at rest is it any year's but this one's.
      year: rest ? this.year() : thisYear(),
      // In years to come, what's new are projects, drawn as such.
      fresh: rest && this.stands!.year !== null && this.stands!.year < thisYear() ? { color: rgbOf(freshPaint[tone]), years: freshYears } : null,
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
    if (!stands || (!read && stands.view !== "rest")) return;
    const now = this.fades.now();
    const dim = this.dim(now);
    const arrived = this.far ? Math.min(1, (now - this.far.at) / (2 * this.fades.length)) : 1;
    const outlined = this.madeAt === null ? 1 : Math.min(1, (now - this.madeAt) / this.fades.length);
    this.coming = arrived < 1 || outlined < 1 || now - this.years.at < this.fades.length;
    gl.useProgram(this.programs.lines.program);
    this.useStates(this.programs.lines);
    // With projects on the map, they're those, as any other.
    if (this.building?.length && stands.view !== "rest" && !stands.quiet) {
      const { view, tone, building } = stands;
      const lines = view === "speeds" ? `building ${tone}` : "building";
      const set = this.set(`${lines}`, () => this.building!.map(({ mode, points, speed }) => ({ id: 0, mode, way: wayOf(points), strands: [{ at: 0, color: view === "speeds" ? speedPaint(tone, speed) : building }] })));
      const look = this.look("speeds", camera, 1, dim);
      set.draw(camera, px, dpr, dashes, { ...look, dashes: () => buildingDashes, keep: 1 });
    }
    this.drawMade(camera, px, dpr, dashes, outlined * (1 - 0.6 * Math.max(dim, stands.open !== null ? 1 : 0)));
    this.drawTrack(camera, px, dpr, dashes, now);
    if (stands.view !== "rest") this.drawRound(camera, px, dpr, dashes, now);
    // As the view changes, the one going fades out under the one coming.
    const { turning } = this;
    const turned = turning ? Math.min(1, (now - turning.at) / this.fades.length) : arrived;
    const coming = this.linesOf(stands.view, stands.tone, camera.zoom);
    if (turning && (turned < 1 || !coming)) this.linesOf(turning.from, stands.tone, camera.zoom)?.draw(camera, px, dpr, dashes, this.look(turning.from, camera, coming ? 1 - turned : 1, dim));
    else this.turning = null;
    if (stands.view === "rest") {
      // The network stays as it is, a step back, and what's brought out lies over it in its own colours.
      coming?.draw(camera, px, dpr, dashes, { ...this.look("rest", camera, turned, 0), keep: (1 - 0.45 * dim) * (stands.year === null ? ladderAt(restStrength, camera.zoom) : 1) });
      this.drawRound(camera, px, dpr, dashes, now);
      if (dim > 0 && this.bringing) this.linesOf("lines", stands.tone, camera.zoom)?.draw(camera, px, dpr, dashes, { ...this.look("lines", camera, turned, dim), keep: 1, litOnly: true });
    } else coming?.draw(camera, px, dpr, dashes, this.look(stands.view, camera, turned, dim));
    this.drawOpened(camera, px, dpr, dashes, now);
    if (!this.told && read) {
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
    const set = this.set(`track ${track.is.id} ${whole}`, () => this.under(track.is.pieces, whole));
    const color = rgbOf(track.is.color);
    const paper = paperRgb[tone].map((c) => c / 255);
    const pale = color.map((c, i) => paper[i] + (c - paper[i]) * trackFill[tone]) as [number, number, number];
    const look: LinesLook = { ...this.look(view, camera, opacity, 0), shows: () => 1, fresh: null };
    const margin = ladderAt(trackMargin, zoom);
    // Each opaque but for its fade, so where its pieces meet doesn't show.
    set.draw(camera, px, dpr, dashes, { ...look, edge: () => margin + ladderAt(trackEdge, zoom), edgeColor: color });
    set.draw(camera, px, dpr, dashes, { ...look, edge: () => margin, edgeColor: pale });
  }

  /** How much of the open project's track shows. */
  private openOpacity(now: number) {
    const { opened, stands, read } = this;
    if (!opened || !stands || !read) return 0;
    const opacity = this.fades.opacity(opened.shown, opened.at, now);
    if (opacity <= 0 && !opened.shown) this.opened = null;
    return opacity;
  }

  /** The open project's track, whole: one line in its status's colour over the network, the map's tone about it. */
  private drawOpened(camera: Camera, px: Px, dpr: number, dashes: GroundDashes, now: number) {
    const opacity = this.openOpacity(now);
    if (!opacity || !this.opened || this.stands!.lines?.length) return;
    const { is } = this.opened;
    const { tone, view } = this.stands!;
    const { zoom } = camera;
    const set = this.set(`open ${is.id}`, () => this.under(is.pieces, false));
    const width = (mode: TransitMode) => Math.max(ladderAt(openWidth, zoom), strandWidth(view, mode, zoom) + 1);
    const look: LinesLook = { ...this.look(view, camera, opacity, 0), shows: () => 1, fresh: null, width: () => 0 };
    // Past its own outline at rest, which it takes the place of.
    const about = (mode: TransitMode) => Math.max(width(mode) + ladderAt(openCasing, zoom), strandWidth("rest", mode, zoom) + 2 * (ladderAt(outlineGap, zoom) + ladderAt(outlineWidth, zoom)) + 0.5);
    set.draw(camera, px, dpr, dashes, { ...look, edge: about, edgeColor: rgbOf(transitPalette[tone].casing) });
    set.draw(camera, px, dpr, dashes, { ...look, edge: width, edgeColor: rgbOf(is.color) });
  }

  /** While lines are brought out, the open project's track is a thin outline round them, as at rest. */
  private drawRound(camera: Camera, px: Px, dpr: number, dashes: GroundDashes, now: number) {
    const opacity = this.openOpacity(now);
    if (!opacity || !this.opened || !this.stands!.lines?.length) return;
    const { is } = this.opened;
    const { tone, view } = this.stands!;
    const { zoom } = camera;
    const lines = view === "lines" || view === "rest";
    const brought = this.stands!.lines!;
    const set = this.set(`round ${is.id} ${lines} ${brought.join()}`, () => this.under(is.pieces, lines, brought));
    const look: LinesLook = { ...this.look(lines ? "lines" : view, camera, opacity, 0), shows: () => 1, fresh: null };
    const room = 2 * ladderAt(outlineGap, zoom) + ladderAt(casing, zoom);
    set.draw(camera, px, dpr, dashes, { ...look, edge: () => room + 2 * ladderAt(outlineWidth, zoom), edgeColor: rgbOf(is.color) });
    set.draw(camera, px, dpr, dashes, { ...look, edge: () => room, edgeColor: rgbOf(transitPalette[tone].casing) });
  }

  /** Pieces of the network as a band under its lines: as wide as they are, side by side (`whole`; those of `lines` alone, if they're there), or as one down their middle. */
  private under(pieces: readonly (readonly [id: number, from: number, to: number])[], whole: boolean, lines?: readonly string[]): DrawnLine[] {
    const byId = new Map(this.read!.corridors.map((corridor) => [corridor.id, corridor]));
    return pieces.flatMap(([id, from, to]) => {
      const corridor = byId.get(id);
      const points = corridor ? cutAlong(corridor.points, from, to) : [];
      if (!corridor || points.length <= 2) return [];
      const own = whole && lines ? corridor.strands.filter((strand) => strand.lines.some((line) => lines.includes(line))).map(({ at }) => at) : [];
      const band = own.length ? { across: Math.max(...own) - Math.min(...own) + 1, at: (Math.max(...own) + Math.min(...own)) / 2 } : { across: whole ? corridor.strands.length : 1, at: corridor.shift };
      return [{ id: 0, mode: corridor.mode, way: wayOf(points), strands: [], band }];
    });
  }

  /** At rest, the track finished projects made, outlined in their status's colour a little off its lines: there's something to read there. Brought forward, the lines' own colours are what's read. */
  private drawMade(camera: Camera, px: Px, dpr: number, dashes: GroundDashes, opacity: number) {
    const { stands, read } = this;
    if (!stands?.made || underNames(camera.zoom) || !read || stands.view !== "rest") return;
    const { view, made, tone } = stands;
    const set = this.set(`made ${made.of}`, () => this.under(made.pieces, false));
    const look: LinesLook = { ...this.look(view, camera, opacity, 0), fresh: null };
    const room = 2 * ladderAt(outlineGap, camera.zoom);
    // The outline whole, then the map's tone within it, so that where pieces meet there's none across.
    set.draw(camera, px, dpr, dashes, { ...look, edge: () => room + 2 * ladderAt(outlineWidth, camera.zoom), edgeColor: rgbOf(made.color) });
    set.draw(camera, px, dpr, dashes, { ...look, edge: () => room, edgeColor: rgbOf(transitPalette[tone].casing) });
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
    // Lines brought out name their stations before the rest, as an open project does.
    const lines = this.index && stands.lines?.length ? stands.lines : null;
    const look = [zoom, stands.view, stands.tone, stands.hidden.join(), lines?.join(), lines && stands.codes?.join(), !lines && stands.opened?.id, stands.year, stands.titles?.of, stands.open, this.around.version].join(" ");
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
    // At rest, a city's name lies over its railways, as over its roads.
    // What's brought out over them, they keep off, and leave its stations' names to it.
    this.keepClear = [...marks.marks, ...this.lineMarks(marks.around, zoom)];
    this.named = new Set(marks.names);
    this.brought = new Set(stands.view === "rest" && (lines || this.openStations()) ? marks.names : []);
    this.titles = new Set(marks.titles);
  }

  /** Shows the squares' names and badges, and tells the page which names they are. */
  private showPlaced(placings: Placing<Badge>[], zoom: number) {
    const placing = { names: placings.flatMap(({ names }) => names), badges: placings.flatMap(({ badges }) => badges) };
    this.marks!.show(placing, zoom, this.fades.now());
    const names = new Float32Array(placing.names.length * 5);
    placing.names.forEach(({ name, x, y }, i) => names.set([name.station.id, x, y, name.width / 2, name.height / 2], i * 5));
    this.heard({ type: "names", names });
  }

  /** What the base map's labels keep clear of: the stations, what's placed, and the lines; and the names on the map already, which it leaves to them, the stations' and the projects'. */
  keepClear: Mark[] = [];
  named: Set<string> = new Set();
  titles: Set<string> = new Set();
  /** Of the stations' names, those written out for what's brought out at rest: the map's own of the same place give way. */
  brought: Set<string> = new Set();

  /** The lines names keep clear of, and half as wide as they are: all of them brought forward, at rest those brought out. */
  private broad(zoom: number): { points: readonly number[]; half: number }[] {
    const { view, hidden, lines, opened } = this.stands!;
    const { corridors } = this.read!;
    const halfOf = ({ mode, strands }: Corridor, as: TransitView) => (strandWidth(as, mode, zoom) + (as === "lines" ? strands.length - 1 : 0) * strandSpacing(as, mode, zoom)) / 2 + 1;
    if (view !== "rest") return corridors.flatMap((corridor) => (this.shows(view, corridor.mode, zoom + 0.5, hidden) ? { points: corridor.points, half: halfOf(corridor, view) } : []));
    if (lines?.length) {
      const lit = this.litOf(lines);
      return corridors.flatMap((corridor) => (lit.has(corridor.id) ? { points: corridor.points, half: halfOf(corridor, "lines") + 1 } : []));
    }
    if (!opened) return [];
    const byId = new Map(corridors.map((corridor) => [corridor.id, corridor]));
    return opened.pieces.map(([id, from, to]) => ({ points: cutAlong(byId.get(id)?.points ?? [], from, to), half: (ladderAt(openWidth, zoom) + ladderAt(openCasing, zoom)) / 2 }));
  }
  /** The features of some lines. */
  private litOf(lines: readonly string[]) {
    return new Set(lines.flatMap((line) => [...(this.index?.lines.get(line)?.keys() ?? [])]));
  }

  /** Boxes along the lines about the view, as wide as they are. */
  private lineMarks([x0, y0, x1, y1]: readonly number[], zoom: number): Mark[] {
    // At the step's end, as close as it gets before they're placed again.
    const apart = 14 / 2 ** (zoom + 0.5);
    const out: Mark[] = [];
    for (const { points, half } of this.broad(zoom)) {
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
    const stands = this.stands!;
    const later = laterIn(view);
    // At rest a line's small stops are named once there's room between them.
    const namesLater = later + (view === "rest" ? 1.25 : 0);
    const shown = (mode: TransitMode) => this.shows(view, mode, zoom, hidden) >= 1;
    const lines = view === "lines";
    // What's named alone: the stations of the lines brought out, or of the open project.
    const lit = brought ? this.litOf(brought) : this.openStations();
    // At rest, lines brought out lie side by side over the map's one.
    const bundled = ({ id }: { id: number }) => lines || (view === "rest" && Boolean(brought) && lit!.has(id));
    const asDrawn = (station: StationPoint) => (bundled(station) ? station : { ...station, strands: 1, shift: 0 });
    const open = new Set(brought || !lit ? [] : stands.opened!.pieces.map(([id]) => id));
    // At rest the base map names today's stations, among its other places, but for a line's brought out.
    const toPlace: NameToPlace[] = (view === "rest" && stands.year === null && !lit ? [] : names)
      // Brought out, a line's or a project's stations are named two steps sooner, and the others not at all.
      .filter(({ id, mode, from, opened = 0 }) => (lit ? lit.has(id) && zoom >= from - 2.5 : shown(mode) && zoom >= from + namesLater && opened <= (stands.year ?? opened)))
      .map((station) => ({ station, first: Boolean(lit), calls: calls.get(station.id) ?? 0, ...this.marks!.measure(station, zoom) }));
    // The projects', but while a line is brought out.
    for (const station of (view === "rest" && !brought && stands.titles?.names) || [])
      if (zoom >= station.from && (stands.open === null || station.project === stands.open)) toPlace.push({ station, first: false, calls: station.title!.first, ...this.marks!.measure(station, zoom) });
    return {
      zoom,
      stations: stations.filter(({ from, mode }) => zoom >= from + later && shown(mode)).map(asDrawn),
      pill: ({ mode, rank, title }) => title ? { spacing: 0, thickness: Math.max(title.room, zoom >= streetZoom.whole ? (title.across ?? 0) * 2 ** zoom : 0) } : ({ spacing: strandSpacing("lines", mode, zoom), thickness: pillThicknessAt(mode, zoom, view) * pillScale(rank) }),
      names: toPlace.map((name) => ({ ...name, station: asDrawn(name.station) })),
      marks: this.around.marks,
      // At rest, lines go unnamed but for those brought out: the map says what they are as they're pointed at.
      badges: view === "rest" ? (brought ? this.badges(zoom, letters, tone, corridors, shown, lit!) : []) : [
        ...(view === "speeds" ? this.plates(zoom, letters, tone) : view === "frequency" ? this.frequencies(zoom, letters, tone) : this.badges(zoom, letters, tone, corridors, shown, lit)),
        ...(lit ? [] : this.railwayNames(zoom, letters, tone, corridors, shown)),
      ],
      lines: grid,
      halfWidth: (line) => {
        const { id, mode, strands } = corridors[line];
        if (open.has(id)) return ladderAt(openWidth, zoom) / 2;
        if (bundled({ id })) return (strandWidth("lines", mode, zoom) + (strands.length - 1) * strandSpacing("lines", mode, zoom)) / 2;
        if (!shown(mode) || mode === "ferry") return 0;
        return strandWidth(view, mode, zoom) / 2;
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
    const now = this.fades.now();
    if (!stands || !marks) return this.coming;
    const dim = this.dim(now);
    const fading = marks.draw(
      camera,
      px,
      dpr,
      {
        view: stands.view,
        shows: (mode) => this.shows(stands.view, mode, camera.zoom, stands.hidden),
        dim,
        year: stands.view === "rest" ? this.year(now) : thisYear(),
        quiet: stands.quiet ? quietMarks : 1,
      },
      this.useStates,
    );
    const dimming = now - this.dimming.at < this.fades.length;
    // The rest is back: what was brought out needn't stay lit.
    if (!dimming && !this.dimming.to && this.litBefore.length) {
      this.litBefore = [];
      this.litBits.clear();
      this.bringing = false;
      this.dimming.from = 0;
      this.setStates();
    }
    const marking = [this.track, this.opened].some((one) => one && this.fades.opacity(one.shown, one.at, now) !== Number(one.shown));
    return fading || dimming || this.coming || this.placing || Boolean(this.turning) || marking;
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
