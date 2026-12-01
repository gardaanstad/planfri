import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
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

// Read once: the app's own type (IBM Plex Sans) and icon.
const [regular, semibold, icon] = await Promise.all([
  readFile(join(process.cwd(), "assets/fonts/IBMPlexSans-Regular.ttf")),
  readFile(join(process.cwd(), "assets/fonts/IBMPlexSans-SemiBold.ttf")),
  readFile(join(process.cwd(), "app/icon.svg")),
]);
const fonts = [
  { name: "Plex", data: regular, weight: 400 as const, style: "normal" as const },
  { name: "Plex", data: semibold, weight: 600 as const, style: "normal" as const },
];
const iconSrc = `data:image/svg+xml;base64,${icon.toString("base64")}`;

// Tokens from globals.css (light): Satori can't read CSS variables.
const colors = {
  canvas: "#f3f4f2",
  ink: "#1c2420",
  inkSoft: "#494f4c",
  muted: "#69716c",
  borderStrong: "#d0d6d1",
  scrim: "#141c18",
};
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
                backgroundImage:
                  "linear-gradient(to top, rgba(20,28,24,0.92) 0%, rgba(20,28,24,0.78) 34%, rgba(20,28,24,0.3) 60%, rgba(20,28,24,0) 80%), linear-gradient(to bottom, rgba(20,28,24,0.45) 0%, rgba(20,28,24,0) 20%)",
              }}
            />
          </div>
        ) : (
          <Outline shapes={sections.length ? sections : [project]} />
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
              fontSize: titleSize,
              fontWeight: 600,
              lineHeight: 1.08,
              letterSpacing: "-0.02em",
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
 * Where it stands, with a dot in its colour, and its budget when known. Its
 * years are on the timeline below.
 */
function Facts({ project, onPhoto }: { project: Project; onPhoto: boolean }) {
  const facts = [shareStatus(project)];
  if (project.budget) facts.push(formatBudget(project.budget));
  return (
    <div style={{ marginTop: 8, display: "flex", alignItems: "center", fontSize: 30 }}>
      <div
        style={{
          width: 18,
          height: 18,
          borderRadius: 999,
          marginRight: 14,
          background: statuses[project.status].color,
        }}
      />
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
 * it's in in its status colour, those ahead hollow, each named with its
 * year under its dot. As on the page, the stretch it's in fills in its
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
    passed: onPhoto ? white(0.75) : "rgba(73,80,76,0.6)",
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
          borderRadius: 2,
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
        const size = state === "now" ? 24 : 16;
        return (
          <div
            key={`dot-${phase}`}
            style={{
              position: "absolute",
              left: x(index) - size / 2,
              top: lineY - size / 2,
              width: size,
              height: size,
              borderRadius: 999,
              ...(state === "now"
                ? { background: tone.now, boxShadow: `0 0 0 7px ${tone.now}${onPhoto ? "66" : "40"}` }
                : state === "passed"
                  ? { background: tone.passed }
                  : {
                      background: onPhoto ? colors.scrim : colors.canvas,
                      border: `3px solid ${tone.ahead}`,
                    }),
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
              top: lineY + 26,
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
                fontWeight: state === "now" ? 600 : 400,
                color:
                  state === "now"
                    ? onPhoto ? "#ffffff" : colors.ink
                    : state === "passed"
                      ? onPhoto ? white(0.85) : colors.inkSoft
                      : onPhoto ? white(0.7) : colors.muted,
              }}
            >
              {year ? `${phaseLabels[phase]} ${year}` : phaseLabels[phase]}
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
          <div style={{ fontSize: 64, fontWeight: 600, lineHeight: 1.08, letterSpacing: "-0.02em" }}>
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
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ position: "absolute", top: 0, left: 0 }}>
        {projects.map((project, index) => {
          const color = statuses[project.status].color;
          const points = (project.geometry.length ? project.geometry : [project.center]).map(place);
          const d = points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
          return points.length < 2 ? (
            <circle key={index} cx={points[0][0]} cy={points[0][1]} r={6} fill={color} />
          ) : project.geometryType === "line" ? (
            <path key={index} d={d} fill="none" stroke={color} strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
          ) : (
            <path key={index} d={`${d} Z`} fill={color} fillOpacity={0.4} stroke={color} strokeWidth={3} strokeLinejoin="round" />
          );
        })}
      </svg>
      {/* The text side stays clear. */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width,
          height,
          backgroundImage: `linear-gradient(to right, ${colors.canvas} 44%, rgba(243,244,242,0.7) 52%, rgba(243,244,242,0) 64%)`,
        }}
      />
    </div>
  );
}

/**
 * The drawing as a JPEG: Satori draws PNGs, a photo's runs to 2 MB, and
 * WhatsApp shows no preview image past about 600 kB.
 */
async function jpeg(element: React.ReactElement, headers: HeadersInit) {
  const png = await new ImageResponse(element, { ...shareImageSize, fonts }).arrayBuffer();
  const body = await sharp(png).jpeg({ quality: 84, mozjpeg: true }).toBuffer();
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
      <div style={{ marginLeft: 14, fontSize: 30, fontWeight: 600, color: light ? "#ffffff" : colors.ink }}>
        {siteName}
      </div>
    </div>
  );
}

// The outline's frame: the right of the image, clear of the text.
const frame = { left: 716, top: 64, width: 420, height: 380 };

/** The project's area or line, projected as the map draws it, in its status colour. */
function Outline({ shapes }: { shapes: SharedShape[] }) {
  const drawn = (shape: SharedShape) =>
    shape.geometry.length ? shape.geometry : [shape.center];
  // One frame for them all, so a programme's sections keep their places.
  const place = fitter(shapes.flatMap(drawn));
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
        return points.length < 2 ? (
          <circle key={index} cx={points[0][0]} cy={points[0][1]} r={22} fill={color} />
        ) : shape.geometryType === "line" ? (
          <path
            key={index}
            d={path}
            fill="none"
            stroke={color}
            strokeWidth={12}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : (
          <path
            key={index}
            d={`${path} Z`}
            fill={color}
            fillOpacity={0.28}
            stroke={color}
            strokeWidth={7}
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

/**
 * Scales points into the frame as those given here fit it: centred,
 * keeping their proportions.
 */
function fitter(geometry: Point[]): (points: Point[]) => Point[] {
  const projected = geometry.map(mercator);
  const xs = projected.map(([x]) => x);
  const ys = projected.map(([, y]) => y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const scale = Math.min(
    spanX ? frame.width / spanX : Infinity,
    spanY ? frame.height / spanY : Infinity,
  );
  const s = Number.isFinite(scale) ? scale : 0;
  const offsetX = frame.left + (frame.width - spanX * s) / 2;
  const offsetY = frame.top + (frame.height - spanY * s) / 2;
  return (points) =>
    points
      .map(mercator)
      .map(([x, y]) => [offsetX + (x - minX) * s, offsetY + (maxY - y) * s]);
}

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
