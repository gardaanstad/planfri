import {
  formatEventDate,
  formatPhaseDate,
  isPost,
  type Project,
  type ProjectUpdate,
} from "./data";
import { formatDay } from "./consultations";
import { nowIndex, standing, standingLabel, stepLabels } from "./timeline";

/**
 * Small text diffs for reviewing suggestions: paragraphs first, then words
 * within changed paragraphs. Longest-common-subsequence over tokens, with
 * the shared start and end trimmed first, so typical edits stay cheap.
 */
export type DiffPart = { type: "same" | "add" | "remove"; text: string };
export type ParagraphDiff =
  | { type: "same"; text: string }
  | { type: "change"; parts: DiffPart[] };

/** Above this many token pairs, a change is shown as replaced wholesale. */
const maxCells = 4_000_000;

type Op<T> = { type: DiffPart["type"]; item: T };

/** The edit script turning `a` into `b`, in order. */
export function diffSequences<T>(a: T[], b: T[]): Op<T>[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start])
    start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const head = a.slice(0, start).map((item) => ({ type: "same" as const, item }));
  const tail = a.slice(endA).map((item) => ({ type: "same" as const, item }));
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const n = midA.length;
  const m = midB.length;
  const middle: Op<T>[] = [];
  if (n * m > maxCells || !n || !m) {
    for (const item of midA) middle.push({ type: "remove", item });
    for (const item of midB) middle.push({ type: "add", item });
    return [...head, ...middle, ...tail];
  }
  // lengths[i][j]: LCS of midA[i..] and midB[j..], one flat row-major table.
  const width = m + 1;
  const lengths = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lengths[i * width + j] =
        midA[i] === midB[j]
          ? lengths[(i + 1) * width + j + 1] + 1
          : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (midA[i] === midB[j]) {
      middle.push({ type: "same", item: midA[i] });
      i++;
      j++;
    } else if (lengths[(i + 1) * width + j] >= lengths[i * width + j + 1])
      middle.push({ type: "remove", item: midA[i++] });
    else middle.push({ type: "add", item: midB[j++] });
  }
  while (i < n) middle.push({ type: "remove", item: midA[i++] });
  while (j < m) middle.push({ type: "add", item: midB[j++] });
  return [...head, ...middle, ...tail];
}

/** Joins neighbouring parts of the same type. */
function coalesce(parts: DiffPart[]) {
  const out: DiffPart[] = [];
  for (const part of parts) {
    if (!part.text) continue;
    const last = out.at(-1);
    if (last?.type === part.type) last.text += part.text;
    else out.push({ ...part });
  }
  return out;
}

/**
 * Word-level diff. Whitespace is kept, and lone spaces between two changes
 * join them, so "a b c" → "x y z" reads as one replacement, not three.
 */
export function diffWords(a: string, b: string): DiffPart[] {
  const tokens = (text: string) => text.match(/\s+|[^\s]+/g) ?? [];
  const ops = diffSequences(tokens(a), tokens(b));
  const parts: DiffPart[] = ops.map(({ type, item }) => ({ type, text: item }));
  for (let k = 1; k < parts.length - 1; k++) {
    const part = parts[k];
    if (
      part.type === "same" &&
      /^\s+$/.test(part.text) &&
      parts[k - 1].type !== "same" &&
      parts[k + 1].type !== "same"
    )
      parts.splice(
        k,
        1,
        { type: "remove", text: part.text },
        { type: "add", text: part.text },
      );
  }
  // Removals read before additions within each changed stretch.
  const ordered: DiffPart[] = [];
  let removed = "";
  let added = "";
  const flush = () => {
    if (removed) ordered.push({ type: "remove", text: removed });
    if (added) ordered.push({ type: "add", text: added });
    removed = added = "";
  };
  for (const part of parts) {
    if (part.type === "remove") removed += part.text;
    else if (part.type === "add") added += part.text;
    else {
      flush();
      ordered.push(part);
    }
  }
  flush();
  return coalesce(ordered);
}

