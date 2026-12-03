import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { renderPixels } from "next/og";
import sharp from "sharp";
import {
  dateTime,
  formatBudget,
  hasPhoto,
  projectEvents,
  projectPhases,
  projectPlace,
  statuses,
  type Point,
  type Project,
} from "../data";
import {
  heldTrack,
  phaseDate,
  phaseTrack,
  trackPlace,
  trackProgress,
  type TrackPlace,
} from "../phase-track";
import { phaseLabels } from "../project-timeline";
import { shareImageSize, shareImageType, shareStatus, siteName } from "../share";
import { serverNow } from "./clock";
import { readUpload } from "./uploads";

// Read once: the app's own type (IBM Plex Sans; Condensed for headings,
// Mono for figures) and icon. Satori takes no WOFF2, so these are TTFs.
const [regular, semibold, condensed, mono, icon] = await Promise.all([
  readFile(join(process.cwd(), "assets/fonts/IBMPlexSans-Regular.ttf")),
  readFile(join(process.cwd(), "assets/fonts/IBMPlexSans-SemiBold.ttf")),
  readFile(join(process.cwd(), "assets/fonts/IBMPlexSansCondensed-SemiBold.ttf")),
  readFile(join(process.cwd(), "assets/fonts/IBMPlexMono-Medium.ttf")),
  readFile(join(process.cwd(), "app/icon.svg")),
]);
const fonts = [
  { name: "Plex", data: regular, weight: 400 as const, style: "normal" as const },
  { name: "Plex", data: semibold, weight: 600 as const, style: "normal" as const },
  { name: "Condensed", data: condensed, weight: 600 as const, style: "normal" as const },
  { name: "Mono", data: mono, weight: 500 as const, style: "normal" as const },
];
const iconSrc = `data:image/svg+xml;base64,${icon.toString("base64")}`;

// Tokens from globals.css (light): Satori can't read CSS variables. The
// card is paper (`surface`), as the map's land is.
const colors = {
  canvas: "#f7f6f1",
  ink: "#161714",
  inkSoft: "#454643",
  muted: "#4f514a",
  borderStrong: "rgba(22,23,20,0.35)",
  scrim: "#161714",
};
/** The paper, see through: for fades over the map. */
const paper = (alpha: number) => `rgba(247,246,241,${alpha})`;
/** The ink, see through: for the shade under text on a photo. */
const inkShade = (alpha: number) => `rgba(22,23,20,${alpha})`;
/** A status's mark, as `statusTone` draws it: outline, hatched, solid. */
function statusMark(status: Project["status"], size: number) {
  const color = statuses[status].color;
  const hatch = (gap: number) =>
    `repeating-linear-gradient(-45deg, ${color} 0px, ${color} 2px, rgba(0,0,0,0) 2px, rgba(0,0,0,0) ${gap}px)`;
  return {
    width: size,
    height: size,
    border: `3px solid ${color}`,
    ...(status === "completed"
      ? { background: color }
      : status === "construction"
        ? { backgroundImage: hatch(4.5) }
        : status === "planned"
          ? { backgroundImage: hatch(6.5) }
          : {}),
  };
}
const white = (alpha: number) => `rgba(255,255,255,${alpha})`;

const { width, height } = shareImageSize;
const gutter = 64;
// The card is mostly seen about 500 px wide: nothing smaller than this.
const small = 28;
// The phase line runs along the bottom, the text stands above it.
const lineTop = 520;
const textBottom = 470;

/**
 * A project's preview: its cover photo, or its outline, under its name and
 * place, a line of facts, and its phases along the bottom as the project
 * page's timeline draws them. X shows the image alone, so it says it all.
 * A programme without a photo shows its sections' outlines together.
 */