export function paragraphs(text: string) {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

/**
 * Paragraph-level diff: unchanged paragraphs whole, changed ones as word
 * diffs. A removed paragraph next to an added one is diffed as an edit.
 */
export function diffParagraphs(a: string, b: string): ParagraphDiff[] {
  const out: ParagraphDiff[] = [];
  let removed: string[] = [];
  let added: string[] = [];
  const flush = () => {
    const pairs = Math.min(removed.length, added.length);
    for (let k = 0; k < pairs; k++)
      out.push({ type: "change", parts: diffWords(removed[k], added[k]) });
    for (const text of removed.slice(pairs))
      out.push({ type: "change", parts: [{ type: "remove", text }] });
    for (const text of added.slice(pairs))
      out.push({ type: "change", parts: [{ type: "add", text }] });
    removed = [];
    added = [];
  };
  for (const { type, item } of diffSequences(paragraphs(a), paragraphs(b))) {
    if (type === "remove") removed.push(item);
    else if (type === "add") added.push(item);
    else {
      flush();
      out.push({ type: "same", text: item });
    }
  }
  flush();
  return out;
}

type Shape = { geometry: [number, number][]; geometryType: "area" | "line" };

/** Great-circle distance in metres. */
export function distance(a: [number, number], b: [number, number]) {
  const rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad;
  const dLng = (b[1] - a[1]) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

const centre = (points: [number, number][]) =>
  [
    points.reduce((sum, p) => sum + p[0], 0) / points.length,
    points.reduce((sum, p) => sum + p[1], 0) / points.length,
  ] as [number, number];

/** How a drawing changed: kind, point counts, and how far its centre moved. */
export function geometryChange(before: Shape, after: Shape) {
  return {
    type: [before.geometryType, after.geometryType] as const,
    points: [before.geometry.length, after.geometry.length] as const,
    moved: Math.round(distance(centre(before.geometry), centre(after.geometry))),
  };
}

/** "120 m" or "2,4 km". */
export function formatDistance(metres: number) {
  return metres < 1000
    ? `${Math.round(metres / 10) * 10} m`
    : `${(metres / 1000).toFixed(1).replace(".", ",")} km`;
}

/**
 * Both drawings projected into one SVG viewBox (equirectangular around
 * their shared middle), so an overlay shows them at the same scale.
 */
export function overlayPaths(
  shapes: Shape[],
  width: number,
  height: number,
  padding = 12,
) {
  const all = shapes.flatMap((shape) => shape.geometry);
  const k = Math.cos((centre(all)[0] * Math.PI) / 180);
  const xy = ([lat, lng]: [number, number]) => [lng * k, -lat];
  const projected = all.map(xy);
  const xs = projected.map((p) => p[0]);
  const ys = projected.map((p) => p[1]);
  const [minX, maxX, minY, maxY] = [
    Math.min(...xs),
    Math.max(...xs),
    Math.min(...ys),
    Math.max(...ys),
  ];
  const scale = Math.min(
    (width - 2 * padding) / (maxX - minX || 1e-9),
    (height - 2 * padding) / (maxY - minY || 1e-9),
  );
  const offsetX = (width - (maxX - minX) * scale) / 2;
  const offsetY = (height - (maxY - minY) * scale) / 2;
  return shapes.map((shape) => {
    const points = shape.geometry.map((point) => {
      const [x, y] = xy(point);
      return `${((x - minX) * scale + offsetX).toFixed(1)},${((y - minY) * scale + offsetY).toFixed(1)}`;
    });
    return `M${points.join("L")}${shape.geometryType === "area" ? "Z" : ""}`;
  });
}

/** A consultation in a correction: as it was and as it would be, in words. */
export type ConsultationChange = {
  id: string;
  /** Unset when it's new. */
  before?: string;
  /** Unset when it's removed. */
  after?: string;
};

/** A consultation (høring) told in one line, every part of it named. */
export function describeConsultation(update: ProjectUpdate) {
  const { consultation } = update;
  if (!consultation) return "";
  const opened = /^\d{4}-\d{2}-\d{2}$/.test(update.date)
    ? formatDay(update.date)
    : formatEventDate(update.date);
  return [
    `${update.title}`,
    `åpnet ${opened}`,
    `frist ${consultation.deadline ? formatDay(consultation.deadline) : "–"}`,
    consultation.by,
    update.sourceUrl,
    update.body &&
      (update.body.length > 80
        ? `«${update.body.slice(0, 80).trimEnd()} …»`
        : `«${update.body}»`),
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The consultations a change adds, removes or alters, by id, each told in
 * full on both sides, so a review reads them one by one rather than inside
 * the whole timeline's line.
 */
export function consultationChanges(
  before: Pick<Project, "updates">,
  after: Pick<Project, "updates">,
): ConsultationChange[] {
  const told = (project: Pick<Project, "updates">) =>
    new Map(
      project.updates
        .filter((update) => update.consultation)
        .map((update) => [update.id, describeConsultation(update)]),
    );
  const was = told(before);
  const now = told(after);
  const ids = [...new Set([...was.keys(), ...now.keys()])];
  return ids
    .filter((id) => was.get(id) !== now.get(id))
    .map((id) => ({ id, before: was.get(id), after: now.get(id) }));
}

/**
 * A list's change as what it keeps, gains and loses, in the order each
 * side has them: a project's related projects, say.
 */
export function diffLists<T>(before: readonly T[], after: readonly T[]) {
  return {
    kept: after.filter((item) => before.includes(item)),
    added: after.filter((item) => !before.includes(item)),
    removed: before.filter((item) => !after.includes(item)),
  };
}

/**
 * An ordered list's change: what it gains and loses, and which of what it
 * keeps moved, as few as tell the new order (those off the longest run kept
 * in step). A programme's sections, say.
 */
export function diffOrder<T>(before: readonly T[], after: readonly T[]) {
  const { kept, added, removed } = diffLists(before, after);
  const was = before.filter((item) => kept.includes(item));
  const moved = diffSequences(was, kept)
    .filter((op) => op.type === "add")
    .map((op) => op.item);
  return { added, removed, moved };
}

/** A step of a timeline's change, as the review's track shows it. */
export type StepChange = {
  state: "same" | "added" | "removed" | "changed";
  /** Its label and date, as it is (as it was, when removed). */
  text: string;
  /** As it was, when changed. */
  was?: string;
  /** Where the project is now, after the change. */
  now: boolean;
  /** The page that dates it, as it is (as it was, when removed). */
  source?: string;
  /** Whether that page changed, and what it was (none, when unset). */
  sourceChanged?: boolean;
  sourceWas?: string;
};

/** One thing on a timeline added, removed or changed, told in a line. */
export type TimelineLine = {
  id: string;
  kind: "Hendelse" | "Høring" | "Anslag" | "Nå ved";
  /** Unset when it's new. */
  before?: string;
  /** Unset when it's removed. */
  after?: string;
  /** Its page, before and after, told apart from its words. */
  sourceBefore?: string;
  sourceAfter?: string;
};

export type TimelineChange = {
  /** Where it stands, before and after, when that changed. */
  standing?: [string, string];
  /** Every step, those changed marked; unset when no step changed. */
  steps?: StepChange[];
  lines: TimelineLine[];
};

type TimelineSide = Pick<Project, "timeline" | "updates" | "nowAt" | "yearEstimates">;

const excerpt = (text: string, length: number) =>
  text.length > length ? `«${text.slice(0, length).trimEnd()} …»` : `«${text}»`;

/** An event named on the timeline (no post, no consultation) in one line, its page apart. */
function describeEvent(update: ProjectUpdate) {
  return [
    update.title,
    formatPhaseDate(update.date),
    update.body && excerpt(update.body, 80),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** A line of a timeline's change: its words, and the page it's from. */
type Told = { text: string; source?: string };

/** What changed between two values keyed by id, in the order they come. */
function keyedLines(
  kind: TimelineLine["kind"],
  was: Map<string, Told>,
  now: Map<string, Told>,
): TimelineLine[] {
  return [...new Set([...now.keys(), ...was.keys()])]
    .filter(
      (id) =>
        was.get(id)?.text !== now.get(id)?.text ||
        was.get(id)?.source !== now.get(id)?.source,
    )
    .map((id) => ({
      id,
      kind,
      before: was.get(id)?.text,
      after: now.get(id)?.text,
      sourceBefore: was.get(id)?.source,
      sourceAfter: now.get(id)?.source,
    }));
}

/**
 * A timeline's change, told as what changed and nothing else: where the
 * project stands; its steps in order, each one added, removed or redated
 * marked, with the pages that date them; then each event, consultation and
 * estimate that changed, on a line of its own, its page apart.
 */
export function timelineChanges(before: TimelineSide, after: TimelineSide): TimelineChange {
  const told = (side: TimelineSide) => {
    const labels = stepLabels(side.timeline);
    const now = nowIndex(side.timeline);
    return new Map(
      side.timeline.map((step, index) => [
        step.id,
        {
          text: [labels[index], step.date && formatPhaseDate(step.date)]
            .filter(Boolean)
            .join(" "),
          now: index === now,
          source: step.source,
        },
      ]),
    );
  };
  const was = told(before);
  const is = told(after);
  const steps: StepChange[] = diffSequences(
    before.timeline.map((step) => step.id),
    after.timeline.map((step) => step.id),
  ).map(({ type, item: id }) => {
    if (type === "remove")
      return {
        state: "removed",
        text: was.get(id)!.text,
        now: false,
        source: was.get(id)!.source,
      };
    const step = is.get(id)!;
    const old = type === "same" ? was.get(id) : undefined;
    return {
      state: type === "add" ? "added" : old!.text !== step.text ? "changed" : "same",
      text: step.text,
      was: old && old.text !== step.text ? old.text : undefined,
      now: step.now,
      source: step.source,
      ...(old &&
        old.source !== step.source && { sourceChanged: true, sourceWas: old.source }),
    };
  });
  const nowMoved = [...is].some(([id, step]) => step.now && !was.get(id)?.now);

  // The year is Ferdig's step's, which the track shows.
  const standingOf = (side: TimelineSide) => standingLabel(standing(side.timeline));
  const standings: [string, string] = [standingOf(before), standingOf(after)];

  const events = (side: TimelineSide, consultations: boolean) =>
    new Map(
      side.updates
        .filter((update) => !isPost(update) && !!update.consultation === consultations)
        .map((update): [string, Told] => [
          update.id,
          {
            text: consultations
              ? describeConsultation({ ...update, sourceUrl: undefined })
              : describeEvent(update),
            source: update.sourceUrl,
          },
        ]),
    );
  const estimates = (side: TimelineSide) =>
    new Map(
      (side.yearEstimates ?? []).map((estimate): [string, Told] => {
        const text = `Ferdig ${estimate.value} ifølge anslag fra ${formatPhaseDate(estimate.date)}`;
        return [`${estimate.date} ${estimate.value}`, { text, source: estimate.source || undefined }];
      }),
    );
  const nowAt = (side: TimelineSide) => {
    if (!side.nowAt) return new Map<string, Told>();
    const labels = stepLabels(side.timeline);
    return new Map([
      [
        "nowAt",
        {
          text:
            side.nowAt === "phase"
              ? `Starten av ${labels[nowIndex(side.timeline)].toLowerCase()}`
              : (side.updates.find((update) => update.id === side.nowAt)?.title ?? "–"),
        },
      ],
    ]);
  };

  return {
    standing: standings[0] !== standings[1] ? standings : undefined,
    steps:
      nowMoved || steps.some((step) => step.state !== "same" || step.sourceChanged)
        ? steps
        : undefined,
    lines: [
      ...keyedLines("Hendelse", events(before, false), events(after, false)),
      ...keyedLines("Høring", events(before, true), events(after, true)),
      ...keyedLines("Anslag", estimates(before), estimates(after)),
      ...keyedLines("Nå ved", nowAt(before), nowAt(after)),
    ],
  };
}