export async function projectImage(
  project: Project,
  headers: HeadersInit,
  sections: Project[] = [],
) {
  const photo = hasPhoto(project) ? await coverPhoto(project.image) : undefined;
  const onPhoto = Boolean(photo);
  // One frame for them all, so a programme's sections keep their places.
  const shapes = sections.length ? sections : [project];
  const placed = fit(shapes.flatMap(drawn));
  const map = photo ? undefined : await basemap(placed);
  const title =
    project.title.length > 90 ? `${project.title.slice(0, 88).trimEnd()}…` : project.title;
  const titleSize = title.length <= 30 ? 68 : title.length <= 60 ? 56 : 46;
  const columnWidth = onPhoto ? 960 : 600;
  return jpeg(
    (
      <div
        style={{
          width,
          height,
          display: "flex",
          position: "relative",
          background: colors.canvas,
          fontFamily: "Plex",
          color: onPhoto ? "#ffffff" : colors.ink,
        }}
      >
        {photo ? (
          <div style={{ position: "absolute", top: 0, left: 0, width, height, display: "flex" }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- Satori draws <img> */}
            <img src={photo} width={width} height={height} alt="" style={{ position: "absolute", top: 0, left: 0 }} />
            <div
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width,
                height,
                // Dark enough under the text on any photo.
                backgroundImage: `linear-gradient(to top, ${inkShade(0.92)} 0%, ${inkShade(0.78)} 34%, ${inkShade(0.3)} 60%, ${inkShade(0)} 80%), linear-gradient(to bottom, ${inkShade(0.45)} 0%, ${inkShade(0)} 20%)`,
              }}
            />
          </div>
        ) : (
          <Outline shapes={shapes} map={map} placed={placed} />
        )}
        <Mark light={onPhoto} />
        <div
          style={{
            position: "absolute",
            left: gutter,
            bottom: height - textBottom,
            width: columnWidth,
            display: "flex",
            flexDirection: "column",
          }}
        >
          <div
            style={{
              fontFamily: "Condensed",
              fontSize: titleSize,
              fontWeight: 600,
              lineHeight: 1.08,
              letterSpacing: "-0.005em",
            }}
          >
            {title}
          </div>
          <div style={{ marginTop: 14, fontSize: 30, color: onPhoto ? white(0.85) : colors.muted }}>
            {projectPlace(project)}
          </div>
          <Facts project={project} onPhoto={onPhoto} />
        </div>
        <Timeline project={project} onPhoto={onPhoto} />
      </div>
    ),
    headers,
  );
}

/**
 * Where it stands, with its status's mark, and its budget when known. Its
 * years are on the timeline below.
 */
function Facts({ project, onPhoto }: { project: Project; onPhoto: boolean }) {
  const facts = [shareStatus(project)];
  if (project.budget) facts.push(formatBudget(project.budget));
  return (
    <div style={{ marginTop: 8, display: "flex", alignItems: "center", fontSize: 30 }}>
      <div style={{ ...statusMark(project.status, 22), marginRight: 14, display: "flex" }} />
      <div style={{ display: "flex", fontWeight: 600 }}>{facts[0]}</div>
      {facts.length > 1 && (
        <div style={{ display: "flex", color: onPhoto ? white(0.85) : colors.inkSoft }}>
          {` · ${facts.slice(1).join(" · ")}`}
        </div>
      )}
    </div>
  );
}

/**
 * The project page's phase line, small: the phases behind it quiet, the one
 * it's in in its status colour, those ahead faint, each a tick across the
 * line, as a drawing's dimension lines are, named in condensed type with
 * its year in mono under it. As on the page, the stretch it's in fills in its
 * colour as far as time has come, when both its ends are dated and "Nå"
 * isn't set by hand. Without Ferdig the line runs on and fades out.
 */
function Timeline({ project, onPhoto }: { project: Project; onPhoto: boolean }) {
  const phases = projectPhases(project);
  const current = phases.indexOf(project.status);
  const open = !phases.includes("completed");
  const fill = lineFill(project, phases, serverNow().getTime());
  const span = width - 2 * gutter;
  // Steps spread evenly; an open line leaves room to run on.
  const step = span / (open ? phases.length - 0.4 : Math.max(phases.length - 1, 1));
  const x = (index: number) => index * step;
  const tone = {
    passed: onPhoto ? white(0.75) : colors.inkSoft,
    ahead: onPhoto ? white(0.4) : colors.borderStrong,
    now: statuses[project.status].color,
  };
  const stateOf = (index: number) =>
    index === current ? "now" : index < current ? "passed" : "ahead";
  const lineY = 12;
  return (
    <div
      style={{
        position: "absolute",
        left: gutter,
        top: lineTop,
        width: span,
        height: 80,
        display: "flex",
      }}
    >
      {phases.map((phase, index) => {
        const last = index === phases.length - 1;
        if (last && !open) return null;
        const from = x(index);
        const to = last ? span : x(index + 1);
        const color =
          last && index === current ? tone.now : index < current ? tone.passed : tone.ahead;
        const line = {
          position: "absolute",
          left: from,
          top: lineY - 2,
          height: 4,
        } as const;
        return [
          <div
            key={`line-${phase}`}
            style={{
              ...line,
              width: to - from,
              ...(last
                ? { backgroundImage: `linear-gradient(to right, ${color} 10%, rgba(0,0,0,0))` }
                : { background: color }),
            }}
          />,
          !(last && index === current) && fill(index) > 0 && (
            <div
              key={`fill-${phase}`}
              style={{ ...line, width: (to - from) * fill(index), background: tone.now }}
            />
          ),
        ];
      })}
      {phases.map((phase, index) => {
        const state = stateOf(index);
        // The phase it's in: a longer, heavier tick in its colour.
        const tall = state === "now" ? 40 : 26;
        const thick = state === "now" ? 6 : 3;
        return (
          <div
            key={`tick-${phase}`}
            style={{
              position: "absolute",
              left: x(index) - thick / 2,
              top: lineY - tall / 2,
              width: thick,
              height: tall,
              background: state === "now" ? tone.now : state === "passed" ? tone.passed : tone.ahead,
            }}
          />
        );
      })}
      {phases.map((phase, index) => {
        const state = stateOf(index);
        const year = phaseDate(project, phase).slice(0, 4);
        const first = index === 0;
        const end = !open && index === phases.length - 1;
        const box = 320;
        return (
          <div
            key={`label-${phase}`}
            style={{
              position: "absolute",
              top: lineY + 30,
              left: first ? 0 : end ? span - box : x(index) - box / 2,
              width: box,
              display: "flex",
              justifyContent: first ? "flex-start" : end ? "flex-end" : "center",
              fontSize: small,
              whiteSpace: "nowrap",
            }}
          >
            <span
              style={{
                display: "flex",
                alignItems: "baseline",
                color:
                  state === "now"
                    ? onPhoto ? "#ffffff" : colors.ink
                    : state === "passed"
                      ? onPhoto ? white(0.85) : colors.inkSoft
                      : onPhoto ? white(0.7) : colors.muted,
              }}
            >
              <span style={{ fontFamily: "Condensed", fontWeight: 600 }}>{phaseLabels[phase]}</span>
              {year && (
                <span style={{ marginLeft: 10, fontFamily: "Mono", fontWeight: 500, fontSize: small - 2 }}>
                  {year}
                </span>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * How much of each stretch the page's timeline fills in the colour of the
 * phase it's in, from 0 to 1, as `PhaseTimeline` works it out: the stretch
 * under way as far as time has come, when both its ends are dated, and on
 * to the latest event that has happened past the phase; set by hand, as far
 * as "Nå" and no further.
 */
function lineFill(project: Project, phases: Project["status"][], now: number) {
  const current = phases.indexOf(project.status);
  const events = projectEvents(project);
  const times = events.map((event) => (event.date ? dateTime(event.date) : now));
  const track = phaseTrack(
    project,
    phases.map((phase) => ({ label: phaseLabels[phase], date: phaseDate(project, phase) })),
    times,
  );
  const held = heldTrack(track, current, now);
  const places: (TrackPlace | undefined)[] = times.map((time) => trackPlace(held, time));
  // Nothing dated to go by: they share the stretch under way, in order.
  const stretches = track.open ? phases.length : phases.length - 1;
  const unplaced = places.flatMap((place, index) => (place ? [] : [index]));
  unplaced.forEach((index, order) => {
    places[index] = {
      index: Math.min(Math.max(current, 0), stretches - 1),
      fraction: (order + 1) / (unplaced.length + 1),
    };
  });
  const pinIndex =
    project.nowAt && project.nowAt !== "phase"
      ? events.findIndex((event) => event.id === project.nowAt)
      : -1;
  const pinned = project.nowAt === "phase" || pinIndex >= 0;
  const pin =
    project.nowAt === "phase" ? { index: current, fraction: 0 } : places[pinIndex];
  const reach = pinned
    ? pinIndex >= 0 && pin && pin.index >= current
      ? pin
      : undefined
    : places.reduce<TrackPlace | undefined>((furthest, place, index) => {
        if (!place || place.index < current || times[index] > now) return furthest;
        return !furthest ||
          place.index > furthest.index ||
          (place.index === furthest.index && place.fraction > furthest.fraction)
          ? place
          : furthest;
      }, undefined);
  const progress = !pinned && track.active ? trackProgress(track.active, now) : 0;
  return (index: number) => {
    const reached =
      !reach || index < current || index > reach.index
        ? 0
        : index < reach.index
          ? 1
          : Math.min(1, Math.max(0, reach.fraction));
    return index === track.active?.index ? Math.max(progress, reached) : reached;
  };
}

/**
 * The site's own preview, for pages that aren't a project's: what it's
 * for, over its projects as the map draws them where most of them are.
 */
export function siteImage(projects: SharedShape[], headers: HeadersInit) {
  return jpeg(
    (
      <div
        style={{
          width,
          height,
          display: "flex",
          position: "relative",
          background: colors.canvas,
          fontFamily: "Plex",
          color: colors.ink,
        }}
      >
        <ProjectMap projects={projects} />
        <Mark light={false} />
        <div
          style={{
            position: "absolute",
            left: gutter,
            bottom: gutter + 8,
            width: 620,
            display: "flex",
            flexDirection: "column",
          }}
        >
          <div style={{ fontFamily: "Condensed", fontSize: 68, fontWeight: 600, lineHeight: 1.06, letterSpacing: "-0.005em" }}>
            Følg infrastruktur og byutvikling i hele Norge
          </div>
          <div style={{ marginTop: 22, fontSize: 30, lineHeight: 1.3, color: colors.muted }}>
            {`${projects.length} prosjekter, fra forslag til ferdig.`}
          </div>
        </div>
      </div>
    ),
    headers,
  );
}

export type SharedShape = Pick<Project, "status" | "geometry" | "geometryType" | "center">;

/**
 * Projects where most of them are, quiet, on the right: fitted to the
 * middles of those within about 12 km of the middle of all of them.
 */
function ProjectMap({ projects }: { projects: SharedShape[] }) {
  if (!projects.length) return null;
  const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const [lat, lng] = [median(projects.map((p) => p.center[0])), median(projects.map((p) => p.center[1]))];
  const near = projects.filter(
    ({ center }) => Math.abs(center[0] - lat) < 0.11 && Math.abs(center[1] - lng) < 0.22,
  );
  const box = { left: 660, top: 90, width: 460, height: 450 };
  // Their middles, the outliers left out; long lines run off the edges.
  const middles = near.map((p) => mercator(p.center));
  const percentile = (values: number[], at: number) =>
    values.sort((a, b) => a - b)[Math.floor((values.length - 1) * at)];
  const xs = middles.map(([x]) => x);
  const ys = middles.map(([, y]) => y);
  const [minX, maxX] = [percentile(xs, 0.2), percentile(xs, 0.8)];
  const [minY, maxY] = [percentile(ys, 0.2), percentile(ys, 0.8)];
  const scale = Math.min(box.width / (maxX - minX || 1e-3), box.height / (maxY - minY || 1e-3));
  const [cx, cy] = [(minX + maxX) / 2, (minY + maxY) / 2];
  const place = (point: Point): Point => {
    const [px, py] = mercator(point);
    return [box.left + box.width / 2 + (px - cx) * scale, box.top + box.height / 2 - (py - cy) * scale];
  };
  return (
    <div style={{ position: "absolute", top: 0, left: 0, width, height, display: "flex" }}>
      <Shapes
        shapes={projects}
        place={(points) => points.map(place)}
        size={{ dot: 6, line: 6, edge: 3, fill: 0.4 }}
      />
      {/* The text side stays clear. */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width,
          height,
          backgroundImage: `linear-gradient(to right, ${colors.canvas} 44%, ${paper(0.7)} 52%, ${paper(0)} 64%)`,
        }}
      />
    </div>
  );
}

/**
 * The drawing as a JPEG: a PNG of a photo runs to 2 MB, and WhatsApp shows
 * no preview image past about 600 kB. Encoded from resvg's pixels as they
 * are, without a PNG between.
 */
async function jpeg(element: React.ReactElement, headers: HeadersInit) {
  const image = await renderPixels(element, { ...shareImageSize, fonts });
  const body = await sharp(image.pixels, { raw: { width: image.width, height: image.height, channels: 4 } })
    .jpeg({ quality: 84, mozjpeg: true })
    .toBuffer();
  return new Response(new Uint8Array(body), {
    headers: { ...Object.fromEntries(new Headers(headers)), "Content-Type": shareImageType },
  });
}

function Mark({ light }: { light: boolean }) {
  return (
    <div
      style={{
        position: "absolute",
        top: gutter - 16,
        left: gutter,
        display: "flex",
        alignItems: "center",
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- Satori draws <img> */}
      <img src={iconSrc} width={44} height={44} alt="" />
      {/* The wordmark as the header sets it: condensed capitals. */}
      <div
        style={{
          marginLeft: 14,
          fontFamily: "Condensed",
          fontSize: 32,
          fontWeight: 600,
          letterSpacing: "0.04em",
          textTransform: "uppercase",
          color: light ? "#ffffff" : colors.ink,
        }}
      >
        {siteName}
      </div>
    </div>
  );
}

// The outline's frame: the right of the image, clear of the text.
const frame = { left: 716, top: 64, width: 420, height: 380 };

/**
 * The project's area or line, projected as the map draws it, in its status
 * colour, over the map around it.
 */
function Outline({ shapes, map, placed }: { shapes: SharedShape[]; map?: string; placed: ReturnType<typeof fit> }) {
  const fade = (to: string, [solid, half, clear]: number[]) =>
    `linear-gradient(${to}, ${colors.canvas} ${solid}%, ${paper(0.6)} ${half}%, ${paper(0)} ${clear}%)`;
  return (
    <div style={{ position: "absolute", top: 0, left: 0, width, height, display: "flex" }}>
      {map && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- Satori draws <img> */}
          <img src={map} width={width - mapLeft} height={height} alt="" style={{ position: "absolute", top: 0, left: mapLeft }} />
          {/* The text and the phase line stay clear. */}
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width,
              height,
              backgroundImage: `${fade("to top", [14, 22, 34])}, ${fade("to right", [42, 54, 70])}`,
            }}
          />
        </>
      )}
      <Shapes shapes={shapes} place={fitter(placed)} size={{ dot: 22, line: 12, edge: 7, fill: 0.28 }} />
      {map && (
        <div
          style={{
            position: "absolute",
            top: 20,
            right: 24,
            fontSize: 16,
            color: colors.muted,
          }}
        >
          © OpenStreetMap
        </div>
      )}
    </div>
  );
}

const drawn = (shape: SharedShape) =>
  shape.geometry.length ? shape.geometry : [shape.center];

/**
 * Each shape in its status colour, as `place` puts its points on the
 * card: a line, an area, or a dot where it is only a point.
 */
function Shapes({
  shapes,
  place,
  size,
}: {
  shapes: SharedShape[];
  place: (points: Point[]) => Point[];
  size: { dot: number; line: number; edge: number; fill: number };
}) {
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      style={{ position: "absolute", top: 0, left: 0 }}
    >
      {shapes.map((shape, index) => {
        const color = statuses[shape.status].color;
        const points = place(drawn(shape));
        const path = points
          .map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`)
          .join(" ");
        // Outlined in ink, as the map's dots and lines are.
        return points.length < 2 ? (
          <circle
            key={index}
            cx={points[0][0]}
            cy={points[0][1]}
            r={size.dot}
            fill={color}
            stroke={colors.ink}
            strokeWidth={Math.max(2, size.dot / 6)}
          />
        ) : shape.geometryType === "line" ? (
          <g key={index}>
            <path
              d={path}
              fill="none"
              stroke={colors.ink}
              strokeWidth={size.line + 4}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d={path}
              fill="none"
              stroke={color}
              strokeWidth={size.line}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        ) : (
          <path
            key={index}
            d={`${path} Z`}
            fill={color}
            fillOpacity={size.fill}
            stroke={color}
            strokeWidth={size.edge}
            strokeLinejoin="round"
          />
        );
      })}
    </svg>
  );
}

// Web Mercator, as the map draws it: x in radians of longitude, y north up.
const mercator = ([lat, lng]: Point): Point => [
  (lng * Math.PI) / 180,
  Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)),
];

// Card pixels per mercator radian at a map zoom, its tiles at their size.
const zoomScale = (zoom: number) => (256 * 2 ** zoom) / (2 * Math.PI);
// No closer than this: a point, or a small area, shows its neighbourhood.
const closest = zoomScale(16);

/**
 * How points given here fit the frame: centred, keeping their proportions,
 * as `s` card pixels to a mercator radian, with `(x0, y0)` the mercator
 * point at the card's top left.
 */
function fit(geometry: Point[]) {
  const projected = geometry.map(mercator);
  const xs = projected.map(([x]) => x);
  const ys = projected.map(([, y]) => y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const s = Math.min(
    (maxX - minX) ? frame.width / (maxX - minX) : Infinity,
    (maxY - minY) ? frame.height / (maxY - minY) : Infinity,
    closest,
  );
  const x0 = (minX + maxX) / 2 - (frame.left + frame.width / 2) / s;
  const y0 = (minY + maxY) / 2 + (frame.top + frame.height / 2) / s;
  return { s, x0, y0 };
}

function fitter({ s, x0, y0 }: ReturnType<typeof fit>): (points: Point[]) => Point[] {
  return (points) => points.map(mercator).map(([x, y]) => [(x - x0) * s, (y0 - y) * s]);
}

// The map stops where the text's fade has hidden it.
const mapLeft = 440;

/**
 * OpenStreetMap's map, as the explorer's OSM layer shows it, under the
 * card's right side at the outline's scale: washed pale, so the outline
 * stands out. None if its tiles can't be had.
 */
async function basemap({ s, x0, y0 }: ReturnType<typeof fit>) {
  const zoom = Math.min(Math.max(Math.round(Math.log2((s * 2 * Math.PI) / 256)), 2), 18);
  const world = 256 * 2 ** zoom;
  // Tile pixels, from the mercator radians the card's edges stand at.
  const tileX = (x: number) => ((x + Math.PI) / (2 * Math.PI)) * world;
  const tileY = (y: number) => ((Math.PI - y) / (2 * Math.PI)) * world;
  const [left, top] = [tileX(x0 + mapLeft / s), tileY(y0)];
  const [right, bottom] = [tileX(x0 + width / s), tileY(y0 - height / s)];
  const tiles: { x: number; y: number }[] = [];
  for (let ty = Math.floor(top / 256); ty <= Math.floor((bottom - 1) / 256); ty++)
    for (let tx = Math.floor(left / 256); tx <= Math.floor((right - 1) / 256); tx++)
      if (ty >= 0 && ty < 2 ** zoom) tiles.push({ x: tx, y: ty });
  const images = await Promise.all(
    tiles.map(async ({ x, y }) => {
      const wrapped = ((x % 2 ** zoom) + 2 ** zoom) % 2 ** zoom;
      try {
        const response = await fetch(`https://tile.openstreetmap.org/${zoom}/${wrapped}/${y}.png`, {
          headers: { "User-Agent": `${siteName} link previews (https://www.planfri.no)` },
          signal: AbortSignal.timeout(3000),
        });
        if (!response.ok) return undefined;
        return { x, y, input: Buffer.from(await response.arrayBuffer()) };
      } catch {
        return undefined;
      }
    }),
  );
  const got = images.filter((image) => image !== undefined);
  if (got.length < tiles.length) {
    console.error(`Preview image: got ${got.length} of ${tiles.length} map tiles`);
    if (!got.length) return undefined;
  }
  try {
    const [originX, originY] = [Math.floor(left / 256) * 256, Math.floor(top / 256) * 256];
    const [spanX, spanY] = [
      (Math.floor((right - 1) / 256) + 1) * 256 - originX,
      (Math.floor((bottom - 1) / 256) + 1) * 256 - originY,
    ];
    const stitched = await sharp({
      create: { width: spanX, height: spanY, channels: 3, background: colors.canvas },
    })
      .composite(
        got.map(({ x, y, input }) => ({ input, left: x * 256 - originX, top: y * 256 - originY })),
      )
      .png()
      .toBuffer();
    // Cut to the card's right side, then scaled from the tiles' zoom to the card's.
    const [cutX, cutY] = [Math.round(left - originX), Math.max(Math.round(top - originY), 0)];
    const cutW = Math.min(Math.round(right - left), spanX - cutX);
    const cutH = Math.min(Math.round(bottom - top), spanY - cutY);
    const mapWidth = width - mapLeft;
    const map = await sharp(stitched)
      .extract({ left: cutX, top: cutY, width: cutW, height: cutH })
      .resize(mapWidth, height, { fit: "fill" })
      .modulate({ saturation: 0.35 })
      .composite([
        {
          input: { create: { width: mapWidth, height, channels: 4, background: { ...canvasRgb, alpha: 0.45 } } },
        },
      ])
      .jpeg({ quality: 88 })
      .toBuffer();
    return `data:image/jpeg;base64,${map.toString("base64")}`;
  } catch (error) {
    console.error("Preview image: couldn't draw the map", error);
    return undefined;
  }
}

const canvasRgb = { r: 0xf3, g: 0xf4, b: 0xf2 };

/**
 * The cover as a JPEG data URL, cropped to the preview: Satori reads no
 * WebP, which is what uploads mostly are. None if it can't be read.
 */
async function coverPhoto(src: string) {
  try {
    const bytes = await photoBytes(src);
    if (!bytes) return undefined;
    const jpeg = await sharp(bytes)
      .rotate()
      .resize(width, height, { fit: "cover" })
      .jpeg({ quality: 92 })
      .toBuffer();
    return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
  } catch (error) {
    console.error("Preview image: couldn't read the cover photo", src, error);
    return undefined;
  }
}

async function photoBytes(src: string) {
  const upload = src.match(/^\/api\/uploads\/([a-f0-9]{32})$/)?.[1];
  if (upload) {
    const image = await readUpload(upload);
    return image?.public ? new Uint8Array(image.data) : undefined;
  }
  if (/^\/images\/[\w.-]+$/.test(src))
    return readFile(join(process.cwd(), "public", src));
  if (/^https:\/\//.test(src)) {
    const response = await fetch(src, { signal: AbortSignal.timeout(4000) });
    return response.ok ? new Uint8Array(await response.arrayBuffer()) : undefined;
  }
  return undefined;
}
